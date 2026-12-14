use serde_json::Value;
use sqlx::MySqlExecutor;

/// Ngữ cảnh người thao tác, gắn vào nhật ký hoạt động.
#[derive(Clone, Debug, Default)]
pub struct Actor {
    pub user_id: Option<u64>,
    pub ip: Option<String>,
    pub user_agent: Option<String>,
    pub request_id: Option<String>,
}

pub struct ActivityEntry<'a> {
    pub action: &'a str,
    pub module: &'a str,
    pub entity_type: Option<&'a str>,
    pub entity_id: Option<u64>,
    pub entity_code: Option<&'a str>,
    pub before: Option<Value>,
    pub after: Option<Value>,
}

/// Độ dài tối đa của cột `activity_logs.entity_code` (VARCHAR(64), tính theo ký tự).
const ENTITY_CODE_MAX: usize = 64;

/// Cắt chuỗi còn tối đa `max` ký tự (không cắt giữa ký tự nhiều byte).
fn clip(s: &str, max: usize) -> &str {
    s.char_indices().nth(max).map_or(s, |(i, _)| &s[..i])
}

/// Ghi nhật ký hoạt động. Gọi trong cùng giao dịch với thao tác nghiệp vụ để không mất vết.
/// `entity_code` dài quá cột (vd tên file tải lên) thì bị cắt, không để thao tác nghiệp vụ lỗi theo.
pub async fn log<'e, E: MySqlExecutor<'e>>(exec: E, actor: &Actor, e: ActivityEntry<'_>) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO activity_logs (user_id, action, module, entity_type, entity_id, entity_code,
                                    before_data, after_data, ip, user_agent, request_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(actor.user_id)
    .bind(e.action)
    .bind(e.module)
    .bind(e.entity_type)
    .bind(e.entity_id)
    .bind(e.entity_code.map(|c| clip(c, ENTITY_CODE_MAX)))
    .bind(e.before)
    .bind(e.after)
    .bind(&actor.ip)
    .bind(actor.user_agent.as_deref().map(|s| s.chars().take(512).collect::<String>()))
    .bind(&actor.request_id)
    .execute(exec)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clip_keeps_short_and_cuts_by_char() {
        assert_eq!(clip("abc", 64), "abc");
        assert_eq!(clip("abcdef", 3), "abc");
        // Tên file tiếng Việt dài: cắt đúng 64 ký tự, không vỡ ký tự nhiều byte.
        let name = "ảnh sản phẩm ".repeat(10);
        let cut = clip(&name, ENTITY_CODE_MAX);
        assert_eq!(cut.chars().count(), ENTITY_CODE_MAX);
        assert!(name.starts_with(cut));
    }
}
