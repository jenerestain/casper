//! Game setup and rule enforcement.

use crate::data::{all_cards, all_nobles};
use crate::model::*;
use rand::seq::SliceRandom;
use rand::SeedableRng;
use rand_chacha::ChaCha8Rng;

pub const TARGET_SCORE: u8 = 15;
pub const HAND_LIMIT: u8 = 10;
pub const RESERVE_LIMIT: usize = 3;

/// Create a fresh, deterministically shuffled game for 2..=4 players.
pub fn new_game(player_count: u8, seed: u64) -> Result<GameState, RuleError> {
    if !(2..=4).contains(&player_count) {
        return Err(RuleError::InvalidPlayerCount);
    }
    let mut rng = ChaCha8Rng::seed_from_u64(seed);

    let per_color = match player_count {
        2 => 4,
        3 => 5,
        _ => 7,
    };
    let mut bank = Tokens::default();
    for c in Color::ALL {
        *bank.get_mut(c.into()) = per_color;
    }
    bank.gold = 5;

    let cards = all_cards();
    let mut decks: [Vec<Card>; 3] = Default::default();
    for (i, deck) in decks.iter_mut().enumerate() {
        *deck = cards
            .iter()
            .filter(|c| c.tier as usize == i + 1)
            .cloned()
            .collect();
        deck.shuffle(&mut rng);
    }
    let mut board: [Vec<Card>; 3] = Default::default();
    for (deck, row) in decks.iter_mut().zip(board.iter_mut()) {
        for _ in 0..4 {
            row.extend(deck.pop());
        }
    }

    let mut nobles = all_nobles();
    nobles.shuffle(&mut rng);
    nobles.truncate(player_count as usize + 1);

    Ok(GameState {
        config: GameConfig {
            player_count,
            seed,
            target_score: TARGET_SCORE,
        },
        players: (0..player_count)
            .map(|i| PlayerState::new(PlayerId(i)))
            .collect(),
        bank,
        decks,
        board,
        nobles,
        current: PlayerId(0),
        phase: Phase::Main,
        final_round: false,
        turn_count: 0,
        consecutive_passes: 0,
        winners: Vec::new(),
    })
}

/// Apply `action` by `player`. Atomic: on `Err` the state is unchanged.
pub fn apply(
    state: &mut GameState,
    player: PlayerId,
    action: Action,
) -> Result<Vec<Event>, RuleError> {
    let mut next = state.clone();
    let mut events = Vec::new();
    step(&mut next, player, action, &mut events)?;
    *state = next;
    Ok(events)
}

/// Check whether `action` would be accepted, without changing anything.
pub fn validate(state: &GameState, player: PlayerId, action: &Action) -> Result<(), RuleError> {
    let mut copy = state.clone();
    apply(&mut copy, player, action.clone()).map(|_| ())
}

/// Every action `player` may legally take right now (empty if not their turn).
pub fn legal_actions(state: &GameState, player: PlayerId) -> Vec<Action> {
    if state.phase == Phase::GameOver
        || state.current != player
        || state.player(player).is_none_or(|p| p.forfeited)
    {
        return Vec::new();
    }
    match &state.phase {
        Phase::Main => {
            let mut v = main_candidates(state, player);
            v.retain(|a| validate(state, player, a).is_ok());
            if v.is_empty() {
                v.push(Action::Pass);
            }
            v
        }
        Phase::Discard => discard_candidates(state, player)
            .into_iter()
            .map(|tokens| Action::DiscardTokens { tokens })
            .collect(),
        Phase::ChooseNoble { options } => options
            .iter()
            .map(|&noble| Action::ChooseNoble { noble })
            .collect(),
        Phase::GameOver => Vec::new(),
    }
}

fn excess_tokens(t: &Tokens) -> u32 {
    t.total().saturating_sub(HAND_LIMIT as u32)
}

/// All distinct token multisets that discard exactly the excess.
fn discard_candidates(state: &GameState, player: PlayerId) -> Vec<Tokens> {
    let Some(p) = state.player(player) else {
        return Vec::new();
    };
    let excess = u8::try_from(excess_tokens(&p.tokens)).unwrap_or(u8::MAX);
    let mut out = Vec::new();
    fn rec(gems: &[Gem], held: &Tokens, left: u8, cur: Tokens, out: &mut Vec<Tokens>) {
        match gems.split_first() {
            None => {
                if left == 0 {
                    out.push(cur);
                }
            }
            Some((&g, rest)) => {
                for n in 0..=held.get(g).min(left) {
                    let mut next = cur;
                    *next.get_mut(g) = n;
                    rec(rest, held, left - n, next, out);
                }
            }
        }
    }
    if excess > 0 {
        rec(&Gem::ALL, &p.tokens, excess, Tokens::default(), &mut out);
    }
    out
}

// ---------------------------------------------------------------------------
// internals
// ---------------------------------------------------------------------------

/// Every non-pass main action that could possibly apply (before validation).
fn main_candidates(state: &GameState, player: PlayerId) -> Vec<Action> {
    let mut v = Vec::new();
    let c = Color::ALL;
    for i in 0..5 {
        for j in i + 1..5 {
            for k in j + 1..5 {
                v.push(Action::TakeThreeDifferent {
                    colors: vec![c[i], c[j], c[k]],
                });
            }
            v.push(Action::TakeThreeDifferent {
                colors: vec![c[i], c[j]],
            });
        }
        v.push(Action::TakeThreeDifferent { colors: vec![c[i]] });
        v.push(Action::TakeTwoSame { color: c[i] });
    }
    for row in &state.board {
        for card in row {
            v.push(Action::ReserveVisible { card: card.id });
            v.push(Action::PurchaseVisible { card: card.id });
        }
    }
    for tier in 1..=3 {
        v.push(Action::ReserveDeck { tier });
    }
    if let Some(p) = state.player(player) {
        for r in &p.reserved {
            v.push(Action::PurchaseReserved { card: r.card.id });
        }
    }
    v
}

fn step(
    s: &mut GameState,
    player: PlayerId,
    action: Action,
    ev: &mut Vec<Event>,
) -> Result<(), RuleError> {
    if s.phase == Phase::GameOver {
        return Err(RuleError::GameOver);
    }
    if player != s.current || s.player(player).is_none_or(|p| p.forfeited) {
        return Err(RuleError::NotYourTurn);
    }
    match s.phase.clone() {
        Phase::Main => {
            let is_pass = action == Action::Pass;
            match action {
                Action::TakeThreeDifferent { colors } => take_three(s, player, &colors, ev)?,
                Action::TakeTwoSame { color } => take_two(s, player, color, ev)?,
                Action::ReserveVisible { card } => reserve_visible(s, player, card, ev)?,
                Action::ReserveDeck { tier } => reserve_deck(s, player, tier, ev)?,
                Action::PurchaseVisible { card } => purchase_visible(s, player, card, ev)?,
                Action::PurchaseReserved { card } => purchase_reserved(s, player, card, ev)?,
                Action::Pass => pass(s, player, ev)?,
                Action::DiscardTokens { .. } | Action::ChooseNoble { .. } => {
                    return Err(RuleError::WrongPhase)
                }
            }
            s.consecutive_passes = if is_pass { s.consecutive_passes + 1 } else { 0 };
            after_main(s, ev);
            Ok(())
        }
        Phase::Discard => match action {
            Action::DiscardTokens { tokens } => {
                let me = &s.players[pidx(player)];
                let excess = excess_tokens(&me.tokens);
                if !me.tokens.contains(&tokens) || tokens.total() != excess {
                    return Err(RuleError::InvalidDiscard);
                }
                s.players[pidx(player)].tokens.sub(&tokens);
                s.bank.add(&tokens);
                ev.push(Event::Discarded { player, tokens });
                resolve_nobles(s, ev);
                Ok(())
            }
            _ => Err(RuleError::WrongPhase),
        },
        Phase::ChooseNoble { options } => match action {
            Action::ChooseNoble { noble } => {
                if !options.contains(&noble) {
                    return Err(RuleError::NobleNotAvailable);
                }
                award_noble(s, player, noble, ev);
                end_turn(s, ev);
                Ok(())
            }
            _ => Err(RuleError::WrongPhase),
        },
        Phase::GameOver => Err(RuleError::GameOver),
    }
}

fn pidx(p: PlayerId) -> usize {
    p.0 as usize
}

fn take_three(
    s: &mut GameState,
    p: PlayerId,
    colors: &[Color],
    ev: &mut Vec<Event>,
) -> Result<(), RuleError> {
    if colors.is_empty() {
        return Err(RuleError::NoColorsChosen);
    }
    if colors.len() > 3 {
        return Err(RuleError::TooManyColors);
    }
    for (i, c) in colors.iter().enumerate() {
        if colors[..i].contains(c) {
            return Err(RuleError::DuplicateColors);
        }
        if s.bank.color(*c) == 0 {
            return Err(RuleError::ColorUnavailable);
        }
    }
    let available = Color::ALL.iter().filter(|&&c| s.bank.color(c) > 0).count();
    if colors.len() < 3 && available >= 3 {
        return Err(RuleError::MustTakeThreeIfAvailable);
    }
    let mut taken = Tokens::default();
    for &c in colors {
        *taken.get_mut(c.into()) = 1;
    }
    move_to_player(s, p, &taken);
    ev.push(Event::TookTokens {
        player: p,
        tokens: taken,
    });
    Ok(())
}

fn take_two(
    s: &mut GameState,
    p: PlayerId,
    color: Color,
    ev: &mut Vec<Event>,
) -> Result<(), RuleError> {
    if s.bank.color(color) < 4 {
        return Err(RuleError::PileTooSmallForTwo);
    }
    let taken = Tokens::of(color.into(), 2);
    move_to_player(s, p, &taken);
    ev.push(Event::TookTokens {
        player: p,
        tokens: taken,
    });
    Ok(())
}

fn move_to_player(s: &mut GameState, p: PlayerId, t: &Tokens) {
    s.bank.sub(t);
    s.players[pidx(p)].tokens.add(t);
}

fn check_reserve_room(s: &GameState, p: PlayerId) -> Result<(), RuleError> {
    if s.players[pidx(p)].reserved.len() >= RESERVE_LIMIT {
        Err(RuleError::ReserveLimitReached)
    } else {
        Ok(())
    }
}

fn grant_gold(s: &mut GameState, p: PlayerId) -> bool {
    if s.bank.gold > 0 {
        s.bank.gold -= 1;
        s.players[pidx(p)].tokens.gold += 1;
        true
    } else {
        false
    }
}

/// Remove a face-up card by id and refill the slot from its deck if possible.
fn take_from_board(s: &mut GameState, id: CardId, ev: &mut Vec<Event>) -> Result<Card, RuleError> {
    for t in 0..3 {
        if let Some(slot) = s.board[t].iter().position(|c| c.id == id) {
            return Ok(match s.decks[t].pop() {
                Some(new) => {
                    ev.push(Event::CardRevealed {
                        tier: t as u8 + 1,
                        card: new.id,
                    });
                    std::mem::replace(&mut s.board[t][slot], new)
                }
                None => s.board[t].remove(slot),
            });
        }
    }
    Err(RuleError::CardNotFound)
}

fn reserve_visible(
    s: &mut GameState,
    p: PlayerId,
    id: CardId,
    ev: &mut Vec<Event>,
) -> Result<(), RuleError> {
    check_reserve_room(s, p)?;
    let card = take_from_board(s, id, ev)?;
    let gold = grant_gold(s, p);
    ev.push(Event::Reserved {
        player: p,
        tier: card.tier,
        card: Some(card.id),
        from_deck: false,
        gold_gained: gold,
    });
    s.players[pidx(p)]
        .reserved
        .push(ReservedCard { card, public: true });
    Ok(())
}

fn reserve_deck(
    s: &mut GameState,
    p: PlayerId,
    tier: u8,
    ev: &mut Vec<Event>,
) -> Result<(), RuleError> {
    if !(1..=3).contains(&tier) {
        return Err(RuleError::InvalidTier);
    }
    check_reserve_room(s, p)?;
    let card = s.decks[tier as usize - 1]
        .pop()
        .ok_or(RuleError::DeckEmpty)?;
    let gold = grant_gold(s, p);
    ev.push(Event::Reserved {
        player: p,
        tier,
        card: Some(card.id),
        from_deck: true,
        gold_gained: gold,
    });
    s.players[pidx(p)].reserved.push(ReservedCard {
        card,
        public: false,
    });
    Ok(())
}

/// Tokens `player` must spend for `card`: bonus discount, then colored
/// tokens, then gold for any shortfall. `None` if unaffordable.
fn payment_for(player: &PlayerState, card: &Card) -> Option<Tokens> {
    let bonuses = player.bonuses();
    let mut pay = Tokens::default();
    let mut gold_needed = 0u8;
    for c in Color::ALL {
        let need = card.cost[c.index()].saturating_sub(bonuses[c.index()]);
        let have = player.tokens.color(c);
        let use_c = need.min(have);
        *pay.get_mut(c.into()) = use_c;
        gold_needed += need - use_c;
    }
    if gold_needed > player.tokens.gold {
        return None;
    }
    pay.gold = gold_needed;
    Some(pay)
}

fn finish_purchase(
    s: &mut GameState,
    p: PlayerId,
    card: Card,
    pay: Tokens,
    from_reserve: bool,
    ev: &mut Vec<Event>,
) {
    s.players[pidx(p)].tokens.sub(&pay);
    s.bank.add(&pay);
    ev.push(Event::Purchased {
        player: p,
        card: card.id,
        from_reserve,
        payment: pay,
    });
    s.players[pidx(p)].purchased.push(card);
}

fn purchase_visible(
    s: &mut GameState,
    p: PlayerId,
    id: CardId,
    ev: &mut Vec<Event>,
) -> Result<(), RuleError> {
    let card = s
        .board
        .iter()
        .flatten()
        .find(|c| c.id == id)
        .cloned()
        .ok_or(RuleError::CardNotFound)?;
    let pay = payment_for(&s.players[pidx(p)], &card).ok_or(RuleError::CannotAfford)?;
    let card = take_from_board(s, id, ev)?;
    finish_purchase(s, p, card, pay, false, ev);
    Ok(())
}

fn purchase_reserved(
    s: &mut GameState,
    p: PlayerId,
    id: CardId,
    ev: &mut Vec<Event>,
) -> Result<(), RuleError> {
    let me = &s.players[pidx(p)];
    let slot = me
        .reserved
        .iter()
        .position(|r| r.card.id == id)
        .ok_or(RuleError::CardNotFound)?;
    let pay = payment_for(me, &me.reserved[slot].card).ok_or(RuleError::CannotAfford)?;
    let card = s.players[pidx(p)].reserved.remove(slot).card;
    finish_purchase(s, p, card, pay, true, ev);
    Ok(())
}

fn pass(s: &mut GameState, p: PlayerId, ev: &mut Vec<Event>) -> Result<(), RuleError> {
    let any = main_candidates(s, p)
        .into_iter()
        .any(|a| validate(s, p, &a).is_ok());
    if any {
        return Err(RuleError::PassNotAllowed);
    }
    ev.push(Event::Passed { player: p });
    Ok(())
}

/// After a main action: enforce the hand limit, then nobles, then end the turn.
fn after_main(s: &mut GameState, ev: &mut Vec<Event>) {
    if s.players[pidx(s.current)].tokens.total() > HAND_LIMIT as u32 {
        s.phase = Phase::Discard;
    } else {
        resolve_nobles(s, ev);
    }
}

/// Noble visit at end of turn: none / automatic (one) / player's choice (several).
fn resolve_nobles(s: &mut GameState, ev: &mut Vec<Event>) {
    let p = s.current;
    let bonuses = s.players[pidx(p)].bonuses();
    let options: Vec<NobleId> = s
        .nobles
        .iter()
        .filter(|n| (0..5).all(|i| bonuses[i] >= n.requirement[i]))
        .map(|n| n.id)
        .collect();
    match options.as_slice() {
        [] => end_turn(s, ev),
        [one] => {
            award_noble(s, p, *one, ev);
            end_turn(s, ev);
        }
        _ => {
            ev.push(Event::NobleChoiceRequired {
                player: p,
                options: options.clone(),
            });
            s.phase = Phase::ChooseNoble { options };
        }
    }
}

fn award_noble(s: &mut GameState, p: PlayerId, id: NobleId, ev: &mut Vec<Event>) {
    if let Some(pos) = s.nobles.iter().position(|n| n.id == id) {
        let noble = s.nobles.remove(pos);
        s.players[pidx(p)].nobles.push(noble);
        ev.push(Event::NobleVisited {
            player: p,
            noble: id,
        });
    }
}

/// Finish the current player's turn: detect the final-round trigger, end the
/// game after the last active seat of the final round, otherwise pass the turn
/// on to the next seat that has not forfeited.
fn end_turn(s: &mut GameState, ev: &mut Vec<Event>) {
    s.turn_count += 1;
    let cur = s.current;
    let cur_forfeited = s.players[pidx(cur)].forfeited;
    if !cur_forfeited
        && !s.final_round
        && s.players[pidx(cur)].prestige() >= s.config.target_score as u32
    {
        s.final_round = true;
        ev.push(Event::FinalRoundTriggered { player: cur });
    }
    let n = s.players.len();
    let Some(next) = (1..=n)
        .map(|d| (pidx(cur) + d) % n)
        .find(|&i| !s.players[i].forfeited)
    else {
        finish_game(s, ev);
        return;
    };
    // Wrapped around the table: the round is complete.
    let round_complete = next <= pidx(cur);
    let stalemate = s.consecutive_passes as usize >= active_count(s);
    if (s.final_round && round_complete) || stalemate {
        finish_game(s, ev);
    } else {
        s.current = PlayerId(next as u8);
        s.phase = Phase::Main;
        ev.push(Event::TurnStarted { player: s.current });
    }
}

fn active_count(s: &GameState) -> usize {
    s.players.iter().filter(|p| !p.forfeited).count()
}

/// Winners are decided among the players still in the game; with nobody left
/// there is no winner.
fn finish_game(s: &mut GameState, ev: &mut Vec<Event>) {
    let key = |p: &PlayerState| (p.prestige(), std::cmp::Reverse(p.purchased.len()));
    let best = s.players.iter().filter(|p| !p.forfeited).map(key).max();
    s.winners = match best {
        Some(best) => s
            .players
            .iter()
            .filter(|p| !p.forfeited && key(p) == best)
            .map(|p| p.id)
            .collect(),
        None => Vec::new(),
    };
    s.phase = Phase::GameOver;
    ev.push(Event::GameEnded {
        winners: s.winners.clone(),
    });
}

/// End the current turn on the player's behalf (absent, or idle past the turn
/// timeout) without changing their tokens, except for the minimum a pending
/// phase demands: a pending discard returns the excess (colors first, gold
/// last), a pending noble choice takes the first noble. A skip is not a pass
/// (it does not count toward a stalemate). Atomic.
pub fn skip_turn(state: &mut GameState, player: PlayerId) -> Result<Vec<Event>, RuleError> {
    let mut next = state.clone();
    let mut events = Vec::new();
    skip_step(&mut next, player, &mut events)?;
    *state = next;
    Ok(events)
}

fn skip_step(s: &mut GameState, player: PlayerId, ev: &mut Vec<Event>) -> Result<(), RuleError> {
    if s.phase == Phase::GameOver {
        return Err(RuleError::GameOver);
    }
    if player != s.current || s.player(player).is_none_or(|p| p.forfeited) {
        return Err(RuleError::NotYourTurn);
    }
    ev.push(Event::Skipped { player });
    match s.phase.clone() {
        Phase::Main => end_turn(s, ev),
        Phase::Discard => {
            let mut left = excess_tokens(&s.players[pidx(player)].tokens);
            let mut tokens = Tokens::default();
            // Colors in order first, gold only if nothing else can cover it.
            for gem in Gem::ALL {
                let take = (s.players[pidx(player)].tokens.get(gem) as u32).min(left);
                *tokens.get_mut(gem) = take as u8;
                left -= take;
            }
            s.players[pidx(player)].tokens.sub(&tokens);
            s.bank.add(&tokens);
            ev.push(Event::Discarded { player, tokens });
            resolve_nobles(s, ev);
            finish_pending_noble(s, player, ev);
        }
        Phase::ChooseNoble { .. } => finish_pending_noble(s, player, ev),
        Phase::GameOver => return Err(RuleError::GameOver),
    }
    Ok(())
}

fn finish_pending_noble(s: &mut GameState, player: PlayerId, ev: &mut Vec<Event>) {
    if let Phase::ChooseNoble { options } = s.phase.clone() {
        if let Some(&first) = options.first() {
            award_noble(s, player, first, ev);
        }
        end_turn(s, ev);
    }
}

/// The player leaves the game for good. Their tokens return to the bank, their
/// reserved cards are removed from play (face-down ones are never revealed),
/// purchased cards and nobles stay on the table for display. They are skipped in
/// turn order from now on and can never win. If it was their turn the turn
/// passes on; if at most one player remains the game ends at once (the last
/// player standing wins). Atomic.
pub fn forfeit(state: &mut GameState, player: PlayerId) -> Result<Vec<Event>, RuleError> {
    let mut next = state.clone();
    let mut events = Vec::new();
    forfeit_step(&mut next, player, &mut events)?;
    *state = next;
    Ok(events)
}

fn forfeit_step(s: &mut GameState, player: PlayerId, ev: &mut Vec<Event>) -> Result<(), RuleError> {
    if s.phase == Phase::GameOver {
        return Err(RuleError::GameOver);
    }
    let Some(p) = s.players.get_mut(pidx(player)) else {
        return Err(RuleError::NotYourTurn);
    };
    if p.forfeited {
        return Err(RuleError::AlreadyForfeited);
    }
    let returned = std::mem::take(&mut p.tokens);
    p.reserved.clear();
    p.forfeited = true;
    s.bank.add(&returned);
    ev.push(Event::Forfeited { player });
    if active_count(s) <= 1 {
        finish_game(s, ev);
    } else if s.current == player {
        s.phase = Phase::Main;
        end_turn(s, ev);
    }
    Ok(())
}
