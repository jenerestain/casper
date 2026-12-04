//! Application bootstrap (the AdonisJS `start/` + provider equivalent): builds the
//! service container ([`AppState`]), runs migrations, starts background tasks.

use std::sync::Arc;

use axum::Router;
use sqlx::{PgPool, postgres::PgPoolOptions};

use crate::{
    config::Config,
    events::EventBus,
    exceptions::AppError,
    routes,
    services::{
        auth_service::AuthService,
        chat_service::ChatService,
        engine::{self, GameEngine},
        game_service::GameService,
        profile_service::ProfileService,
        room_service::RoomService,
    },
    ws::{dispatcher, hub::Hub, presence},
};

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<Config>,
    pub pool: PgPool,
    pub bus: EventBus,
    pub hub: Arc<Hub>,
    pub auth: Arc<AuthService>,
    pub profiles: Arc<ProfileService>,
    pub rooms: Arc<RoomService>,
    pub games: Arc<GameService>,
    pub chat: Arc<ChatService>,
}

impl AppState {
    pub fn new(config: Config, pool: PgPool, engine: Arc<dyn GameEngine>) -> Self {
        let bus = EventBus::new();
        Self {
            auth: Arc::new(AuthService::new(config.kratos_public_url.clone())),
            profiles: Arc::new(ProfileService::new(pool.clone())),
            rooms: Arc::new(RoomService::new(pool.clone(), bus.clone())),
            games: Arc::new(GameService::new(pool.clone(), engine, bus.clone())),
            chat: Arc::new(ChatService::new(pool.clone(), bus.clone())),
            hub: Arc::new(Hub::default()),
            config: Arc::new(config),
            pool,
            bus,
        }
    }
}

pub async fn connect_and_migrate(database_url: &str) -> Result<PgPool, AppError> {
    let pool = PgPoolOptions::new()
        .max_connections(20)
        .acquire_timeout(std::time::Duration::from_secs(10))
        .connect(database_url)
        .await?;
    sqlx::migrate!("./migrations").run(&pool).await?;
    Ok(pool)
}

/// Start the WS dispatcher and re-arm presence timers for every room that survived a restart.
pub async fn start_background(state: &AppState) -> Result<(), AppError> {
    dispatcher::spawn(state.clone());
    for (room, user) in state.rooms.all_active_memberships().await? {
        presence::on_disconnect(state, room, user);
    }
    Ok(())
}

pub fn router(state: AppState) -> Router {
    routes::build(state)
}

pub async fn run(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let pool = connect_and_migrate(&config.database_url).await?;
    let addr = config.bind_addr;
    let state = AppState::new(config, pool, engine::default_engine());
    start_background(&state).await?;
    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!(%addr, "casper-api listening");
    axum::serve(listener, router(state))
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
