use std::collections::BTreeMap;

/// Lỗi ứng dụng. Lớp API chuyển thành phản hồi RFC 7807.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{0}")]
    BadRequest(String),
    #[error("Dữ liệu không hợp lệ")]
    Validation(BTreeMap<String, Vec<String>>),
    #[error("Chưa đăng nhập hoặc phiên đã hết hạn")]
    Unauthorized,
    #[error("Bạn không có quyền thực hiện thao tác này")]
    Forbidden,
    #[error("{0}")]
    NotFound(String),
    #[error("{0}")]
    Conflict(String),
    /// Tranh chấp tạm thời (deadlock, chờ khoá, yêu cầu cùng khoá đang xử lý...): không có gì được ghi, gửi lại là
    /// chạy được. HTTP 409 như `Conflict` nhưng mã RETRY để client tự thử lại (`api/client.ts`).
    #[error("{0}")]
    Retry(String),
    /// Vi phạm quy tắc nghiệp vụ, kèm mã lỗi máy đọc được (vd STOCK_NOT_ENOUGH).
    #[error("{message}")]
    Business { code: &'static str, message: String },
    #[error("Quá nhiều yêu cầu, vui lòng thử lại sau {retry_after} giây")]
    TooManyRequests { retry_after: u64 },
    #[error("Lỗi hệ thống")]
    Internal(#[from] anyhow::Error),
}

impl AppError {
    pub fn business(code: &'static str, message: impl Into<String>) -> Self {
        Self::Business { code, message: message.into() }
    }

    pub fn field(field: &str, message: impl Into<String>) -> Self {
        let mut map = BTreeMap::new();
        map.insert(field.to_string(), vec![message.into()]);
        Self::Validation(map)
    }

    pub fn status(&self) -> u16 {
        match self {
            Self::BadRequest(_) | Self::Validation(_) => 400,
            Self::Unauthorized => 401,
            Self::Forbidden => 403,
            Self::NotFound(_) => 404,
            Self::Conflict(_) | Self::Retry(_) => 409,
            Self::Business { .. } => 422,
            Self::TooManyRequests { .. } => 429,
            Self::Internal(_) => 500,
        }
    }

    pub fn code(&self) -> &'static str {
        match self {
            Self::BadRequest(_) => "BAD_REQUEST",
            Self::Validation(_) => "VALIDATION_FAILED",
            Self::Unauthorized => "UNAUTHORIZED",
            Self::Forbidden => "FORBIDDEN",
            Self::NotFound(_) => "NOT_FOUND",
            Self::Conflict(_) => "CONFLICT",
            Self::Retry(_) => "RETRY",
            Self::Business { code, .. } => code,
            Self::TooManyRequests { .. } => "TOO_MANY_REQUESTS",
            Self::Internal(_) => "INTERNAL_ERROR",
        }
    }
}

impl From<sqlx::Error> for AppError {
    fn from(e: sqlx::Error) -> Self {
        let mysql_no = e
            .as_database_error()
            .and_then(|d| d.try_downcast_ref::<sqlx::mysql::MySqlDatabaseError>())
            .map(|m| m.number());
        // RowNotFound (dòng `fetch_one` cần có mà không có) là lỗi dữ liệu / lập trình, không phải "không tìm thấy"
        // cho người dùng: rơi xuống nhánh Internal (500, có log). Tra theo id người dùng gửi lên thì dùng
        // `fetch_optional` + `AppError::NotFound`.
        match mysql_no.and_then(Self::from_mysql_number) {
            Some(mapped) => {
                if matches!(mysql_no, Some(1213 | 1205)) {
                    // Không còn là lỗi 500 nên ghi lại để theo dõi tần suất tranh chấp khoá.
                    tracing::warn!(error = %e, "tranh chấp khoá CSDL, trả 409 để thử lại");
                }
                mapped
            }
            None => Self::Internal(e.into()),
        }
    }
}

impl AppError {
    /// Lỗi MySQL có ý nghĩa với người dùng (theo mã lỗi); mã khác là lỗi hệ thống.
    fn from_mysql_number(no: u16) -> Option<Self> {
        Some(match no {
            1062 => Self::Conflict("Dữ liệu bị trùng (mã, số điện thoại, ...) với bản ghi đã có".into()),
            1451 => Self::Conflict(
                "Dữ liệu đang được sử dụng ở nơi khác nên không xoá được — hãy chuyển sang \"Ngừng sử dụng\"".into(),
            ),
            1452 => Self::BadRequest("Dữ liệu liên kết (kho, đối tác, tài khoản…) không tồn tại".into()),
            3819 => Self::BadRequest("Dữ liệu vi phạm ràng buộc kiểm tra (số âm, giá trị không hợp lệ…)".into()),
            // Deadlock (MySQL huỷ cả giao dịch) / hết thời gian chờ khoá (MySQL chỉ huỷ câu lệnh, handler trả lỗi nên
            // giao dịch bị rollback khi bỏ): không có gì được ghi, gửi lại là chạy được.
            1213 | 1205 => Self::Retry("Dữ liệu đang được thao tác đồng thời, vui lòng thử lại".into()),
            _ => return None,
        })
    }
}

impl From<redis::RedisError> for AppError {
    fn from(e: redis::RedisError) -> Self {
        Self::Internal(e.into())
    }
}

pub type AppResult<T> = Result<T, AppError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mysql_lock_errors_are_retryable_conflicts() {
        for no in [1213, 1205] {
            let e = AppError::from_mysql_number(no).expect("có ánh xạ");
            assert_eq!((e.status(), e.code()), (409, "RETRY"));
            assert!(e.to_string().contains("thử lại"));
        }
        // Trùng dữ liệu vẫn là CONFLICT: gửi lại không giải quyết được, client không tự thử lại.
        assert_eq!(AppError::from_mysql_number(1062).map(|e| e.code()), Some("CONFLICT"));
        assert_eq!(AppError::from_mysql_number(3819).map(|e| e.status()), Some(400));
        assert!(AppError::from_mysql_number(1146).is_none());
    }
}
