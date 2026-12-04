//! Core data types. Everything here is `Serialize + Deserialize` so it can be
//! sent over the wire or persisted.

use serde::{Deserialize, Serialize};

/// Index of a development card in the master list (0..90).
pub type CardId = u8;
/// Index of a noble (patron) in the master list (0..10).
pub type NobleId = u8;

/// Seat of a player; also the turn-order index (seat 0 plays first).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(transparent)]
pub struct PlayerId(pub u8);

/// The five gem colors. Cards give a bonus of exactly one color.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Color {
    White,
    Blue,
    Green,
    Red,
    Black,
}

impl Color {
    pub const ALL: [Color; 5] = [
        Color::White,
        Color::Blue,
        Color::Green,
        Color::Red,
        Color::Black,
    ];

    pub fn index(self) -> usize {
        self as usize
    }
}

/// A token type: five colors plus the gold joker.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Gem {
    White,
    Blue,
    Green,
    Red,
    Black,
    Gold,
}

impl Gem {
    pub const ALL: [Gem; 6] = [
        Gem::White,
        Gem::Blue,
        Gem::Green,
        Gem::Red,
        Gem::Black,
        Gem::Gold,
    ];
}

impl From<Color> for Gem {
    fn from(c: Color) -> Gem {
        match c {
            Color::White => Gem::White,
            Color::Blue => Gem::Blue,
            Color::Green => Gem::Green,
            Color::Red => Gem::Red,
            Color::Black => Gem::Black,
        }
    }
}

/// A multiset of tokens (a hand, the bank, a payment, a discard).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Tokens {
    pub white: u8,
    pub blue: u8,
    pub green: u8,
    pub red: u8,
    pub black: u8,
    pub gold: u8,
}

impl Tokens {
    pub fn get(&self, gem: Gem) -> u8 {
        match gem {
            Gem::White => self.white,
            Gem::Blue => self.blue,
            Gem::Green => self.green,
            Gem::Red => self.red,
            Gem::Black => self.black,
            Gem::Gold => self.gold,
        }
    }

    pub fn get_mut(&mut self, gem: Gem) -> &mut u8 {
        match gem {
            Gem::White => &mut self.white,
            Gem::Blue => &mut self.blue,
            Gem::Green => &mut self.green,
            Gem::Red => &mut self.red,
            Gem::Black => &mut self.black,
            Gem::Gold => &mut self.gold,
        }
    }

    pub fn color(&self, c: Color) -> u8 {
        self.get(c.into())
    }

    /// Number of tokens (summed as `u32`, so even absurd client input cannot overflow).
    pub fn total(&self) -> u32 {
        Gem::ALL.iter().map(|&g| self.get(g) as u32).sum()
    }

    /// Adds `other` to `self`.
    pub fn add(&mut self, other: &Tokens) {
        for g in Gem::ALL {
            *self.get_mut(g) += other.get(g);
        }
    }

    /// Subtracts `other` from `self`; caller must ensure `self.contains(other)`.
    pub fn sub(&mut self, other: &Tokens) {
        for g in Gem::ALL {
            *self.get_mut(g) -= other.get(g);
        }
    }

    pub fn contains(&self, other: &Tokens) -> bool {
        Gem::ALL.iter().all(|&g| self.get(g) >= other.get(g))
    }

    /// Convenience: a `Tokens` with `n` of one gem.
    pub fn of(gem: Gem, n: u8) -> Tokens {
        let mut t = Tokens::default();
        *t.get_mut(gem) = n;
        t
    }
}

/// A development card.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Card {
    pub id: CardId,
    /// 1, 2 or 3.
    pub tier: u8,
    /// Permanent discount color.
    pub bonus: Color,
    /// Prestige points.
    pub points: u8,
    /// Gem cost indexed by [`Color::index`].
    pub cost: [u8; 5],
}

/// A noble / patron tile (always worth 3 points in the official set).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Noble {
    pub id: NobleId,
    pub name: String,
    pub points: u8,
    /// Required number of purchased cards (bonuses) per color.
    pub requirement: [u8; 5],
}

/// Game configuration chosen at creation.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GameConfig {
    /// 2..=4
    pub player_count: u8,
    pub seed: u64,
    /// Prestige that triggers the final round (15 by default).
    pub target_score: u8,
}

/// A card a player has reserved.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReservedCard {
    pub card: Card,
    /// True if taken from the face-up row (everyone saw it); false if it was
    /// blindly taken from a deck (only the owner knows it).
    pub public: bool,
}

/// Full per-player state.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlayerState {
    pub id: PlayerId,
    pub tokens: Tokens,
    pub purchased: Vec<Card>,
    pub reserved: Vec<ReservedCard>,
    pub nobles: Vec<Noble>,
    /// The player left the game for good (resigned / abandoned). Their tokens went back to the
    /// bank and reserved cards were removed; they are skipped in turn order and never win.
    #[serde(default)]
    pub forfeited: bool,
}

impl PlayerState {
    pub fn new(id: PlayerId) -> Self {
        PlayerState {
            id,
            tokens: Tokens::default(),
            purchased: Vec::new(),
            reserved: Vec::new(),
            nobles: Vec::new(),
            forfeited: false,
        }
    }

    /// Number of purchased cards of each color (permanent discounts).
    pub fn bonuses(&self) -> [u8; 5] {
        let mut b = [0u8; 5];
        for c in &self.purchased {
            b[c.bonus.index()] += 1;
        }
        b
    }

    pub fn prestige(&self) -> u32 {
        self.purchased.iter().map(|c| c.points as u32).sum::<u32>()
            + self.nobles.iter().map(|n| n.points as u32).sum::<u32>()
    }
}

/// What the game is waiting for from the current player.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Phase {
    /// A normal action (take / reserve / purchase / pass).
    Main,
    /// Hand is over the limit: a `DiscardTokens` action is required.
    Discard,
    /// Several nobles qualify: a `ChooseNoble` action is required.
    ChooseNoble { options: Vec<NobleId> },
    /// The game is finished; see `GameState::winners`.
    GameOver,
}

/// Complete authoritative game state. Contains hidden information (deck
/// order); never send it to clients — use [`crate::public_view`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GameState {
    pub config: GameConfig,
    pub players: Vec<PlayerState>,
    pub bank: Tokens,
    /// Face-down decks per tier (index 0 = tier 1). The top card is the last element.
    pub decks: [Vec<Card>; 3],
    /// Face-up cards per tier (index 0 = tier 1).
    pub board: [Vec<Card>; 3],
    pub nobles: Vec<Noble>,
    pub current: PlayerId,
    pub phase: Phase,
    /// Set once somebody has reached the target; the round is then completed.
    pub final_round: bool,
    /// Number of completed turns (including passes).
    pub turn_count: u32,
    /// Consecutive passes; a full round of passes (nobody can move) ends the game.
    pub consecutive_passes: u8,
    /// Filled when `phase == GameOver`. More than one entry = shared win.
    pub winners: Vec<PlayerId>,
}

impl GameState {
    pub fn player(&self, id: PlayerId) -> Option<&PlayerState> {
        self.players.get(id.0 as usize)
    }
}

/// A player decision, sent by the client as JSON (`{"type": "take_two_same", ...}`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Action {
    /// Take up to three tokens of different colors (exactly three unless
    /// fewer than three colors remain in the bank).
    TakeThreeDifferent { colors: Vec<Color> },
    /// Take two tokens of one color (pile must hold >= 4 before taking).
    TakeTwoSame { color: Color },
    /// Reserve a face-up card.
    ReserveVisible { card: CardId },
    /// Reserve the top (unseen) card of a deck. `tier` is 1..=3.
    ReserveDeck { tier: u8 },
    /// Buy a face-up card.
    PurchaseVisible { card: CardId },
    /// Buy one of your own reserved cards.
    PurchaseReserved { card: CardId },
    /// Return exactly the excess tokens (over 10).
    DiscardTokens { tokens: Tokens },
    /// Pick which noble visits when several qualify.
    ChooseNoble { noble: NobleId },
    /// Skip the turn; only legal when no other main action is possible.
    Pass,
}

/// Facts emitted by [`crate::apply`], suitable for broadcasting/animation.
/// Use [`Event::redact`] before sending to a given viewer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    TookTokens {
        player: PlayerId,
        tokens: Tokens,
    },
    /// `card` is `None` after redaction for deck reserves.
    Reserved {
        player: PlayerId,
        tier: u8,
        card: Option<CardId>,
        from_deck: bool,
        gold_gained: bool,
    },
    Purchased {
        player: PlayerId,
        card: CardId,
        from_reserve: bool,
        payment: Tokens,
    },
    /// A face-up slot was refilled from the deck.
    CardRevealed {
        tier: u8,
        card: CardId,
    },
    Discarded {
        player: PlayerId,
        tokens: Tokens,
    },
    NobleVisited {
        player: PlayerId,
        noble: NobleId,
    },
    NobleChoiceRequired {
        player: PlayerId,
        options: Vec<NobleId>,
    },
    Passed {
        player: PlayerId,
    },
    /// The turn was ended on the player's behalf (absent / timed out); see [`crate::skip_turn`].
    Skipped {
        player: PlayerId,
    },
    /// The player left the game; see [`crate::forfeit`].
    Forfeited {
        player: PlayerId,
    },
    FinalRoundTriggered {
        player: PlayerId,
    },
    TurnStarted {
        player: PlayerId,
    },
    GameEnded {
        winners: Vec<PlayerId>,
    },
}

impl Event {
    /// Hide information `viewer` is not entitled to.
    pub fn redact(&self, viewer: Option<PlayerId>) -> Event {
        match self {
            Event::Reserved {
                player,
                tier,
                from_deck: true,
                gold_gained,
                ..
            } if viewer != Some(*player) => Event::Reserved {
                player: *player,
                tier: *tier,
                card: None,
                from_deck: true,
                gold_gained: *gold_gained,
            },
            other => other.clone(),
        }
    }
}

/// Reasons an action is rejected. State is never modified on error.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RuleError {
    InvalidPlayerCount,
    GameOver,
    NotYourTurn,
    /// The action does not fit the current phase (e.g. a take while a discard is pending).
    WrongPhase,
    NoColorsChosen,
    TooManyColors,
    DuplicateColors,
    ColorUnavailable,
    /// Fewer than three different colors chosen although three were available.
    MustTakeThreeIfAvailable,
    /// Taking two of a color needs at least 4 in the pile.
    PileTooSmallForTwo,
    ReserveLimitReached,
    InvalidTier,
    DeckEmpty,
    CardNotFound,
    CannotAfford,
    /// Discard must remove exactly the excess, and only held tokens.
    InvalidDiscard,
    NobleNotAvailable,
    /// `Pass` attempted while another action is possible.
    PassNotAllowed,
    /// The seat has already left the game.
    AlreadyForfeited,
}

impl std::fmt::Display for RuleError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{self:?}")
    }
}

impl std::error::Error for RuleError {}
