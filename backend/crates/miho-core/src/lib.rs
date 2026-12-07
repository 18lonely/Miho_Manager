//! Lõi nghiệp vụ Miho: cấu hình, lỗi, bảo mật, phân quyền, đánh số chứng từ,
//! chuẩn hoá văn bản. Các engine tồn kho / giá vốn / hạch toán sẽ nằm ở đây.

pub mod audit;
pub mod config;
pub mod error;
pub mod permissions;
pub mod product;
pub mod security;
pub mod sequence;
pub mod text;

pub use error::{AppError, AppResult};
