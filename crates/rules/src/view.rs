//! Per-viewer projection of the game state that hides secret information
//! (deck order, other players' face-down reserved cards).

use crate::model::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReservedView {
    pub tier: u8,
    /// `None` when hidden from this viewer.
    pub card: Option<Card>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PublicPlayer {
    pub id: PlayerId,
    pub tokens: Tokens,
    pub purchased: Vec<Card>,
    pub reserved: Vec<ReservedView>,
    pub nobles: Vec<Noble>,
    pub prestige: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PublicGameState {
    pub config: GameConfig,
    pub viewer: Option<PlayerId>,
    pub players: Vec<PublicPlayer>,
    pub bank: Tokens,
    /// Cards left in each deck (order is never revealed).
    pub deck_counts: [usize; 3],
    pub board: [Vec<Card>; 3],
    pub nobles: Vec<Noble>,
    pub current: PlayerId,
    pub phase: Phase,
    pub final_round: bool,
    pub turn_count: u32,
    pub winners: Vec<PlayerId>,
}

/// Build the view `viewer` is allowed to see (`None` = spectator).
pub fn public_view(_state: &GameState, _viewer: Option<PlayerId>) -> PublicGameState {
    unimplemented!("TODO(green)")
}
