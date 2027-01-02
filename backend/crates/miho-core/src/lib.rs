//! Lõi nghiệp vụ Miho: cấu hình, lỗi, bảo mật, phân quyền, đánh số chứng từ,
//! chuẩn hoá văn bản, giá vốn (`inventory`), engine ghi sổ kho (`stock`) và engine hạch toán (`journal`).

pub mod allocation;
pub mod audit;
pub mod cod;
pub mod config;
pub mod count;
pub mod damage;
pub mod debt;
pub mod error;
pub mod inventory;
pub mod journal;
pub mod metrics;
pub mod permissions;
pub mod photo;
pub mod pricing;
pub mod product;
pub mod purchase;
pub mod recost;
pub mod report;
pub mod returns;
pub mod sales;
pub mod security;
pub mod sequence;
pub mod stock;
pub mod text;
pub mod totals;

pub use error::{AppError, AppResult};
