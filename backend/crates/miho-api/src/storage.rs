//! Lưu file lên MinIO (S3) và quét virus bằng ClamAV (giao thức clamd INSTREAM).

use std::time::Duration;

use anyhow::{anyhow, Context};
use hmac::{Hmac, Mac};
use miho_core::config::Config;
use s3::creds::Credentials;
use s3::{Bucket, BucketConfiguration, Region};
use sha2::Sha256;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

pub struct Storage {
    bucket: Box<Bucket>,
    pub bucket_name: String,
    clamav_addr: String,
    link_key: Vec<u8>,
}

impl Storage {
    pub async fn connect(cfg: &Config) -> anyhow::Result<Self> {
        let region = Region::Custom { region: "us-east-1".into(), endpoint: cfg.s3_endpoint.clone() };
        let creds = Credentials::new(Some(&cfg.s3_access_key), Some(&cfg.s3_secret_key), None, None, None)?;
        let bucket = Bucket::new(&cfg.s3_bucket, region.clone(), creds.clone())?.with_path_style();
        if !bucket.exists().await.unwrap_or(false) {
            match Bucket::create_with_path_style(&cfg.s3_bucket, region, creds, BucketConfiguration::private()).await {
                Ok(_) => tracing::info!(bucket = %cfg.s3_bucket, "đã tạo bucket MinIO"),
                Err(e) => tracing::warn!(error = %e, "không tạo được bucket (có thể đã tồn tại)"),
            }
        }
        // Khoá ký link tải file tách biệt với khoá JWT (dẫn xuất từ JWT_SECRET).
        let mut mac = Hmac::<Sha256>::new_from_slice(cfg.jwt_secret.as_bytes())?;
        mac.update(b"miho-file-link");
        Ok(Self {
            bucket,
            bucket_name: cfg.s3_bucket.clone(),
            clamav_addr: cfg.clamav_addr.clone(),
            link_key: mac.finalize().into_bytes().to_vec(),
        })
    }

    pub async fn put(&self, key: &str, data: &[u8], content_type: &str) -> anyhow::Result<()> {
        let res = self.bucket.put_object_with_content_type(key, data, content_type).await?;
        anyhow::ensure!(res.status_code() / 100 == 2, "MinIO trả mã {}", res.status_code());
        Ok(())
    }

    pub async fn get(&self, key: &str) -> anyhow::Result<Vec<u8>> {
        let res = self.bucket.get_object(key).await?;
        anyhow::ensure!(res.status_code() / 100 == 2, "MinIO trả mã {}", res.status_code());
        Ok(res.bytes().to_vec())
    }

    pub async fn healthy(&self) -> bool {
        self.bucket.exists().await.unwrap_or(false)
    }

    /// Chữ ký cho link tải file có hạn dùng (để dùng trong <img src>, không cần header Authorization).
    pub fn sign(&self, file_id: u64, exp: i64) -> String {
        let mut mac = Hmac::<Sha256>::new_from_slice(&self.link_key).expect("khoá HMAC hợp lệ");
        mac.update(format!("file:{file_id}:{exp}").as_bytes());
        hex::encode(mac.finalize().into_bytes())
    }

    pub fn verify(&self, file_id: u64, exp: i64, sig: &str) -> bool {
        let Ok(raw) = hex::decode(sig) else { return false };
        let mut mac = Hmac::<Sha256>::new_from_slice(&self.link_key).expect("khoá HMAC hợp lệ");
        mac.update(format!("file:{file_id}:{exp}").as_bytes());
        mac.verify_slice(&raw).is_ok()
    }

    /// Quét virus. Ok(None) = sạch; Ok(Some(tên virus)) = nhiễm; Err = ClamAV không sẵn sàng.
    pub async fn scan(&self, data: &[u8]) -> anyhow::Result<Option<String>> {
        let fut = async {
            let mut s = TcpStream::connect(&self.clamav_addr).await.context("không kết nối được ClamAV")?;
            s.write_all(b"zINSTREAM\0").await?;
            for chunk in data.chunks(64 * 1024) {
                s.write_all(&(chunk.len() as u32).to_be_bytes()).await?;
                s.write_all(chunk).await?;
            }
            s.write_all(&0u32.to_be_bytes()).await?;
            let mut buf = Vec::new();
            s.read_to_end(&mut buf).await?;
            let reply = String::from_utf8_lossy(&buf).trim_end_matches('\0').trim().to_string();
            if reply.ends_with("OK") {
                Ok(None)
            } else if let Some(found) = reply.strip_suffix("FOUND") {
                Ok(Some(found.trim_start_matches("stream:").trim().to_string()))
            } else {
                Err(anyhow!("ClamAV trả lời lạ: {reply}"))
            }
        };
        tokio::time::timeout(Duration::from_secs(60), fut).await.context("ClamAV quét quá lâu")?
    }
}

/// Nhận diện loại file theo nội dung (không tin Content-Type do trình duyệt gửi).
pub fn sniff_mime(data: &[u8], filename: &str) -> Option<&'static str> {
    let ext = filename.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if data.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if data.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("image/png")
    } else if data.len() >= 12 && &data[0..4] == b"RIFF" && &data[8..12] == b"WEBP" {
        Some("image/webp")
    } else if data.starts_with(b"%PDF-") {
        Some("application/pdf")
    } else if data.starts_with(b"PK\x03\x04") {
        match ext.as_str() {
            "xlsx" => Some("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
            "docx" => Some("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
            _ => None,
        }
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::sniff_mime;

    #[test]
    fn sniff() {
        assert_eq!(sniff_mime(b"%PDF-1.7 ...", "a.pdf"), Some("application/pdf"));
        assert_eq!(sniff_mime(&[0xFF, 0xD8, 0xFF, 0xE0], "x.png"), Some("image/jpeg"));
        assert_eq!(sniff_mime(b"PK\x03\x04....", "bao-cao.xlsx").map(|m| m.ends_with("sheet")), Some(true));
        assert_eq!(sniff_mime(b"MZ\x90\x00", "virus.pdf"), None);
        assert_eq!(sniff_mime(b"PK\x03\x04", "a.zip"), None);
    }
}
