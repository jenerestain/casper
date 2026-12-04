//! `casper-rules`: a pure, deterministic implementation of the complete
//! gem-engine-building ruleset used by Casper (no I/O, no async).
//!
//! Public API:
//! - [`new_game`]`(player_count, seed) -> Result<GameState, RuleError>`
//! - [`apply`]`(&mut GameState, PlayerId, Action) -> Result<Vec<Event>, RuleError>`
//!   (atomic: the state is untouched on error)
//! - [`skip_turn`] (absent / idle player) and [`forfeit`] (player left the game)
//! - [`validate`] / [`legal_actions`]
//! - [`public_view`]`(&GameState, Option<PlayerId>) -> PublicGameState`

mod data;
mod engine;
mod model;
mod view;

pub use data::{all_cards, all_nobles};
pub use engine::{apply, forfeit, legal_actions, new_game, skip_turn, validate};
pub use model::*;
pub use view::{public_view, PublicConfig, PublicGameState, PublicPlayer, ReservedView};
