use axum::{Json, extract::State};
use serde_json::{Value, json};

use crate::app::AppState;

pub async fn show(State(s): State<AppState>) -> Json<Value> {
    let db = sqlx::query("SELECT 1").execute(&s.pool).await.is_ok();
    Json(
        json!({ "status": if db { "ok" } else { "degraded" }, "db": db, "version": env!("CARGO_PKG_VERSION"), "protocol": 1 }),
    )
}
