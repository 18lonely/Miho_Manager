//! Nhật ký kỹ thuật (§5.13 đặc tả): mọi sự kiện `tracing` mức WARN / ERROR được ghi vào bảng `tech_logs`, kèm mã yêu cầu,
//! đường dẫn, mã trả về và thời gian xử lý khi sự kiện xảy ra trong một request.
//!
//! - `Layer` chỉ gom sự kiện; ghi CSDL do một tác vụ nền làm (`spawn_writer`) nên CSDL chậm / lỗi không ảnh hưởng request.
//! - Chống tràn: hàng đợi có giới hạn và tối đa `MAX_PER_MINUTE` dòng mỗi phút (vd Redis mất kết nối thì mỗi request sinh
//!   một cảnh báo); phần bỏ bớt được ghi lại thành một dòng. Bản đầy đủ vẫn ở log JSON của container.
//! - Đường dẫn không kèm query string (có thể chứa tên / SĐT khách).
//! - Giữ `KEEP_DAYS` ngày. Số liệu nhanh (request / phút, p95, 429) nằm trong bộ nhớ, tính lại từ đầu khi khởi động lại.

use std::collections::{HashMap, VecDeque};
use std::fmt::{Debug, Write};
use std::net::IpAddr;
use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use std::time::{Duration, Instant};

use axum::extract::{Request, State};
use axum::middleware::Next;
use axum::response::Response;
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{MySql, MySqlPool, QueryBuilder};
use tokio::sync::mpsc;
use tracing::field::{Field, Visit};
use tracing::{Event, Level, Subscriber};
use tracing_subscriber::layer::{Context, Layer};

use crate::middleware::resolve_client_ip;
use crate::state::AppState;

const QUEUE: usize = 1_000;
const MAX_PER_MINUTE: u32 = 300;
pub const KEEP_DAYS: i64 = 30;
const MAX_MESSAGE: usize = 2_000;
const MAX_STACK: usize = 15_000;
/// Khoảng thời gian và số request tối đa giữ trong bộ nhớ cho số liệu nhanh.
pub const WINDOW: Duration = Duration::from_secs(15 * 60);
const MAX_HITS: usize = 200_000;

#[derive(Debug, Clone)]
struct Entry {
    ts: DateTime<Utc>,
    level: &'static str,
    message: String,
    stack: Option<String>,
    request: Option<RequestInfo>,
}

#[derive(Debug, Clone)]
struct RequestInfo {
    id: Option<String>,
    method: String,
    path: String,
    status: Option<u16>,
    duration_ms: u32,
}

/// Request đang xử lý: gom sự kiện tới khi có mã trả về. Gửi đi khi bị huỷ (`Drop`) để request bị ngắt giữa chừng hay panic
/// vẫn có log.
struct RequestLog {
    id: Option<String>,
    method: String,
    path: String,
    start: Instant,
    status: Mutex<Option<u16>>,
    entries: Mutex<Vec<Entry>>,
}

impl Drop for RequestLog {
    fn drop(&mut self) {
        let status = *lock(&self.status);
        let mut entries = std::mem::take(&mut *lock(&self.entries));
        // Trả 5xx mà không có dòng ERROR nào thì vẫn phải thấy trên màn hình.
        if status.is_some_and(|s| s >= 500) && !entries.iter().any(|e| e.level == "ERROR") {
            entries.push(Entry {
                ts: Utc::now(),
                level: "ERROR",
                message: format!("Trả về mã {}", status.unwrap_or_default()),
                stack: None,
                request: None,
            });
        }
        for mut e in entries {
            e.request = Some(RequestInfo {
                id: self.id.clone(),
                method: self.method.clone(),
                path: self.path.clone(),
                status,
                duration_ms: self.start.elapsed().as_millis() as u32,
            });
            send(e);
        }
    }
}

tokio::task_local! {
    static REQUEST: Arc<RequestLog>;
    /// Đặt khi chính tác vụ ghi log đang chạy: sự kiện của nó (vd câu INSERT chậm) không quay lại hàng đợi.
    static WRITING: ();
}

type Queue = (mpsc::Sender<Entry>, Mutex<Option<mpsc::Receiver<Entry>>>);
static QUEUE_CH: LazyLock<Queue> = LazyLock::new(|| {
    let (tx, rx) = mpsc::channel(QUEUE);
    (tx, Mutex::new(Some(rx)))
});
static DROPPED: Mutex<u32> = Mutex::new(0);
static HITS: Mutex<VecDeque<Hit>> = Mutex::new(VecDeque::new());

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn send(e: Entry) {
    if QUEUE_CH.0.try_send(e).is_err() {
        *lock(&DROPPED) += 1;
    }
}

fn cut(mut s: String, max: usize) -> String {
    if s.len() > max {
        let mut end = max;
        while !s.is_char_boundary(end) {
            end -= 1;
        }
        s.truncate(end);
        s.push('…');
    }
    s
}

// ---------------------------------------------------------------- gom sự kiện

/// Lớp `tracing` gom sự kiện WARN / ERROR.
pub struct TechLogLayer;

#[derive(Default)]
struct Fields {
    message: String,
    error: String,
    other: String,
}

impl Visit for Fields {
    fn record_debug(&mut self, field: &Field, value: &dyn Debug) {
        let _ = match field.name() {
            "message" => write!(self.message, "{value:?}"),
            "error" => write!(self.error, "{value:?}"),
            name => write!(self.other, "{}{name}={value:?}", if self.other.is_empty() { "" } else { ", " }),
        };
    }

    fn record_str(&mut self, field: &Field, value: &str) {
        self.record_debug(field, &format_args!("{value}"));
    }
}

/// Dòng tiêu đề (thông điệp, dòng đầu của lỗi) và chi tiết (nơi ghi, toàn bộ lỗi, các trường khác).
fn describe(f: &Fields, place: &str) -> (String, String) {
    let first = f.error.lines().next().unwrap_or_default();
    let message = match (f.message.is_empty(), first.is_empty()) {
        (false, false) => format!("{}: {first}", f.message),
        (false, true) => f.message.clone(),
        _ => first.to_string(),
    };
    let stack = [place, &f.error, &f.other].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n");
    (cut(message, MAX_MESSAGE), cut(stack, MAX_STACK))
}

impl<S: Subscriber> Layer<S> for TechLogLayer {
    fn on_event(&self, event: &Event<'_>, _ctx: Context<'_, S>) {
        let meta = event.metadata();
        let level = match *meta.level() {
            Level::ERROR => "ERROR",
            Level::WARN => "WARN",
            _ => return,
        };
        // tower_http báo lại mỗi phản hồi 5xx, đã có dòng lỗi gốc hoặc dòng "Trả về mã".
        if meta.target().starts_with("tower_http") || WRITING.try_with(|_| ()).is_ok() {
            return;
        }
        let mut fields = Fields::default();
        event.record(&mut fields);
        let place = format!("{} ({}:{})", meta.target(), meta.file().unwrap_or("?"), meta.line().unwrap_or_default());
        let (message, stack) = describe(&fields, &place);
        let entry = Entry { ts: Utc::now(), level, message, stack: Some(stack), request: None };
        let mut entry = Some(entry);
        let _ = REQUEST.try_with(|r| lock(&r.entries).extend(entry.take()));
        if let Some(e) = entry {
            send(e);
        }
    }
}

/// Panic cũng thành một dòng ERROR (vẫn in ra stderr như mặc định).
pub fn install_panic_hook() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        default(info);
        tracing::error!(error = %info, "panic");
    }));
}

/// Middleware gắn sự kiện với request và ghi số liệu nhanh. Đặt ngay trong lớp cấp `x-request-id`.
pub async fn track(State(state): State<AppState>, req: Request, next: Next) -> Response {
    let ip = resolve_client_ip(&state, &req);
    let health = req.uri().path().ends_with("/health");
    let log = Arc::new(RequestLog {
        id: req.headers().get("x-request-id").and_then(|v| v.to_str().ok()).map(|s| s.chars().take(64).collect()),
        method: req.method().as_str().chars().take(8).collect(),
        path: req.uri().path().chars().take(512).collect(),
        start: Instant::now(),
        status: Mutex::new(None),
        entries: Mutex::new(Vec::new()),
    });
    let res = REQUEST.scope(log.clone(), next.run(req)).await;
    let status = res.status().as_u16();
    *lock(&log.status) = Some(status);
    if !health {
        let hit = Hit { at: Instant::now(), ms: log.start.elapsed().as_millis() as u32, status, ip };
        let mut hits = lock(&HITS);
        while hits.len() >= MAX_HITS || hits.front().is_some_and(|h| h.at.elapsed() > WINDOW) {
            hits.pop_front();
        }
        hits.push_back(hit);
    }
    res
}

// ---------------------------------------------------------------- số liệu nhanh

#[derive(Debug, Clone, Copy)]
struct Hit {
    at: Instant,
    ms: u32,
    status: u16,
    ip: IpAddr,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Stats {
    /// Số phút số liệu bao trùm (ngắn hơn cửa sổ khi API vừa khởi động hoặc quá nhiều request).
    pub minutes: f64,
    pub requests: usize,
    pub per_minute: f64,
    pub p95_ms: Option<u32>,
    pub server_errors: usize,
    pub rate_limited: usize,
    /// IP bị 429 nhiều nhất: (IP, số lần).
    pub rate_limited_ips: Vec<(String, usize)>,
}

fn summarize(hits: &[Hit], now: Instant) -> Stats {
    let hits: Vec<&Hit> = hits.iter().filter(|h| now.duration_since(h.at) <= WINDOW).collect();
    let minutes = hits.first().map_or(0.0, |h| now.duration_since(h.at).as_secs_f64() / 60.0);
    let mut ms: Vec<u32> = hits.iter().map(|h| h.ms).collect();
    ms.sort_unstable();
    let mut ips: HashMap<IpAddr, usize> = HashMap::new();
    for h in hits.iter().filter(|h| h.status == 429) {
        *ips.entry(h.ip).or_default() += 1;
    }
    let rate_limited = ips.values().sum();
    let mut ips: Vec<(String, usize)> = ips.into_iter().map(|(ip, n)| (ip.to_string(), n)).collect();
    ips.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    ips.truncate(5);
    let round = |v: f64| (v * 10.0).round() / 10.0;
    Stats {
        minutes: round(minutes),
        requests: hits.len(),
        // Dưới một phút thì coi như một phút, không nhân số lên.
        per_minute: round(hits.len() as f64 / minutes.max(1.0)),
        p95_ms: (!ms.is_empty()).then(|| ms[(ms.len() * 95).div_ceil(100) - 1]),
        server_errors: hits.iter().filter(|h| h.status >= 500).count(),
        rate_limited,
        rate_limited_ips: ips,
    }
}

/// Số liệu các request trong `WINDOW` gần nhất của tiến trình API này.
pub fn stats() -> Stats {
    let hits: Vec<Hit> = lock(&HITS).iter().copied().collect();
    summarize(&hits, Instant::now())
}

// ---------------------------------------------------------------- ghi CSDL

/// Hạn mức dòng ghi mỗi phút; trả về (các dòng được ghi, số dòng bỏ).
fn take_quota(batch: Vec<Entry>, used: &mut u32) -> (Vec<Entry>, u32) {
    let room = MAX_PER_MINUTE.saturating_sub(*used) as usize;
    let skipped = batch.len().saturating_sub(room) as u32;
    let kept: Vec<Entry> = batch.into_iter().take(room).collect();
    *used += kept.len() as u32;
    (kept, skipped)
}

async fn insert(db: &MySqlPool, rows: &[Entry]) -> sqlx::Result<()> {
    let mut qb = QueryBuilder::<MySql>::new(
        "INSERT INTO tech_logs (ts, level, service, request_id, method, path, status_code, duration_ms, message, stack) ",
    );
    qb.push_values(rows, |mut b, e| {
        let r = e.request.as_ref();
        b.push_bind(e.ts)
            .push_bind(e.level)
            .push_bind("api")
            .push_bind(r.and_then(|r| r.id.as_deref()))
            .push_bind(r.map(|r| r.method.as_str()))
            .push_bind(r.map(|r| r.path.as_str()))
            .push_bind(r.and_then(|r| r.status))
            .push_bind(r.map(|r| r.duration_ms))
            .push_bind(&e.message)
            .push_bind(&e.stack);
    });
    qb.build().execute(db).await.map(|_| ())
}

async fn purge(db: &MySqlPool) -> sqlx::Result<()> {
    loop {
        let n = sqlx::query("DELETE FROM tech_logs WHERE ts < ? ORDER BY ts LIMIT 5000")
            .bind(Utc::now() - chrono::Duration::days(KEEP_DAYS))
            .execute(db)
            .await?
            .rows_affected();
        if n < 5000 {
            return Ok(());
        }
    }
}

/// Tác vụ nền: ghi hàng đợi vào CSDL và xoá dòng quá hạn mỗi giờ. Sự kiện trước khi gọi (lúc khởi động) vẫn nằm trong hàng đợi.
pub fn spawn_writer(db: MySqlPool) {
    let Some(mut rx) = lock(&QUEUE_CH.1).take() else { return };
    tokio::spawn(WRITING.scope((), async move {
        let (mut minute, mut used) = (Instant::now(), 0);
        let mut purged: Option<Instant> = None;
        loop {
            if purged.is_none_or(|t| t.elapsed() > Duration::from_secs(3600)) {
                purged = Some(Instant::now());
                if let Err(e) = purge(&db).await {
                    tracing::warn!(error = %e, "nhật ký kỹ thuật: không xoá được dòng quá hạn");
                }
            }
            let mut batch = Vec::new();
            // Chờ tối đa 1 phút để vẫn báo số dòng bỏ bớt và dọn dòng quá hạn khi không có sự kiện mới.
            let _ = tokio::time::timeout(Duration::from_secs(60), rx.recv_many(&mut batch, 100)).await;
            if minute.elapsed() >= Duration::from_secs(60) {
                (minute, used) = (Instant::now(), 0);
                let dropped = std::mem::take(&mut *lock(&DROPPED));
                if dropped > 0 {
                    batch.insert(
                        0,
                        Entry {
                            ts: Utc::now(),
                            level: "WARN",
                            message: format!(
                                "Quá nhiều log: đã bỏ bớt {dropped} dòng, xem log của container để có bản đầy đủ"
                            ),
                            stack: None,
                            request: None,
                        },
                    );
                }
            }
            let (rows, skipped) = take_quota(batch, &mut used);
            *lock(&DROPPED) += skipped;
            if !rows.is_empty() {
                if let Err(e) = insert(&db, &rows).await {
                    *lock(&DROPPED) += rows.len() as u32;
                    tracing::warn!(error = %e, rows = rows.len(), "nhật ký kỹ thuật: không ghi được vào CSDL");
                }
            }
        }
    }));
}

#[cfg(test)]
mod tests {
    use super::*;
    use tracing_subscriber::layer::SubscriberExt;

    fn request_log() -> Arc<RequestLog> {
        Arc::new(RequestLog {
            id: Some("r1".into()),
            method: "GET".into(),
            path: "/api/v1/x".into(),
            start: Instant::now(),
            status: Mutex::new(None),
            entries: Mutex::new(Vec::new()),
        })
    }

    #[tokio::test]
    async fn events_attach_to_request() {
        let _guard = tracing::subscriber::set_default(tracing_subscriber::registry().with(TechLogLayer));
        let mut rx = lock(&QUEUE_CH.1).take().expect("hàng đợi chưa ai lấy");

        let log = request_log();
        REQUEST
            .scope(log.clone(), async {
                tracing::info!("bỏ qua");
                tracing::error!(error = ?anyhow::anyhow!("gốc").context("ngoài"), user_id = 7, "lỗi nội bộ");
            })
            .await;
        assert!(rx.try_recv().is_err(), "chờ có mã trả về mới gửi");
        *lock(&log.status) = Some(500);
        drop(log);
        let e = rx.try_recv().unwrap();
        assert_eq!((e.level, e.message.as_str()), ("ERROR", "lỗi nội bộ: ngoài"));
        let stack = e.stack.unwrap();
        assert!(stack.contains("gốc") && stack.contains("user_id=7") && stack.contains("tech_log.rs"), "{stack}");
        let r = e.request.unwrap();
        assert_eq!((r.id.as_deref(), r.path.as_str(), r.status), (Some("r1"), "/api/v1/x", Some(500)));
        assert!(rx.try_recv().is_err());

        // 5xx không có log lỗi nào vẫn có một dòng; 4xx thì không
        for (status, want) in [(503, Some("Trả về mã 503")), (404, None)] {
            let log = request_log();
            *lock(&log.status) = Some(status);
            drop(log);
            assert_eq!(rx.try_recv().ok().map(|e| e.message).as_deref(), want);
        }

        // Ngoài request thì gửi ngay; sự kiện của chính tác vụ ghi log thì bỏ
        tracing::warn!(error = %"đứt kết nối", "Redis");
        let e = rx.try_recv().unwrap();
        assert_eq!((e.level, e.message.as_str(), e.request.is_none()), ("WARN", "Redis: đứt kết nối", true));
        WRITING.scope((), async { tracing::error!("lặp") }).await;
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn quota_limits_rows_per_minute() {
        let e = Entry { ts: Utc::now(), level: "WARN", message: "x".into(), stack: None, request: None };
        let mut used = MAX_PER_MINUTE - 2;
        let (kept, skipped) = take_quota(vec![e.clone(); 5], &mut used);
        assert_eq!((kept.len(), skipped, used), (2, 3, MAX_PER_MINUTE));
        let (kept, skipped) = take_quota(vec![e], &mut used);
        assert_eq!((kept.len(), skipped), (0, 1));
    }

    #[test]
    fn stats_over_window() {
        let t0 = Instant::now();
        let now = t0 + WINDOW + Duration::from_secs(60);
        let ip = |n: u8| IpAddr::from([10, 0, 0, n]);
        let mut hits = vec![Hit { at: t0, ms: 99_999, status: 500, ip: ip(1) }]; // ngoài cửa sổ
        hits.extend((1..=100).map(|i| Hit { at: now - Duration::from_secs(600), ms: i, status: 200, ip: ip(1) }));
        hits.extend([(429, 2), (429, 2), (429, 3), (502, 1)].map(|(status, n)| Hit {
            at: now,
            ms: 1,
            status,
            ip: ip(n),
        }));
        let s = summarize(&hits, now);
        assert_eq!((s.minutes, s.requests, s.per_minute), (10.0, 104, 10.4));
        assert_eq!((s.p95_ms, s.server_errors, s.rate_limited), (Some(95), 1, 3));
        assert_eq!(s.rate_limited_ips, vec![("10.0.0.2".to_string(), 2), ("10.0.0.3".to_string(), 1)]);
        assert_eq!(summarize(&[], now).p95_ms, None);
    }

    #[test]
    fn cut_keeps_char_boundary() {
        assert_eq!(cut("lỗi".into(), 2), "l…");
        assert_eq!(cut("lỗi".into(), 10), "lỗi");
    }
}
