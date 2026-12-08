//! Xử lý ảnh khi tải lên: xoay theo EXIF Orientation, chuyển WebP (không còn EXIF / metadata),
//! tạo ảnh thu nhỏ 200px và 600px (cạnh dài nhất, không phóng to ảnh nhỏ hơn).

use std::io::Cursor;

use anyhow::{anyhow, Context};
use image::{DynamicImage, ImageDecoder, ImageReader, Limits};

/// Các cỡ ảnh thu nhỏ (cạnh dài nhất, px). Lưu trên MinIO với khoá `{khoá gốc}_{cỡ}`.
pub const THUMB_SIZES: [u32; 2] = [200, 600];

/// Kích thước tối đa mỗi chiều nhận xử lý (chặn ảnh "bom giải nén").
const MAX_DIMENSION: u32 = 12_000;

pub struct Processed {
    /// Ảnh gốc đã xoay đúng chiều, chuyển WebP.
    pub original: Vec<u8>,
    /// (cỡ, dữ liệu WebP) theo thứ tự `THUMB_SIZES`.
    pub thumbs: Vec<(u32, Vec<u8>)>,
}

pub fn process(data: &[u8]) -> anyhow::Result<Processed> {
    let mut reader = ImageReader::new(Cursor::new(data)).with_guessed_format()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_DIMENSION);
    limits.max_image_height = Some(MAX_DIMENSION);
    limits.max_alloc = Some(512 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().context("không đọc được ảnh")?;
    let orientation = decoder.orientation()?;
    let mut img = DynamicImage::from_decoder(decoder).context("không giải mã được ảnh")?;
    img.apply_orientation(orientation);

    let original = encode(&img, 90.0)?;
    let thumbs = THUMB_SIZES
        .iter()
        .map(|&size| {
            let data = if img.width().max(img.height()) <= size {
                encode(&img, 80.0)?
            } else {
                encode(&img.thumbnail(size, size), 80.0)?
            };
            Ok((size, data))
        })
        .collect::<anyhow::Result<_>>()?;
    Ok(Processed { original, thumbs })
}

/// Mã hoá WebP có mất dữ liệu; giữ kênh trong suốt nếu ảnh có.
fn encode(img: &DynamicImage, quality: f32) -> anyhow::Result<Vec<u8>> {
    let (w, h) = (img.width(), img.height());
    let mem = if img.color().has_alpha() {
        let buf = img.to_rgba8();
        webp::Encoder::from_rgba(&buf, w, h).encode_simple(false, quality)
    } else {
        let buf = img.to_rgb8();
        webp::Encoder::from_rgb(&buf, w, h).encode_simple(false, quality)
    }
    .map_err(|e| anyhow!("không mã hoá được WebP: {e:?}"))?;
    Ok(mem.to_vec())
}

/// Đổi đuôi tên file thành `.webp` (tên không có đuôi thì thêm vào).
pub fn webp_name(name: &str) -> String {
    let stem = match name.rfind('.') {
        Some(i) if i > 0 => &name[..i],
        _ => name,
    };
    format!("{stem}.webp")
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgb, RgbImage, Rgba, RgbaImage};

    fn dims(webp: &[u8]) -> (u32, u32) {
        assert!(webp.starts_with(b"RIFF") && &webp[8..12] == b"WEBP");
        let img = image::load_from_memory_with_format(webp, ImageFormat::WebP).unwrap();
        (img.width(), img.height())
    }

    /// JPEG 800×400 kèm đoạn APP1 Exif: Orientation = 6 (xoay 90° theo chiều kim đồng hồ) và Make = "SECRET".
    fn jpeg_with_exif() -> Vec<u8> {
        let img = RgbImage::from_fn(800, 400, |x, _| if x < 400 { Rgb([255, 0, 0]) } else { Rgb([0, 0, 255]) });
        let mut jpg = Vec::new();
        DynamicImage::ImageRgb8(img).write_to(&mut Cursor::new(&mut jpg), ImageFormat::Jpeg).unwrap();
        // TIFF big-endian, IFD0 có 2 mục: Make (0x010F, ASCII, 7 byte ở offset 38) và Orientation (0x0112, SHORT).
        let mut tiff = b"MM\x00\x2A\x00\x00\x00\x08".to_vec();
        tiff.extend_from_slice(&[0x00, 0x02]);
        tiff.extend_from_slice(&[0x01, 0x0F, 0x00, 0x02, 0x00, 0x00, 0x00, 0x07, 0x00, 0x00, 0x00, 0x26]);
        tiff.extend_from_slice(&[0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00]);
        tiff.extend_from_slice(&[0x00, 0x00, 0x00, 0x00]);
        tiff.extend_from_slice(b"SECRET\0");
        let mut app1 = b"Exif\0\0".to_vec();
        app1.extend_from_slice(&tiff);
        let len = (app1.len() + 2) as u16;
        let mut out = vec![0xFF, 0xD8, 0xFF, 0xE1];
        out.extend_from_slice(&len.to_be_bytes());
        out.extend_from_slice(&app1);
        out.extend_from_slice(&jpg[2..]);
        out
    }

    #[test]
    fn rotates_strips_exif_and_makes_thumbs() {
        let src = jpeg_with_exif();
        assert!(src.windows(6).any(|w| w == b"SECRET"));
        let p = process(&src).unwrap();
        assert_eq!(dims(&p.original), (400, 800), "xoay theo Orientation");
        for data in std::iter::once(&p.original).chain(p.thumbs.iter().map(|(_, d)| d)) {
            assert!(!data.windows(6).any(|w| w == b"SECRET"), "không còn EXIF");
            assert!(!data.windows(4).any(|w| w == b"EXIF"));
        }
        assert_eq!(p.thumbs.len(), 2);
        assert_eq!((p.thumbs[0].0, dims(&p.thumbs[0].1)), (200, (100, 200)));
        assert_eq!((p.thumbs[1].0, dims(&p.thumbs[1].1)), (600, (300, 600)));
    }

    #[test]
    fn small_png_keeps_size_and_alpha() {
        let img = RgbaImage::from_pixel(150, 90, Rgba([10, 20, 30, 128]));
        let mut png = Vec::new();
        DynamicImage::ImageRgba8(img).write_to(&mut Cursor::new(&mut png), ImageFormat::Png).unwrap();
        let p = process(&png).unwrap();
        assert_eq!(dims(&p.original), (150, 90));
        assert_eq!(dims(&p.thumbs[0].1), (150, 90), "không phóng to");
        let out = image::load_from_memory(&p.thumbs[1].1).unwrap();
        assert!(out.color().has_alpha());
    }

    #[test]
    fn rejects_broken_image() {
        assert!(process(&[0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, b'J', b'F']).is_err());
    }

    #[test]
    fn renames_to_webp() {
        assert_eq!(webp_name("anh.SP.JPG"), "anh.SP.webp");
        assert_eq!(webp_name("anh"), "anh.webp");
        assert_eq!(webp_name(".hidden"), ".hidden.webp");
    }
}
