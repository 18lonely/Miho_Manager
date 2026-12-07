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
            Self::Conflict(_) => 409,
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
        match (&e, mysql_no) {
            (sqlx::Error::RowNotFound, _) => Self::NotFound("Không tìm thấy dữ liệu".into()),
            (_, Some(1062)) => Self::Conflict("Dữ liệu bị trùng (mã, số điện thoại, ...) với bản ghi đã có".into()),
            (_, Some(1451)) => Self::Conflict(
                "Dữ liệu đang được sử dụng ở nơi khác nên không xoá được — hãy chuyển sang \"Ngừng sử dụng\"".into(),
            ),
            (_, Some(1452)) => Self::BadRequest("Dữ liệu liên kết (kho, đối tác, tài khoản…) không tồn tại".into()),
            (_, Some(3819)) => Self::BadRequest("Dữ liệu vi phạm ràng buộc kiểm tra (số âm, giá trị không hợp lệ…)".into()),
            _ => Self::Internal(e.into()),
        }
    }
}

impl From<redis::RedisError> for AppError {
    fn from(e: redis::RedisError) -> Self {
        Self::Internal(e.into())
    }
}

pub type AppResult<T> = Result<T, AppError>;
