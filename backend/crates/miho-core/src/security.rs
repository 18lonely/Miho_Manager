use anyhow::anyhow;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use chrono::Utc;
use hmac::{Hmac, Mac};
use jsonwebtoken::{decode, encode, Algorithm, DecodingKey, EncodingKey, Header, Validation};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::{AppError, AppResult};

/// Băm mật khẩu bằng Argon2id (tham số mặc định của crate: m=19MiB, t=2, p=1).
pub fn hash_password(password: &str) -> AppResult<String> {
    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    let salt = SaltString::encode_b64(&bytes).map_err(|e| AppError::Internal(anyhow!("salt lỗi: {e}")))?;
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| AppError::Internal(anyhow!("hash mật khẩu lỗi: {e}")))
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    PasswordHash::new(hash)
        .map(|parsed| Argon2::default().verify_password(password.as_bytes(), &parsed).is_ok())
        .unwrap_or(false)
}

/// Chính sách mật khẩu, đọc từ `system_settings['password_policy']` (Admin sửa trên màn Cấu hình hệ thống).
/// Mặc định: ≥ 8 ký tự, có chữ và số.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PasswordPolicy {
    pub min_length: usize,
    pub require_letter: bool,
    pub require_upper: bool,
    pub require_digit: bool,
    pub require_special: bool,
}

impl Default for PasswordPolicy {
    fn default() -> Self {
        Self { min_length: 8, require_letter: true, require_upper: false, require_digit: true, require_special: false }
    }
}

impl PasswordPolicy {
    /// Độ dài tối thiểu được phép cấu hình (không cho đặt thấp hơn).
    pub const MIN_LENGTH_FLOOR: usize = 8;
    pub const MIN_LENGTH_CEIL: usize = 64;

    /// Mô tả chính sách, dùng làm thông báo lỗi.
    pub fn describe(&self) -> String {
        let mut parts = Vec::new();
        if self.require_letter {
            parts.push("chữ");
        }
        if self.require_upper {
            parts.push("chữ hoa");
        }
        if self.require_digit {
            parts.push("số");
        }
        if self.require_special {
            parts.push("ký tự đặc biệt");
        }
        let mut s = format!("Mật khẩu phải có ít nhất {} ký tự", self.min_length);
        if !parts.is_empty() {
            s.push_str(", gồm ");
            s.push_str(&parts.join(", "));
        }
        s
    }

    /// Kiểm mật khẩu theo chính sách; lỗi gắn vào trường `field` của form.
    pub fn check(&self, field: &str, password: &str) -> AppResult<()> {
        let ok = password.chars().count() >= self.min_length
            && (!self.require_letter || password.chars().any(|c| c.is_alphabetic()))
            && (!self.require_upper || password.chars().any(|c| c.is_uppercase()))
            && (!self.require_digit || password.chars().any(|c| c.is_ascii_digit()))
            && (!self.require_special || password.chars().any(|c| !c.is_alphanumeric() && !c.is_whitespace()));
        if ok {
            Ok(())
        } else {
            Err(AppError::field(field, self.describe()))
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Claims {
    /// user id
    pub sub: u64,
    pub username: String,
    pub iat: i64,
    pub exp: i64,
    /// Phiên bản quyền của user: khi đổi quyền/khoá tài khoản thì tăng để vô hiệu token cũ.
    pub ver: u32,
}

#[derive(Clone)]
pub struct JwtKeys {
    enc: EncodingKey,
    dec: DecodingKey,
    ttl_minutes: i64,
}

impl JwtKeys {
    pub fn new(secret: &str, ttl_minutes: i64) -> Self {
        Self {
            enc: EncodingKey::from_secret(secret.as_bytes()),
            dec: DecodingKey::from_secret(secret.as_bytes()),
            ttl_minutes,
        }
    }

    pub fn ttl_seconds(&self) -> i64 {
        self.ttl_minutes * 60
    }

    pub fn issue(&self, user_id: u64, username: &str, ver: u32) -> AppResult<String> {
        let now = Utc::now().timestamp();
        let claims =
            Claims { sub: user_id, username: username.to_string(), iat: now, exp: now + self.ttl_seconds(), ver };
        encode(&Header::new(Algorithm::HS256), &claims, &self.enc).map_err(|e| AppError::Internal(e.into()))
    }

    pub fn verify(&self, token: &str) -> AppResult<Claims> {
        let mut v = Validation::new(Algorithm::HS256);
        v.leeway = 5;
        decode::<Claims>(token, &self.dec, &v).map(|d| d.claims).map_err(|_| AppError::Unauthorized)
    }
}

/// Sinh token ngẫu nhiên 256-bit (hex) cho refresh token.
pub fn random_token() -> String {
    let mut buf = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut buf);
    hex::encode(buf)
}

pub fn sha256_hex(input: &str) -> String {
    hex::encode(Sha256::digest(input.as_bytes()))
}

fn csrf_mac(secret: &str, refresh_token: &str) -> Hmac<Sha256> {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("khoá HMAC hợp lệ");
    mac.update(b"miho-csrf:");
    mac.update(refresh_token.as_bytes());
    mac
}

/// CSRF token cho các thao tác xác thực bằng cookie (làm mới phiên, đăng xuất): HMAC của refresh token,
/// nên chỉ ai đọc được cookie CSRF của trang (cùng origin) mới gửi đúng, và không ghép được với refresh token khác.
pub fn csrf_token(secret: &str, refresh_token: &str) -> String {
    hex::encode(csrf_mac(secret, refresh_token).finalize().into_bytes())
}

/// So CSRF token gửi trong header với refresh token trong cookie (so sánh thời gian hằng).
pub fn csrf_valid(secret: &str, refresh_token: &str, token: &str) -> bool {
    let Ok(raw) = hex::decode(token) else { return false };
    csrf_mac(secret, refresh_token).verify_slice(&raw).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_roundtrip() {
        let h = hash_password("Miho@2026").unwrap();
        assert!(verify_password("Miho@2026", &h));
        assert!(!verify_password("sai", &h));
    }

    #[test]
    fn password_policy() {
        let p = PasswordPolicy::default();
        assert!(p.check("password", "miho2026").is_ok());
        assert!(p.check("password", "miho202").is_err());
        assert!(p.check("password", "12345678").is_err());
        assert!(p.check("password", "mihomiho").is_err());
        assert_eq!(p.describe(), "Mật khẩu phải có ít nhất 8 ký tự, gồm chữ, số");

        let strict = PasswordPolicy { min_length: 10, require_upper: true, require_special: true, ..p };
        assert!(strict.check("password", "Miho@2026x").is_ok());
        assert!(strict.check("password", "miho@2026x").is_err());
        assert!(strict.check("password", "Miho20261x").is_err());
        assert!(strict.check("password", "Miho@2026").is_err());
        // Chữ hoa tiếng Việt có dấu vẫn tính là chữ hoa.
        assert!(strict.check("password", "Đào@20261x").is_ok());

        let loose = PasswordPolicy {
            min_length: 8,
            require_letter: false,
            require_upper: false,
            require_digit: false,
            require_special: false,
        };
        assert!(loose.check("password", "12345678").is_ok());
        assert_eq!(loose.describe(), "Mật khẩu phải có ít nhất 8 ký tự");
        match strict.check("new_password", "x") {
            Err(AppError::Validation(m)) => assert!(m.contains_key("new_password")),
            other => panic!("cần lỗi theo trường, nhận {other:?}"),
        }
    }

    #[test]
    fn csrf() {
        let secret = "0123456789abcdef0123456789abcdef";
        let t = csrf_token(secret, "rt-1");
        assert_eq!(t.len(), 64);
        assert!(csrf_valid(secret, "rt-1", &t));
        assert!(!csrf_valid(secret, "rt-2", &t));
        assert!(!csrf_valid("khac-0123456789abcdef0123456789ab", "rt-1", &t));
        assert!(!csrf_valid(secret, "rt-1", ""));
        assert!(!csrf_valid(secret, "rt-1", "zz"));
        assert!(!csrf_valid(secret, "rt-1", &t[..62]));
    }

    #[test]
    fn jwt_roundtrip() {
        let k = JwtKeys::new("0123456789abcdef0123456789abcdef", 15);
        let t = k.issue(7, "admin", 3).unwrap();
        let c = k.verify(&t).unwrap();
        assert_eq!((c.sub, c.ver), (7, 3));
        assert!(k.verify("x.y.z").is_err());
    }
}
