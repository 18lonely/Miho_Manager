use anyhow::anyhow;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use chrono::Utc;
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

/// Chính sách mật khẩu tối thiểu: ≥ 8 ký tự, có chữ và số.
pub fn validate_password_policy(password: &str) -> AppResult<()> {
    let ok = password.chars().count() >= 8
        && password.chars().any(|c| c.is_alphabetic())
        && password.chars().any(|c| c.is_ascii_digit());
    if ok {
        Ok(())
    } else {
        Err(AppError::field("password", "Mật khẩu phải có ít nhất 8 ký tự, gồm cả chữ và số"))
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
        let claims = Claims { sub: user_id, username: username.to_string(), iat: now, exp: now + self.ttl_seconds(), ver };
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
    fn jwt_roundtrip() {
        let k = JwtKeys::new("0123456789abcdef0123456789abcdef", 15);
        let t = k.issue(7, "admin", 3).unwrap();
        let c = k.verify(&t).unwrap();
        assert_eq!((c.sub, c.ver), (7, 3));
        assert!(k.verify("x.y.z").is_err());
    }
}
