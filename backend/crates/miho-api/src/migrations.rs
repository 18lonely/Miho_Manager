//! Chạy migration CSDL, không phụ thuộc kiểu xuống dòng của file `.sql` lúc build.
//!
//! sqlx lưu checksum theo từng byte của file, mà Git trên Windows đổi LF thành CRLF khi lấy mã nguồn: build từ một thư mục
//! khác (clone mới, worktree) là checksum lệch với CSDL đang chạy và API không khởi động được dù nội dung không đổi.
//! Ở đây mọi file được đưa về LF; migration đã áp dụng bằng bản CRLF thì dùng checksum CRLF để đối chiếu. Sửa nội dung thật
//! vẫn bị chặn. Không ghi lại checksum trong CSDL nên quay về image cũ vẫn chạy.

use std::borrow::Cow;
use std::collections::HashMap;

use sqlx::migrate::{Migrate, MigrateError, Migration, Migrator};
use sqlx::MySqlPool;

pub async fn run(db: &MySqlPool) -> Result<(), MigrateError> {
    let source = sqlx::migrate!("../../migrations");
    let applied = {
        let mut conn = db.acquire().await?;
        conn.ensure_migrations_table().await?;
        conn.list_applied_migrations().await?
    };
    let applied: HashMap<i64, Cow<'static, [u8]>> = applied.into_iter().map(|m| (m.version, m.checksum)).collect();
    let migrations: Vec<Migration> = source.iter().map(|m| align(m, applied.get(&m.version))).collect();
    Migrator { migrations: Cow::Owned(migrations), ..source }.run(db).await
}

/// Migration với nội dung LF; checksum là của bản CRLF nếu CSDL đã áp dụng đúng nội dung này ở dạng CRLF.
fn align(m: &Migration, applied: Option<&Cow<'static, [u8]>>) -> Migration {
    let with_sql =
        |sql: String| Migration::new(m.version, m.description.clone(), m.migration_type, Cow::Owned(sql), m.no_tx);
    let text = m.sql.replace("\r\n", "\n");
    let crlf = with_sql(text.replace('\n', "\r\n"));
    let mut out = with_sql(text);
    if applied == Some(&crlf.checksum) {
        out.checksum = crlf.checksum;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::migrate::MigrationType;

    fn migration(sql: &str) -> Migration {
        Migration::new(1, "thử".into(), MigrationType::Simple, Cow::Owned(sql.to_string()), false)
    }

    const LF: &str = "CREATE TABLE a (\n  id INT\n);\n";
    const CRLF: &str = "CREATE TABLE a (\r\n  id INT\r\n);\r\n";

    #[test]
    fn same_content_matches_whatever_line_endings() {
        for built in [LF, CRLF] {
            for stored in [LF, CRLF] {
                let stored = migration(stored).checksum;
                assert_eq!(align(&migration(built), Some(&stored)).checksum, stored);
            }
            // Migration mới: luôn áp dụng và ghi checksum theo bản LF.
            let new = align(&migration(built), None);
            assert_eq!((new.sql.as_ref(), new.checksum), (LF, migration(LF).checksum));
        }
    }

    #[test]
    fn edited_content_is_still_rejected() {
        let edited = LF.replace("INT", "BIGINT");
        for stored in [LF, CRLF] {
            let stored = migration(stored).checksum;
            assert_ne!(align(&migration(&edited), Some(&stored)).checksum, stored);
        }
    }
}
