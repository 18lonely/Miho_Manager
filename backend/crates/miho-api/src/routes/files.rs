//! Upload / tải file đính kèm (ảnh sản phẩm, chứng từ PDF, Excel…), tối đa MAX_UPLOAD_BYTES.
//! Quy trình: giới hạn tần suất → đọc file → kiểm tra kích thước → quét ClamAV → kiểm tra loại theo nội dung
//! → ảnh sản phẩm (`?purpose=product`) thì chuyển WebP, xoá EXIF, tạo bản thu nhỏ 200 / 600px (`miho_core::photo`)
//! → lưu MinIO → ghi bảng `files`. ClamAV chưa sẵn sàng thì từ chối (an toàn trước).

use axum::body::Body;
use axum::extract::{Multipart, Path, Query, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{Datelike, Utc};
use miho_core::{photo, AppError};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::auth::AuthUser;
use crate::common::log_change;
use crate::error::{ApiError, ApiResult};
use crate::middleware::hit;
use crate::state::AppState;
use crate::storage::sniff_mime;

pub fn router() -> Router<AppState> {
    Router::new().route("/", post(upload)).route("/{id}", get(info)).route("/{id}/content", get(content))
}

const LINK_TTL_SECONDS: i64 = 3600;

#[derive(Serialize, sqlx::FromRow)]
struct FileRow {
    id: u64,
    original_name: String,
    mime_type: String,
    size_bytes: u64,
    sha256: String,
    #[serde(skip)]
    object_key: String,
    #[serde(skip)]
    has_thumbs: bool,
}

#[derive(Serialize)]
struct FileRes {
    #[serde(flatten)]
    file: FileRow,
    url: String,
    /// Bản thu nhỏ 200px (chỉ với ảnh).
    thumb_url: Option<String>,
}

impl FileRes {
    fn new(state: &AppState, file: FileRow) -> Self {
        let thumb_url = file.mime_type.starts_with("image/").then(|| thumb_url(state, file.id));
        Self { url: signed_url(state, file.id), thumb_url, file }
    }
}

pub(crate) fn signed_url(state: &AppState, id: u64) -> String {
    let exp = Utc::now().timestamp() + LINK_TTL_SECONDS;
    format!("/api/v1/files/{id}/content?exp={exp}&sig={}", state.storage.sign(id, exp))
}

/// Link ảnh thu nhỏ 200px; file không có bản thu nhỏ (file cũ) thì trả bản gốc.
pub(crate) fn thumb_url(state: &AppState, id: u64) -> String {
    format!("{}&size=200", signed_url(state, id))
}

/// Biểu thức SQL lấy `file_id` ảnh đại diện của SKU `v` (ưu tiên ảnh riêng của SKU, không có thì lấy ảnh chính của sản phẩm).
pub(crate) const VARIANT_IMAGE_FILE_ID_SQL: &str = "COALESCE(
    (SELECT i.file_id FROM product_images i WHERE i.variant_id = v.id LIMIT 1),
    (SELECT i.file_id FROM product_images i WHERE i.product_id = v.product_id AND i.variant_id IS NULL
     ORDER BY i.is_primary DESC, i.sort_order, i.id LIMIT 1)
) AS image_file_id";

async fn allowed_mimes(state: &AppState) -> ApiResult<Vec<String>> {
    let row: Option<(Value,)> =
        sqlx::query_as("SELECT setting_value FROM system_settings WHERE setting_key = 'upload'")
            .fetch_optional(&state.db)
            .await?;
    Ok(row
        .and_then(|(v,)| v.get("allowed").cloned())
        .and_then(|a| serde_json::from_value::<Vec<String>>(a).ok())
        .unwrap_or_default())
}

/// Tên file an toàn để lưu/hiển thị (bỏ đường dẫn, ký tự điều khiển).
fn clean_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let s: String = base.chars().filter(|c| !c.is_control()).take(200).collect();
    if s.trim().is_empty() {
        "file".into()
    } else {
        s.trim().to_string()
    }
}

#[derive(Deserialize)]
struct UploadQ {
    /// `product`: ảnh sản phẩm, chuyển WebP / xoá EXIF / tạo bản thu nhỏ. Ảnh khác lưu nguyên.
    purpose: Option<String>,
}

async fn upload(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<UploadQ>,
    mut mp: Multipart,
) -> ApiResult<Json<FileRes>> {
    let limit = state.rate.read().await.upload_per_min;
    hit(&state, &format!("rl:upload:{}", user.id), limit, 60_000).await?;

    let mut file: Option<(String, Vec<u8>)> = None;
    while let Some(field) =
        mp.next_field().await.map_err(|e| AppError::BadRequest(format!("Dữ liệu upload lỗi: {e}")))?
    {
        if field.name() == Some("file") {
            let name = clean_name(field.file_name().unwrap_or("file"));
            let data = field.bytes().await.map_err(|_| {
                AppError::BadRequest(format!("File vượt quá {} MB", state.cfg.max_upload_bytes / 1024 / 1024))
            })?;
            file = Some((name, data.to_vec()));
            break;
        }
    }
    let (name, data) = file.ok_or_else(|| AppError::field("file", "Chưa chọn file"))?;
    if data.is_empty() {
        return Err(AppError::field("file", "File rỗng").into());
    }
    if data.len() > state.cfg.max_upload_bytes {
        return Err(
            AppError::field("file", format!("File vượt quá {} MB", state.cfg.max_upload_bytes / 1024 / 1024)).into()
        );
    }
    // Quét virus trước khi xét loại file để mọi file độc đều bị chặn và ghi nhật ký.
    match state.storage.scan(&data).await {
        Ok(None) => {}
        Ok(Some(virus)) => {
            tracing::warn!(user_id = user.id, file = %name, %virus, "phát hiện file nhiễm virus");
            log_change(
                &state.db,
                &user.actor,
                "UPLOAD_BLOCKED",
                "files",
                "file",
                0,
                Some(&name),
                None,
                Some(json!({ "virus": virus })),
            )
            .await?;
            return Err(AppError::business("FILE_INFECTED", "File bị phát hiện chứa mã độc nên đã bị từ chối").into());
        }
        Err(e) => {
            tracing::error!(error = %e, "ClamAV lỗi");
            return Err(AppError::business(
                "SCANNER_UNAVAILABLE",
                "Dịch vụ quét virus chưa sẵn sàng, vui lòng thử lại sau ít phút",
            )
            .into());
        }
    }

    let mime = sniff_mime(&data, &name).ok_or_else(|| {
        AppError::field("file", "Loại file không được hỗ trợ (chỉ nhận JPG, PNG, WEBP, PDF, XLSX, DOCX)")
    })?;
    if !allowed_mimes(&state).await?.iter().any(|m| m == mime) {
        return Err(AppError::field("file", "Loại file này đang bị tắt trong cấu hình upload").into());
    }

    let now = Utc::now();
    let key = format!("{:04}/{:02}/{}", now.year(), now.month(), uuid::Uuid::new_v4());
    let (name, data, mime, has_thumbs) = if mime.starts_with("image/") && q.purpose.as_deref() == Some("product") {
        let p = tokio::task::spawn_blocking(move || photo::process(&data))
            .await
            .map_err(|e| AppError::Internal(e.into()))?
            .map_err(|e| {
                tracing::info!(error = %e, file = %name, "không xử lý được ảnh");
                AppError::field("file", "File ảnh bị lỗi hoặc quá lớn (tối đa 12.000px mỗi chiều)")
            })?;
        for (size, thumb) in &p.thumbs {
            state.storage.put(&format!("{key}_{size}"), thumb, "image/webp").await.map_err(AppError::Internal)?;
        }
        (photo::webp_name(&name), p.original, "image/webp", true)
    } else {
        (name, data, mime, false)
    };
    let sha = hex::encode(Sha256::digest(&data));
    state.storage.put(&key, &data, mime).await.map_err(AppError::Internal)?;

    let mut tx = state.db.begin().await?;
    let id = sqlx::query(
        "INSERT INTO files (bucket, object_key, original_name, mime_type, size_bytes, sha256, has_thumbs, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&state.storage.bucket_name)
    .bind(&key)
    .bind(&name)
    .bind(mime)
    .bind(data.len() as u64)
    .bind(&sha)
    .bind(has_thumbs)
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    log_change(
        &mut *tx,
        &user.actor,
        "UPLOAD",
        "files",
        "file",
        id,
        Some(&name),
        None,
        Some(json!({ "name": name, "mime": mime, "size": data.len() })),
    )
    .await?;
    tx.commit().await?;

    let file = FileRow {
        id,
        original_name: name,
        mime_type: mime.into(),
        size_bytes: data.len() as u64,
        sha256: sha,
        object_key: key,
        has_thumbs,
    };
    Ok(Json(FileRes::new(&state, file)))
}

async fn load(state: &AppState, id: u64) -> ApiResult<FileRow> {
    Ok(sqlx::query_as::<_, FileRow>(
        "SELECT id, original_name, mime_type, size_bytes, sha256, object_key, has_thumbs FROM files WHERE id = ?",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Không tìm thấy file".into()))?)
}

/// Thông tin file + link tải mới (hạn 1 giờ). Chỉ người tải lên hoặc Quản trị hệ thống: file không gắn quyền
/// của module sở hữu, nên không cho người khác dò id để lấy link (link cho module khác cấp qua `signed_url`).
async fn info(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<FileRes>> {
    if !user.authz.roles.iter().any(|r| r == "ADMIN") {
        let owner: Option<(Option<u64>,)> =
            sqlx::query_as("SELECT uploaded_by FROM files WHERE id = ?").bind(id).fetch_optional(&state.db).await?;
        if owner.and_then(|(o,)| o) != Some(user.id) {
            return Err(AppError::Forbidden.into());
        }
    }
    let file = load(&state, id).await?;
    Ok(Json(FileRes::new(&state, file)))
}

#[derive(Deserialize)]
struct LinkQ {
    exp: i64,
    sig: String,
    /// Cỡ ảnh thu nhỏ (200 / 600); bỏ trống hoặc file không có bản thu nhỏ thì trả bản gốc.
    size: Option<u32>,
}

async fn content(
    State(state): State<AppState>,
    Path(id): Path<u64>,
    Query(q): Query<LinkQ>,
) -> Result<Response, ApiError> {
    if q.exp < Utc::now().timestamp() || !state.storage.verify(id, q.exp, &q.sig) {
        return Err(AppError::Forbidden.into());
    }
    let file = load(&state, id).await?;
    let key = match q.size {
        Some(size) if file.has_thumbs && photo::THUMB_SIZES.contains(&size) => format!("{}_{size}", file.object_key),
        _ => file.object_key.clone(),
    };
    let data = state.storage.get(&key).await.map_err(AppError::Internal)?;
    let inline = file.mime_type.starts_with("image/") || file.mime_type == "application/pdf";
    let encoded: String = file
        .original_name
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-._".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    let disposition = format!("{}; filename*=UTF-8''{encoded}", if inline { "inline" } else { "attachment" });
    let mut res = Response::new(Body::from(data));
    *res.status_mut() = StatusCode::OK;
    let h = res.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(&file.mime_type).unwrap_or(HeaderValue::from_static("application/octet-stream")),
    );
    if let Ok(v) = HeaderValue::from_str(&disposition) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=3600"));
    h.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    h.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"),
    );
    Ok(res)
}
