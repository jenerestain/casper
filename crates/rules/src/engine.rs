//! Game setup and rule enforcement.

use crate::model::*;

/// Create a fresh, deterministically shuffled game for 2..=4 players.
pub fn new_game(_player_count: u8, _seed: u64) -> Result<GameState, RuleError> {
    Err(RuleError::InvalidPlayerCount) // TODO(green)
}

/// Apply `action` by `player`. Atomic: on `Err` the state is unchanged.
pub fn apply(
    _state: &mut GameState,
    _player: PlayerId,
    _action: Action,
) -> Result<Vec<Event>, RuleError> {
    Err(RuleError::WrongPhase) // TODO(green)
}

/// Check whether `action` would be accepted, without changing anything.
pub fn validate(state: &GameState, player: PlayerId, action: &Action) -> Result<(), RuleError> {
    let mut copy = state.clone();
    apply(&mut copy, player, action.clone()).map(|_| ())
}

/// Every action `player` may legally take right now (empty if not their turn).
pub fn legal_actions(_state: &GameState, _player: PlayerId) -> Vec<Action> {
    Vec::new() // TODO(green)
}
