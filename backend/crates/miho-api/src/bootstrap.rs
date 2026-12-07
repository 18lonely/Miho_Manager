use miho_core::security::hash_password;
use sqlx::MySqlPool;

/// Tạo tài khoản `admin` lần đầu (mật khẩu từ ADMIN_INITIAL_PASSWORD, bắt buộc đổi khi đăng nhập).
/// Nếu đã có user `admin` thì không làm gì — không bao giờ ghi đè mật khẩu.
pub async fn ensure_admin(pool: &MySqlPool, initial_password: Option<&str>) -> anyhow::Result<()> {
    let exists: Option<(u64,)> = sqlx::query_as("SELECT id FROM users WHERE username = 'admin'")
        .fetch_optional(pool)
        .await?;
    if exists.is_some() {
        return Ok(());
    }
    let Some(password) = initial_password else {
        tracing::warn!("chưa có tài khoản admin và ADMIN_INITIAL_PASSWORD trống — bỏ qua tạo admin");
        return Ok(());
    };
    let hash = hash_password(password).map_err(|e| anyhow::anyhow!("{e}"))?;
    let mut tx = pool.begin().await?;
    let id = sqlx::query(
        "INSERT INTO users (username, full_name, password_hash, status, must_change_password)
         VALUES ('admin', 'Quản trị hệ thống', ?, 'ACTIVE', 1)",
    )
    .bind(hash)
    .execute(&mut *tx)
    .await?
    .last_insert_id();
    sqlx::query("INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE code = 'ADMIN'")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    tracing::info!("đã tạo tài khoản admin ban đầu (bắt buộc đổi mật khẩu lần đầu)");
    Ok(())
}
