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
        avatar_service::{self, AvatarService},
        chat_service::ChatService,
        engine::{self, GameEngine},
        game_service::GameService,
        profile_service::ProfileService,
        room_service::RoomService,
    },
    ws::{dispatcher, hub::Hub, presence, ticket::TicketStore},
};

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<Config>,
    pub pool: PgPool,
    pub bus: EventBus,
    pub hub: Arc<Hub>,
    /// Single-use WebSocket tickets (in memory: one API instance, see docs/architecture.md).
    pub tickets: Arc<TicketStore>,
    pub auth: Arc<AuthService>,
    pub profiles: Arc<ProfileService>,
    pub avatars: Arc<AvatarService>,
    /// Capability token for avatar `<img>` URLs (see `avatar_service::token`).
    pub avatar_token: Arc<str>,
    pub rooms: Arc<RoomService>,
    pub games: Arc<GameService>,
    pub chat: Arc<ChatService>,
}

impl AppState {
    pub fn new(config: Config, pool: PgPool, engine: Arc<dyn GameEngine>) -> Self {
        let bus = EventBus::new();
        Self {
            auth: Arc::new(AuthService::new(config.kratos_public_url.clone())),
            profiles: Arc::new(ProfileService::new(pool.clone(), bus.clone())),
            avatars: Arc::new(AvatarService::new(pool.clone(), bus.clone())),
            avatar_token: avatar_service::token(&config.api_key).into(),
            rooms: Arc::new(RoomService::new(pool.clone(), bus.clone())),
            games: Arc::new(GameService::new(pool.clone(), engine, bus.clone())),
            chat: Arc::new(ChatService::new(pool.clone(), bus.clone())),
            hub: Arc::new(Hub::default()),
            tickets: Arc::new(TicketStore::default()),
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
    // Turn timers live in memory: re-arm them for games that survived a restart.
    for (room, version) in state.games.running().await? {
        dispatcher::arm_turn_timer(state, room, version, "playing");
    }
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
    let cfg_summary = config.clone();
    let state = AppState::new(config, pool, engine::default_engine());
    start_background(&state).await?;
    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!(%addr, "casper-api listening");
    tracing::info!(
        reconnect_grace_secs = cfg_summary.reconnect_grace.as_secs(),
        abandon_after_secs = cfg_summary.abandon_after.as_secs(),
        turn_timeout_secs = cfg_summary.turn_timeout.map_or(0, |d| d.as_secs()),
        "disconnect policy"
    );
    tracing::info!(
        allowed_origins = ?cfg_summary.allowed_origins,
        "websocket Origin allow-list (an empty list disables the check); the browser origin must match exactly, e.g. http://host:port"
    );
    axum::serve(listener, router(state))
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
