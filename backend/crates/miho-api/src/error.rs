use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use miho_core::AppError;
use serde_json::json;

/// Bọc `AppError` để trả về dạng RFC 7807 (application/problem+json).
#[derive(Debug)]
pub struct ApiError(pub AppError);

impl<E> From<E> for ApiError
where
    AppError: From<E>,
{
    fn from(e: E) -> Self {
        Self(AppError::from(e))
    }
}

pub type ApiResult<T> = Result<T, ApiError>;

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let err = self.0;
        let status = StatusCode::from_u16(err.status()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        if let AppError::Internal(e) = &err {
            tracing::error!(error = ?e, "lỗi nội bộ");
        }
        let mut body = json!({
            "type": format!("https://miho/errors/{}", err.code().to_lowercase()),
            "title": err.to_string(),
            "status": status.as_u16(),
            "code": err.code(),
        });
        if let AppError::Validation(fields) = &err {
            body["errors"] = json!(fields);
        }
        let mut res = (status, axum::Json(body)).into_response();
        res.headers_mut()
            .insert(header::CONTENT_TYPE, HeaderValue::from_static("application/problem+json"));
        if let AppError::TooManyRequests { retry_after } = err {
            if let Ok(v) = HeaderValue::from_str(&retry_after.to_string()) {
                res.headers_mut().insert(header::RETRY_AFTER, v);
            }
        }
        res
    }
}
