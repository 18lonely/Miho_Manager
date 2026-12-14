//! Sao lưu (UC-SYS-07, §3.8): job, lịch sử chạy, sao lưu ngay, kiểm tra khôi phục, tải bản sao lưu, dung lượng ổ đĩa.
//!
//! - Việc sao lưu do dịch vụ `backup` làm (`deploy/backup/backup.sh`): API chỉ thêm lượt chạy / đặt kiểm tra khôi phục
//!   ở trạng thái QUEUED, dịch vụ nhận trong khoảng 20 giây và ghi kết quả vào `backup_runs`.
//! - Thư mục bản sao lưu (volume `backups`) và một thư mục trên ổ máy chủ (`/host-disk`) mount chỉ đọc vào API.
//! - Cảnh báo (`spawn_alerts`, mỗi 5 phút): lượt sao lưu / kiểm tra khôi phục lỗi (một lần mỗi lượt); mỗi ngày một lần
//!   nếu chưa có bản sao lưu thành công trong 26 giờ hoặc ổ đĩa trống dưới 20%.

use std::time::Duration;

use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::header;
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use miho_core::stock::vn_date;
use miho_core::AppError;
use serde::Serialize;
use serde_json::{json, Value};
use tokio::io::AsyncReadExt;

use crate::auth::AuthUser;
use crate::common::log_change;
use crate::error::ApiResult;
use crate::notify::{self, Note, Scope};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(overview))
        .route("/run", post(run_now))
        .route("/runs/{id}/restore-check", post(restore_check))
        .route("/runs/{id}/download", get(download))
}

/// Thư mục bản sao CSDL trong volume `backups` (dịch vụ backup ghi, API chỉ đọc).
const DB_DIR: &str = "/backups/db/";
/// Đường dẫn trong container → tên hiển thị; `/host-disk` là `HOST_DISK_DIR` trên máy chủ,
/// `/backups` là `BACKUP_DIR` (mặc định volume `backups` trong đĩa Docker).
const DISKS: [(&str, &str); 2] = [("/host-disk", "Ổ đĩa máy chủ"), ("/backups", "Ổ chứa bản sao lưu")];
const DISK_MIN_FREE_PCT: f64 = 20.0;
const STALE_HOURS: i64 = 26;

#[derive(Serialize, sqlx::FromRow)]
struct JobRow {
    id: u64,
    name: String,
    cron: String,
    target: String,
    include_db: bool,
    include_files: bool,
    retention_days: i32,
    is_active: bool,
}

#[derive(Serialize, sqlx::FromRow)]
struct RunRow {
    id: u64,
    job_name: Option<String>,
    trigger_type: String,
    created_by_name: Option<String>,
    started_at: DateTime<Utc>,
    finished_at: Option<DateTime<Utc>>,
    status: String,
    size_bytes: Option<u64>,
    location: Option<String>,
    remote_location: Option<String>,
    sha256: Option<String>,
    restore_verified: bool,
    restore_status: Option<String>,
    restore_checked_at: Option<DateTime<Utc>>,
    restore_note: Option<String>,
    error: Option<String>,
    #[sqlx(skip)]
    file_exists: bool,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Disk {
    path: String,
    label: String,
    total_bytes: u64,
    free_bytes: u64,
    free_pct: f64,
}

/// Đọc kết quả `df -kP`: (điểm mount, tổng KB, còn trống KB). Đọc từ phải sang vì tên filesystem có thể chứa khoảng trắng.
fn parse_df(out: &str) -> Vec<(String, u64, u64)> {
    out.lines()
        .skip(1)
        .filter_map(|line| {
            let f: Vec<&str> = line.split_whitespace().collect();
            let n = f.len();
            if n < 6 {
                return None;
            }
            Some((f[n - 1].to_string(), f[n - 5].parse().ok()?, f[n - 3].parse().ok()?))
        })
        .collect()
}

async fn disks() -> Vec<Disk> {
    let mut paths = Vec::new();
    for (p, _) in DISKS {
        if tokio::fs::metadata(p).await.is_ok() {
            paths.push(p);
        }
    }
    if paths.is_empty() {
        return Vec::new();
    }
    let Ok(out) = tokio::process::Command::new("df").arg("-kP").args(&paths).output().await else {
        return Vec::new();
    };
    parse_df(&String::from_utf8_lossy(&out.stdout))
        .into_iter()
        .filter_map(|(mount, total, free)| {
            let label = DISKS.iter().find(|(p, _)| *p == mount)?.1;
            (total > 0).then(|| Disk {
                path: mount,
                label: label.into(),
                total_bytes: total * 1024,
                free_bytes: free * 1024,
                free_pct: (free as f64 * 1000.0 / total as f64).round() / 10.0,
            })
        })
        .collect()
}

/// Chỉ phục vụ file nằm thẳng trong thư mục bản sao CSDL (chặn đường dẫn lạ nếu dữ liệu bị sửa).
fn safe_location(loc: &str) -> Option<&str> {
    let name = loc.strip_prefix(DB_DIR)?;
    (!name.is_empty() && !name.contains('/') && !name.contains("..")).then_some(name)
}

async fn file_exists(loc: Option<&str>) -> bool {
    match loc.filter(|l| safe_location(l).is_some()) {
        Some(l) => tokio::fs::metadata(l).await.is_ok_and(|m| m.is_file()),
        None => false,
    }
}

async fn overview(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("monitor.backup.view")?;
    let jobs: Vec<JobRow> = sqlx::query_as(
        "SELECT id, name, cron, target, include_db, include_files, retention_days, is_active FROM backup_jobs ORDER BY id",
    )
    .fetch_all(&state.db)
    .await?;
    let mut runs: Vec<RunRow> = sqlx::query_as(
        "SELECT r.id, j.name AS job_name, r.trigger_type, u.full_name AS created_by_name, r.started_at, r.finished_at, r.status,
                r.size_bytes, r.location, r.remote_location, r.sha256, r.restore_verified, r.restore_status, r.restore_checked_at,
                r.restore_note, r.error
           FROM backup_runs r LEFT JOIN backup_jobs j ON j.id = r.job_id LEFT JOIN users u ON u.id = r.created_by
          ORDER BY r.id DESC LIMIT 60",
    )
    .fetch_all(&state.db)
    .await?;
    for r in &mut runs {
        r.file_exists = file_exists(r.location.as_deref()).await;
    }
    Ok(Json(json!({ "jobs": jobs, "runs": runs, "disks": disks().await, "min_free_pct": DISK_MIN_FREE_PCT })))
}

async fn run_now(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    user.require("monitor.backup.run")?;
    let mut tx = state.db.begin().await?;
    let busy: Option<(u64,)> =
        sqlx::query_as("SELECT id FROM backup_runs WHERE status IN ('QUEUED', 'RUNNING') LIMIT 1 FOR UPDATE")
            .fetch_optional(&mut *tx)
            .await?;
    if busy.is_some() {
        return Err(AppError::business("BACKUP_BUSY", "Đang có lượt sao lưu chờ chạy hoặc đang chạy").into());
    }
    let job: Option<(u64,)> = sqlx::query_as("SELECT id FROM backup_jobs WHERE is_active = 1 ORDER BY id LIMIT 1")
        .fetch_optional(&mut *tx)
        .await?;
    let id = sqlx::query(
        "INSERT INTO backup_runs (job_id, trigger_type, created_by, started_at, status) VALUES (?, 'MANUAL', ?, UTC_TIMESTAMP(3), 'QUEUED')",
    )
    .bind(job.map(|j| j.0))
    .bind(user.id)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    log_change(
        &mut *tx,
        &user.actor,
        "RUN",
        "monitor",
        "backup_run",
        id,
        None,
        None,
        Some(json!({ "status": "QUEUED" })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id })))
}

async fn restore_check(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Json<Value>> {
    user.require("monitor.backup.restore")?;
    let mut tx = state.db.begin().await?;
    let run: (String, Option<String>) =
        sqlx::query_as("SELECT status, location FROM backup_runs WHERE id = ? FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::NotFound("Không tìm thấy lượt sao lưu".into()))?;
    if run.0 != "SUCCESS" || !file_exists(run.1.as_deref()).await {
        return Err(AppError::business(
            "BACKUP_NOT_RESTORABLE",
            "Chỉ kiểm tra được bản sao lưu thành công còn file trên máy chủ",
        )
        .into());
    }
    let busy: Option<(u64,)> =
        sqlx::query_as("SELECT id FROM backup_runs WHERE restore_status IN ('QUEUED', 'RUNNING') LIMIT 1 FOR UPDATE")
            .fetch_optional(&mut *tx)
            .await?;
    if busy.is_some() {
        return Err(
            AppError::business("BACKUP_BUSY", "Đang có một lượt kiểm tra khôi phục chờ chạy hoặc đang chạy").into()
        );
    }
    sqlx::query("UPDATE backup_runs SET restore_status = 'QUEUED', restore_note = NULL WHERE id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    log_change(
        &mut *tx,
        &user.actor,
        "RESTORE_CHECK",
        "monitor",
        "backup_run",
        id,
        None,
        None,
        Some(json!({ "restore_status": "QUEUED" })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id })))
}

async fn download(State(state): State<AppState>, user: AuthUser, Path(id): Path<u64>) -> ApiResult<Response> {
    user.require("monitor.backup.download")?;
    let gone = || AppError::NotFound("File sao lưu không còn trên máy chủ (đã xoá theo hạn lưu giữ)".into());
    let (loc,): (Option<String>,) =
        sqlx::query_as("SELECT location FROM backup_runs WHERE id = ? AND status = 'SUCCESS'")
            .bind(id)
            .fetch_optional(&state.db)
            .await?
            .ok_or_else(|| AppError::NotFound("Không tìm thấy bản sao lưu".into()))?;
    let loc = loc.ok_or_else(gone)?;
    let name = safe_location(&loc).ok_or_else(gone)?.to_string();
    let file = tokio::fs::File::open(&loc).await.map_err(|_| gone())?;
    let size = file.metadata().await.map_err(|_| gone())?.len();
    log_change(&state.db, &user.actor, "DOWNLOAD", "monitor", "backup_run", id, Some(&name), None, None).await?;

    let stream = futures_util::stream::unfold(Some(file), |f| async move {
        let mut f = f?;
        let mut buf = vec![0u8; 256 * 1024];
        match f.read(&mut buf).await {
            Ok(0) => None,
            Ok(n) => {
                buf.truncate(n);
                Some((Ok(buf), Some(f)))
            }
            Err(e) => Some((Err::<Vec<u8>, std::io::Error>(e), None)),
        }
    });
    Response::builder()
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(header::CONTENT_LENGTH, size)
        .header(header::CONTENT_DISPOSITION, format!("attachment; filename=\"{name}\""))
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from_stream(stream))
        .map_err(|e| AppError::Internal(e.into()).into())
}

// ---------------------------------------------------------------- cảnh báo

pub fn spawn_alerts(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(300));
        loop {
            tick.tick().await;
            if let Err(e) = alerts(&state).await {
                tracing::warn!(error = %e, "kiểm tra cảnh báo sao lưu lỗi");
            }
        }
    });
}

/// Đặt khoá Redis của ngày cho một loại cảnh báo; true = chưa gửi hôm nay (nhiều replica không gửi trùng).
async fn once_today(state: &AppState, kind: &str) -> bool {
    let key = format!("notify:{kind}:{}", vn_date(Utc::now()));
    let mut conn = state.redis.clone();
    let r: redis::RedisResult<Option<String>> =
        redis::cmd("SET").arg(&key).arg("1").arg("NX").arg("EX").arg(2 * 86_400).query_async(&mut conn).await;
    matches!(r, Ok(Some(_)))
}

/// Người xem được màn hình Sao lưu, phạm vi toàn công ty, kèm ADMIN.
async fn to_admins(conn: &mut sqlx::MySqlConnection, note: &Note) -> sqlx::Result<Vec<u64>> {
    notify::to_permission(conn, "monitor.backup.view", Scope::Company, true, None, note).await
}

fn short(s: Option<String>) -> Option<String> {
    s.map(|s| s.chars().take(300).collect())
}

async fn alerts(state: &AppState) -> anyhow::Result<()> {
    let mut tx = state.db.begin().await?;
    let mut sent = Vec::new();
    // Lượt sao lưu / kiểm tra khôi phục lỗi: báo một lần mỗi lượt.
    let failed: Vec<(u64, String, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT id, status, error, restore_note FROM backup_runs
          WHERE alerted = 0 AND (status = 'FAILED' OR restore_status = 'FAILED') FOR UPDATE",
    )
    .fetch_all(&mut *tx)
    .await?;
    for (id, status, error, restore_note) in failed {
        sqlx::query("UPDATE backup_runs SET alerted = 1 WHERE id = ?").bind(id).execute(&mut *tx).await?;
        let note = if status == "FAILED" {
            Note {
                kind: "BACKUP_FAILED",
                title: format!("Sao lưu #{id} lỗi"),
                body: short(error),
                link: Some("/monitor/backups".into()),
            }
        } else {
            Note {
                kind: "BACKUP_FAILED",
                title: format!("Kiểm tra khôi phục bản sao lưu #{id} lỗi"),
                body: short(restore_note),
                link: Some("/monitor/backups".into()),
            }
        };
        sent.extend(to_admins(&mut tx, &note).await?);
    }

    // Không có bản sao lưu thành công gần đây (dịch vụ backup dừng / lỗi lặp lại).
    let (active, last_ok): (i64, Option<DateTime<Utc>>) = sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM backup_jobs WHERE is_active = 1),
                (SELECT MAX(finished_at) FROM backup_runs WHERE status = 'SUCCESS')",
    )
    .fetch_one(&mut *tx)
    .await?;
    let stale = last_ok.is_none_or(|t| Utc::now() - t > chrono::Duration::hours(STALE_HOURS));
    if active > 0 && stale && once_today(state, "backup-stale").await {
        let body = match last_ok {
            Some(t) => format!(
                "Bản sao lưu thành công gần nhất lúc {}",
                t.with_timezone(&miho_core::sequence::vn_offset()).format("%H:%M %d/%m/%Y")
            ),
            None => "Chưa có bản sao lưu thành công nào. Kiểm tra dịch vụ backup".into(),
        };
        let note = Note {
            kind: "BACKUP_FAILED",
            title: format!("Không có bản sao lưu thành công trong {STALE_HOURS} giờ"),
            body: Some(body),
            link: Some("/monitor/backups".into()),
        };
        sent.extend(to_admins(&mut tx, &note).await?);
    }

    // Ổ đĩa trống dưới ngưỡng.
    let low: Vec<String> = disks()
        .await
        .into_iter()
        .filter(|d| d.free_pct < DISK_MIN_FREE_PCT)
        .map(|d| format!("{}: còn trống {}% ({} GB)", d.label, d.free_pct, d.free_bytes / 1_073_741_824))
        .collect();
    if !low.is_empty() && once_today(state, "disk-low").await {
        let note = Note {
            kind: "DISK_LOW",
            title: format!("Ổ đĩa sắp đầy (trống dưới {DISK_MIN_FREE_PCT}%)"),
            body: Some(low.join("; ")),
            link: Some("/monitor/backups".into()),
        };
        sent.extend(to_admins(&mut tx, &note).await?);
    }

    tx.commit().await?;
    sent.sort_unstable();
    sent.dedup();
    notify::publish(state, &sent).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_df_output() {
        let out = "Filesystem     1024-blocks     Used Available Capacity Mounted on\n\
                   D:\\              287538172 42484992 245053180      15% /host-disk\n\
                   /dev/sdd       1055762868 19796668 982262728       2% /backups\n";
        assert_eq!(
            parse_df(out),
            vec![("/host-disk".into(), 287_538_172, 245_053_180), ("/backups".into(), 1_055_762_868, 982_262_728)]
        );
        assert!(parse_df("Filesystem 1024-blocks Used Available Capacity Mounted on\n").is_empty());
    }

    #[test]
    fn only_serves_files_in_backup_dir() {
        assert_eq!(
            safe_location("/backups/db/miho-20261208-010000.sql.gz.enc"),
            Some("miho-20261208-010000.sql.gz.enc")
        );
        assert_eq!(safe_location("/backups/db/../../etc/passwd"), None);
        assert_eq!(safe_location("/backups/db/sub/x"), None);
        assert_eq!(safe_location("/etc/passwd"), None);
        assert_eq!(safe_location("/backups/db/"), None);
    }
}
