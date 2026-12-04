//! SQL lives here and only here. Functions take a `&mut PgConnection` so they
//! compose inside a service-owned transaction (`&mut *tx`).

pub mod avatars;
pub mod chat;
pub mod games;
pub mod profiles;
pub mod rooms;
