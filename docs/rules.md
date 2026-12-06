# Casper rules (crate `casper-rules`)

Casper uses the well-known gem-engine ruleset: collect gem tokens, buy
development cards that give permanent discounts, attract patrons (nobles) and
be the leader after the round in which someone reaches 15 prestige. The crate
`crates/rules` is pure Rust (no I/O, no async), deterministic and fully serde
serialisable. Product names/art are original; nobles carry original names.

## Setup (`new_game(player_count 2..=4, seed)`)

| Players | Tokens per color | Gold | Nobles |
|---|---|---|---|
| 2 | 4 | 5 | 3 |
| 3 | 5 | 5 | 4 |
| 4 | 7 | 5 | 5 |

* 90 development cards: 40 tier-1, 30 tier-2, 20 tier-3 (8/6/4 per color).
  Each deck is shuffled with `ChaCha8Rng::seed_from_u64(seed)`; 4 cards per tier
  are dealt face-up. Same `(player_count, seed)` always yields the same game.
* 10 nobles (each worth 3): five need 4+4 bonuses in two adjacent colors, five
  need 3+3+3 in three consecutive colors (wheel White-Blue-Green-Red-Black).
  `players + 1` random nobles are used.
* Seat 0 plays first; seats are `PlayerId(0..n)`. Backends wanting a random
  starting player should randomise seat assignment.

## A turn: exactly one main action

1. `TakeThreeDifferent{colors}` – three different colors from the bank. Fewer
   (1 or 2) is accepted **only** when fewer than three colors remain in the bank.
2. `TakeTwoSame{color}` – two of one color, only if that pile held **≥ 4** before.
3. `ReserveVisible{card}` / `ReserveDeck{tier}` – put a face-up card or the
   unseen top of a deck in your reserve (max **3**). You receive 1 gold if the
   bank has any. Reserving from the deck is secret from opponents.
4. `PurchaseVisible{card}` / `PurchaseReserved{card}` – pay the cost minus your
   bonuses (one discount per purchased card of that color), using colored tokens
   first and gold for any shortfall. Spent tokens return to the bank.
5. `Pass` – only legal when no other main action is possible.

Face-up slots are refilled from the deck immediately in the same slot (the slot
disappears when the deck is empty).

After the main action, in order:

1. **Hand limit** – more than 10 tokens → phase `Discard`; the same player must
   send `DiscardTokens{tokens}` removing *exactly* the excess (gold allowed).
2. **Nobles** – the player's bonuses are compared with the nobles on the table.
   One qualifying → it visits automatically; several → phase `ChooseNoble` and
   the player must send `ChooseNoble{noble}`; max one noble per turn.
3. **End of turn** – prestige ≥ 15 sets `final_round`. The turn passes on.

## Game end

When a player has ≥ 15 prestige (cards + nobles) at the end of their turn, the
round is completed so every player has had the same number of turns (the game
ends after seat `n-1` has played). Winner = most prestige; tie → fewest purchased
development cards; still tied → shared win (`winners` has several ids).

## API summary

* `new_game(u8, u64) -> Result<GameState, RuleError>`
* `apply(&mut GameState, PlayerId, Action) -> Result<Vec<Event>, RuleError>` –
  atomic: the state is unchanged on error.
* `validate(&GameState, PlayerId, &Action) -> Result<(), RuleError>`
* `legal_actions(&GameState, PlayerId) -> Vec<Action>` – includes `Discard…` /
  `ChooseNoble…` in those phases and `[Pass]` when stuck.
* `public_view(&GameState, Option<PlayerId>) -> PublicGameState` – no deck
  order (only counts) and **no seed**: `config` is `PublicConfig {player_count,
  target_score}`; the seed would let anyone reproduce the shuffle; other players' blind-reserved cards have `card: None`.
* `skip_turn(&mut GameState, PlayerId) -> Result<Vec<Event>, RuleError>` – end the
  current player's turn on their behalf (absent / idle). Main phase: nothing
  changes except the turn passing (`Event::Skipped`). Pending `Discard`: the
  excess is returned to the bank, colors in order first and **gold last**.
  Pending `ChooseNoble`: the first option is taken. Never counts as a pass.
* `forfeit(&mut GameState, PlayerId) -> Result<Vec<Event>, RuleError>` – the
  player leaves for good (`PlayerState::forfeited`): all their tokens return to
  the bank, their **reserved cards are removed from the game** (never revealed),
  purchased cards and nobles stay for display. Forfeited seats are skipped in
  turn order, cannot trigger the final round, are excluded from the stalemate
  count and **never win**. If it was their turn, the turn passes on. When at most
  one active player remains the game ends immediately (`Event::GameEnded`): the
  last player standing wins, nobody if all forfeited. Errors: `AlreadyForfeited`,
  `GameOver`. Old saved states without the field load (`forfeited` defaults to false).
* **Kicking is a room rule, not a game rule** (see `docs/protocol.md`): the host can kick
  players only in the *waiting room*. Once the game runs a player can only leave by
  `forfeit` (resign, or the automatic forfeit after a long disconnect), so a host cannot
  force a forfeit and the engine needs no new action. A kicked player is banned from that
  room. If the host leaves the waiting room, the earliest remaining member becomes host.
* `Event::redact(viewer)` hides which card was blind-reserved from other viewers.
* `all_cards()`, `all_nobles()` – static data.

Wire format: `Action`, `Event`, `Phase`, `RuleError` are internally tagged
(`{"type":"take_two_same","color":"red"}`); colors/gems are snake_case strings.
`GameState` contains the secret deck order and seed – never send it to clients.
`Tokens::total()` returns `u32` (cannot overflow on hostile input); a discard is
checked with `contains` before totals.

## Deviations / decisions

* **Automatic payment**: gold is spent only to cover a shortfall (no voluntary
  overpay with gold). This is never worse for the player except in rare
  gold-denial plays.
* **Take fewer than 3**: when fewer than three colors remain you may take any
  1..=available distinct colors.
* **Discard** is a single action removing exactly the excess; the player may
  discard tokens just taken.
* **Nobles are checked after discarding**, as part of end-of-turn.
* **Stalemate rule (not in the official rules)**: if every player passes in a
  row (nobody can move), the game ends immediately and is scored normally, so
  games always terminate. A pass is only accepted when no other action exists.
* Reserving from an empty deck is an error; the last face-up slot of an
  exhausted deck simply vanishes.
* `new_game` returns `Result` (invalid player counts are an error, not a panic).
* `GameState.consecutive_passes` and `turn_count` are bookkeeping fields.
