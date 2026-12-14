//! Thông báo trong app (§7 tiện ích dùng chung).
//!
//! - Ghi `notifications` trong cùng giao dịch với chứng từ phát sinh sự kiện, trả về danh sách người nhận.
//! - Sau khi commit, handler gọi `publish` đẩy mã người nhận qua Redis pub/sub; mỗi replica API nghe kênh này
//!   (`spawn_listener`) và báo cho các kết nối SSE đang mở của người đó tải lại thông báo.
//! - Cảnh báo định kỳ (nợ quá hạn, tồn dưới tối thiểu, cận date / hết hạn) gửi một lần mỗi ngày sau 8 giờ (giờ VN).

use std::time::Duration;

use chrono::{Timelike, Utc};
use miho_core::sequence::vn_offset;
use miho_core::stock::vn_date;
use redis::AsyncCommands;
use rust_decimal::Decimal;
use sqlx::{MySql, MySqlConnection, QueryBuilder};
use tokio::sync::broadcast;

use crate::routes::inventory::WH_GOOD;
use crate::state::AppState;

const CHANNEL: &str = "miho:notify";

/// Nội dung một thông báo; `link` là đường dẫn màn hình (vd `/sales/orders?open=12`).
pub struct Note {
    pub kind: &'static str,
    pub title: String,
    pub body: Option<String>,
    pub link: Option<String>,
}

/// Phạm vi người nhận theo phân quyền dữ liệu.
#[derive(Clone, Copy)]
pub enum Scope {
    /// Người được làm việc với kho này (như `warehouse_allowed`: phạm vi WAREHOUSE phải được gán kho).
    Warehouse(u64),
    /// Số liệu toàn công ty: chỉ người có phạm vi ALL.
    Company,
}

/// Người dùng đang hoạt động có quyền `perm` trong phạm vi `scope`, trừ `except` (người thao tác).
/// `admin` = có gửi cho vai trò ADMIN (tự có mọi quyền) hay không, để tránh làm phiền với thông báo tác nghiệp.
pub async fn recipients(
    conn: &mut MySqlConnection,
    perm: &str,
    scope: Scope,
    admin: bool,
    except: Option<u64>,
) -> sqlx::Result<Vec<u64>> {
    let mut qb = QueryBuilder::<MySql>::new(
        "SELECT u.id FROM users u WHERE u.status = 'ACTIVE' AND (EXISTS (
             SELECT 1 FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id
               JOIN permissions p ON p.id = rp.permission_id
              WHERE ur.user_id = u.id AND p.code = ",
    );
    qb.push_bind(perm.to_string()).push(")");
    let is_admin = "EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.code = 'ADMIN')";
    if admin {
        qb.push(" OR ").push(is_admin);
    }
    qb.push(") AND (").push(is_admin).push(" OR ");
    let has_scope = |s: &str| {
        format!("EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.data_scope = '{s}')")
    };
    match scope {
        Scope::Company => {
            qb.push(has_scope("ALL"));
        }
        // Phạm vi rộng nhất là WAREHOUSE (có vai trò WAREHOUSE, không có ALL) thì phải được gán kho.
        Scope::Warehouse(wh) => {
            qb.push(has_scope("ALL"))
                .push(" OR NOT ")
                .push(has_scope("WAREHOUSE"))
                .push(" OR EXISTS (SELECT 1 FROM user_warehouses uw WHERE uw.user_id = u.id AND uw.warehouse_id = ")
                .push_bind(wh)
                .push(")");
        }
    }
    qb.push(")");
    if let Some(id) = except {
        qb.push(" AND u.id <> ").push_bind(id);
    }
    let rows: Vec<(u64,)> = qb.build_query_as().fetch_all(&mut *conn).await?;
    Ok(rows.into_iter().map(|(id,)| id).collect())
}

/// Ghi một thông báo cho từng người nhận; trả lại danh sách người nhận để `publish` sau khi commit.
pub async fn send(conn: &mut MySqlConnection, users: Vec<u64>, note: &Note) -> sqlx::Result<Vec<u64>> {
    if users.is_empty() {
        return Ok(users);
    }
    let mut qb = QueryBuilder::<MySql>::new("INSERT INTO notifications (user_id, type, title, body, link) ");
    qb.push_values(&users, |mut b, id| {
        b.push_bind(*id).push_bind(note.kind).push_bind(&note.title).push_bind(&note.body).push_bind(&note.link);
    });
    qb.build().execute(&mut *conn).await?;
    Ok(users)
}

/// Gửi cho mọi người có quyền `perm` trong phạm vi (xem `recipients`).
pub async fn to_permission(
    conn: &mut MySqlConnection,
    perm: &str,
    scope: Scope,
    admin: bool,
    except: Option<u64>,
    note: &Note,
) -> sqlx::Result<Vec<u64>> {
    let users = recipients(conn, perm, scope, admin, except).await?;
    send(conn, users, note).await
}

/// Báo các kết nối SSE của người nhận (gọi sau khi commit). Lỗi Redis chỉ ghi log: thông báo đã lưu, người dùng vẫn thấy khi tải lại.
pub async fn publish(state: &AppState, users: &[u64]) {
    if users.is_empty() {
        return;
    }
    let Ok(payload) = serde_json::to_string(users) else { return };
    let mut conn = state.redis.clone();
    if let Err(e) = conn.publish::<_, _, ()>(CHANNEL, payload).await {
        tracing::warn!(error = %e, "không đẩy được thông báo qua Redis");
    }
}

/// Nghe kênh Redis và chuyển mã người nhận vào kênh nội bộ cho các luồng SSE; mất kết nối thì thử lại sau 5 giây.
pub fn spawn_listener(redis_url: String, tx: broadcast::Sender<u64>) {
    use futures_util::StreamExt;
    tokio::spawn(async move {
        loop {
            let res: redis::RedisResult<()> = async {
                let mut pubsub = redis::Client::open(redis_url.as_str())?.get_async_pubsub().await?;
                pubsub.subscribe(CHANNEL).await?;
                let mut stream = pubsub.on_message();
                while let Some(msg) = stream.next().await {
                    let payload: String = msg.get_payload()?;
                    for id in serde_json::from_str::<Vec<u64>>(&payload).unwrap_or_default() {
                        let _ = tx.send(id);
                    }
                }
                Ok(())
            }
            .await;
            if let Err(e) = res {
                tracing::warn!(error = %e, "mất kết nối kênh thông báo Redis, thử lại sau 5 giây");
            }
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
    });
}

// ---------------------------------------------------------------- cảnh báo hằng ngày

/// Mỗi 5 phút kiểm tra: từ 8 giờ sáng (giờ VN) gửi cảnh báo của ngày một lần; khoá Redis để nhiều replica không gửi trùng.
pub fn spawn_daily_alerts(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(300));
        loop {
            tick.tick().await;
            let now = Utc::now();
            if now.with_timezone(&vn_offset()).hour() < 8 {
                continue;
            }
            let key = format!("notify:daily:{}", vn_date(now));
            let mut conn = state.redis.clone();
            let acquired: redis::RedisResult<Option<String>> =
                redis::cmd("SET").arg(&key).arg("1").arg("NX").arg("EX").arg(2 * 86_400).query_async(&mut conn).await;
            if !matches!(acquired, Ok(Some(_))) {
                continue;
            }
            if let Err(e) = daily_alerts(&state).await {
                tracing::warn!(error = %e, "gửi cảnh báo hằng ngày lỗi, sẽ thử lại");
                let _: redis::RedisResult<()> = conn.del(&key).await;
            }
        }
    });
}

fn money(v: Decimal) -> String {
    let s = v.round_dp(0).abs().to_string();
    let digits: Vec<char> = s.chars().collect();
    let mut out = String::new();
    for (i, c) in digits.iter().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push('.');
        }
        out.push(*c);
    }
    out
}

async fn daily_alerts(state: &AppState) -> anyhow::Result<()> {
    let today = vn_date(Utc::now());
    let mut tx = state.db.begin().await?;
    let mut sent = Vec::new();

    // Công nợ quá hạn (số liệu toàn công ty → người có phạm vi ALL).
    for (side, perm, label, link) in [
        ("AR", "debt.receivable.view", "phải thu", "/debts/receivable"),
        ("AP", "debt.payable.view", "phải trả", "/debts/payable"),
    ] {
        let due_col = if side == "AR" { "debit" } else { "credit" };
        let (amount, partners): (Decimal, i64) = sqlx::query_as(&format!(
            "SELECT COALESCE(SUM(open_amount), 0), COUNT(DISTINCT partner_id) FROM debt_entries
              WHERE side = ? AND {due_col} > 0 AND open_amount > 0 AND COALESCE(due_date, doc_date) < ?"
        ))
        .bind(side)
        .bind(today)
        .fetch_one(&mut *tx)
        .await?;
        if partners > 0 {
            let note = Note {
                kind: "DEBT_OVERDUE",
                title: format!("Công nợ {label} quá hạn: {} đ", money(amount)),
                body: Some(format!(
                    "{partners} đối tác có công nợ {label} quá hạn tính đến {}",
                    today.format("%d/%m/%Y")
                )),
                link: Some(link.into()),
            };
            sent.extend(to_permission(&mut tx, perm, Scope::Company, true, None, &note).await?);
        }
    }

    // Tồn kho theo từng kho: SKU dưới tồn tối thiểu, dòng tồn cận date / hết hạn.
    let low: Vec<(u64, i64)> = sqlx::query_as(&format!(
        "SELECT b.warehouse_id, COUNT(DISTINCT b.variant_id) FROM stock_balances b
           JOIN variant_min_stocks ms ON ms.variant_id = b.variant_id AND ms.warehouse_id = b.warehouse_id
          WHERE b.stock_status = 'GOOD' AND ms.min_qty IS NOT NULL AND COALESCE({WH_GOOD}, 0) < ms.min_qty
          GROUP BY b.warehouse_id"
    ))
    .fetch_all(&mut *tx)
    .await?;
    let lots: Vec<(u64, Decimal, Decimal)> = sqlx::query_as(
        "SELECT b.warehouse_id,
                COALESCE(SUM(lo.exp_date >= ? AND lo.exp_date <= DATE_ADD(?, INTERVAL COALESCE(p.expiry_warning_days, 0) DAY)), 0),
                COALESCE(SUM(lo.exp_date < ?), 0)
           FROM stock_balances b JOIN lots lo ON lo.id = b.lot_id
           JOIN product_variants v ON v.id = b.variant_id JOIN products p ON p.id = v.product_id
          WHERE b.qty_on_hand > 0 GROUP BY b.warehouse_id",
    )
    .bind(today)
    .bind(today)
    .bind(today)
    .fetch_all(&mut *tx)
    .await?;
    let warehouses: Vec<(u64, String)> =
        sqlx::query_as("SELECT id, name FROM warehouses ORDER BY id").fetch_all(&mut *tx).await?;
    for (wh, name) in warehouses {
        let low = low.iter().find(|r| r.0 == wh).map_or(0, |r| r.1);
        let (expiring, expired) =
            lots.iter().find(|r| r.0 == wh).map_or((Decimal::ZERO, Decimal::ZERO), |r| (r.1, r.2));
        let mut parts = Vec::new();
        if low > 0 {
            parts.push(format!("{low} SKU dưới tồn tối thiểu"));
        }
        if expiring > Decimal::ZERO {
            parts.push(format!("{expiring} dòng tồn cận date"));
        }
        if expired > Decimal::ZERO {
            parts.push(format!("{expired} dòng tồn đã hết hạn"));
        }
        if parts.is_empty() {
            continue;
        }
        let note = Note {
            kind: "STOCK_ALERT",
            title: format!("Cảnh báo tồn kho {name}"),
            body: Some(parts.join(", ")),
            link: Some("/inventory/stock".into()),
        };
        sent.extend(to_permission(&mut tx, "inventory.stock.view", Scope::Warehouse(wh), true, None, &note).await?);
    }
    tx.commit().await?;
    sent.sort_unstable();
    sent.dedup();
    publish(state, &sent).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn money_groups_thousands() {
        assert_eq!(money(Decimal::from(0)), "0");
        assert_eq!(money(Decimal::from(999)), "999");
        assert_eq!(money(Decimal::from(1_250_000)), "1.250.000");
        assert_eq!(money(Decimal::new(12_345_678, 1)), "1.234.568");
    }
}
