//! Static card and noble data.
//!
//! Card list: the standard 90-card set (40 / 30 / 20 by tier), cross-checked
//! against two independent public transcriptions. Names of nobles are
//! original to Casper.

use crate::model::{Card, Color, Noble};

/// `(tier, bonus, points, cost[W, U, G, R, K])`
const CARDS: [(u8, Color, u8, [u8; 5]); 90] = [
    (1, Color::Black, 0, [1, 1, 1, 1, 0]),
    (1, Color::Black, 0, [1, 2, 1, 1, 0]),
    (1, Color::Black, 0, [2, 2, 0, 1, 0]),
    (1, Color::Black, 0, [0, 0, 1, 3, 1]),
    (1, Color::Black, 0, [0, 0, 2, 1, 0]),
    (1, Color::Black, 0, [2, 0, 2, 0, 0]),
    (1, Color::Black, 0, [0, 0, 3, 0, 0]),
    (1, Color::Black, 1, [0, 4, 0, 0, 0]),
    (1, Color::Blue, 0, [1, 0, 1, 1, 1]),
    (1, Color::Blue, 0, [1, 0, 1, 2, 1]),
    (1, Color::Blue, 0, [1, 0, 2, 2, 0]),
    (1, Color::Blue, 0, [0, 1, 3, 1, 0]),
    (1, Color::Blue, 0, [1, 0, 0, 0, 2]),
    (1, Color::Blue, 0, [0, 0, 2, 0, 2]),
    (1, Color::Blue, 0, [0, 0, 0, 0, 3]),
    (1, Color::Blue, 1, [0, 0, 0, 4, 0]),
    (1, Color::White, 0, [0, 1, 1, 1, 1]),
    (1, Color::White, 0, [0, 1, 2, 1, 1]),
    (1, Color::White, 0, [0, 2, 2, 0, 1]),
    (1, Color::White, 0, [3, 1, 0, 0, 1]),
    (1, Color::White, 0, [0, 0, 0, 2, 1]),
    (1, Color::White, 0, [0, 2, 0, 0, 2]),
    (1, Color::White, 0, [0, 3, 0, 0, 0]),
    (1, Color::White, 1, [0, 0, 4, 0, 0]),
    (1, Color::Green, 0, [1, 1, 0, 1, 1]),
    (1, Color::Green, 0, [1, 1, 0, 1, 2]),
    (1, Color::Green, 0, [0, 1, 0, 2, 2]),
    (1, Color::Green, 0, [1, 3, 1, 0, 0]),
    (1, Color::Green, 0, [2, 1, 0, 0, 0]),
    (1, Color::Green, 0, [0, 2, 0, 2, 0]),
    (1, Color::Green, 0, [0, 0, 0, 3, 0]),
    (1, Color::Green, 1, [0, 0, 0, 0, 4]),
    (1, Color::Red, 0, [1, 1, 1, 0, 1]),
    (1, Color::Red, 0, [2, 1, 1, 0, 1]),
    (1, Color::Red, 0, [2, 0, 1, 0, 2]),
    (1, Color::Red, 0, [1, 0, 0, 1, 3]),
    (1, Color::Red, 0, [0, 2, 1, 0, 0]),
    (1, Color::Red, 0, [2, 0, 0, 2, 0]),
    (1, Color::Red, 0, [3, 0, 0, 0, 0]),
    (1, Color::Red, 1, [4, 0, 0, 0, 0]),
    (2, Color::Black, 1, [3, 2, 2, 0, 0]),
    (2, Color::Black, 1, [3, 0, 3, 0, 2]),
    (2, Color::Black, 2, [0, 1, 4, 2, 0]),
    (2, Color::Black, 2, [0, 0, 5, 3, 0]),
    (2, Color::Black, 2, [5, 0, 0, 0, 0]),
    (2, Color::Black, 3, [0, 0, 0, 0, 6]),
    (2, Color::Blue, 1, [0, 2, 2, 3, 0]),
    (2, Color::Blue, 1, [0, 2, 3, 0, 3]),
    (2, Color::Blue, 2, [5, 3, 0, 0, 0]),
    (2, Color::Blue, 2, [2, 0, 0, 1, 4]),
    (2, Color::Blue, 2, [0, 5, 0, 0, 0]),
    (2, Color::Blue, 3, [0, 6, 0, 0, 0]),
    (2, Color::White, 1, [0, 0, 3, 2, 2]),
    (2, Color::White, 1, [2, 3, 0, 3, 0]),
    (2, Color::White, 2, [0, 0, 1, 4, 2]),
    (2, Color::White, 2, [0, 0, 0, 5, 3]),
    (2, Color::White, 2, [0, 0, 0, 5, 0]),
    (2, Color::White, 3, [6, 0, 0, 0, 0]),
    (2, Color::Green, 1, [3, 0, 2, 3, 0]),
    (2, Color::Green, 1, [2, 3, 0, 0, 2]),
    (2, Color::Green, 2, [4, 2, 0, 0, 1]),
    (2, Color::Green, 2, [0, 5, 3, 0, 0]),
    (2, Color::Green, 2, [0, 0, 5, 0, 0]),
    (2, Color::Green, 3, [0, 0, 6, 0, 0]),
    (2, Color::Red, 1, [2, 0, 0, 2, 3]),
    (2, Color::Red, 1, [0, 3, 0, 2, 3]),
    (2, Color::Red, 2, [1, 4, 2, 0, 0]),
    (2, Color::Red, 2, [3, 0, 0, 0, 5]),
    (2, Color::Red, 2, [0, 0, 0, 0, 5]),
    (2, Color::Red, 3, [0, 0, 0, 6, 0]),
    (3, Color::Black, 3, [3, 3, 5, 3, 0]),
    (3, Color::Black, 4, [0, 0, 0, 7, 0]),
    (3, Color::Black, 4, [0, 0, 3, 6, 3]),
    (3, Color::Black, 5, [0, 0, 0, 7, 3]),
    (3, Color::Blue, 3, [3, 0, 3, 3, 5]),
    (3, Color::Blue, 4, [7, 0, 0, 0, 0]),
    (3, Color::Blue, 4, [6, 3, 0, 0, 3]),
    (3, Color::Blue, 5, [7, 3, 0, 0, 0]),
    (3, Color::White, 3, [0, 3, 3, 5, 3]),
    (3, Color::White, 4, [0, 0, 0, 0, 7]),
    (3, Color::White, 4, [3, 0, 0, 3, 6]),
    (3, Color::White, 5, [3, 0, 0, 0, 7]),
    (3, Color::Green, 3, [5, 3, 0, 3, 3]),
    (3, Color::Green, 4, [0, 7, 0, 0, 0]),
    (3, Color::Green, 4, [3, 6, 3, 0, 0]),
    (3, Color::Green, 5, [0, 7, 3, 0, 0]),
    (3, Color::Red, 3, [3, 5, 3, 0, 3]),
    (3, Color::Red, 4, [0, 0, 7, 0, 0]),
    (3, Color::Red, 4, [0, 3, 6, 3, 0]),
    (3, Color::Red, 5, [0, 0, 7, 3, 0]),
];

/// `(name, requirement[W, U, G, R, K])`; each noble is worth 3 points.
const NOBLES: [(&str, [u8; 5]); 10] = [
    ("Lady Ashvale", [4, 4, 0, 0, 0]),
    ("Baron Quillon", [0, 4, 4, 0, 0]),
    ("Countess Merrow", [0, 0, 4, 4, 0]),
    ("Duke Falkreath", [0, 0, 0, 4, 4]),
    ("Marquis Thornwick", [4, 0, 0, 0, 4]),
    ("Archon Veyra", [3, 3, 3, 0, 0]),
    ("Dame Corvane", [0, 3, 3, 3, 0]),
    ("Lord Hallowmere", [0, 0, 3, 3, 3]),
    ("Magistrate Isolde", [3, 0, 0, 3, 3]),
    ("Regent Oskar", [3, 3, 0, 0, 3]),
];

/// The 90 development cards (40 / 30 / 20 by tier), ids 0..90.
pub fn all_cards() -> Vec<Card> {
    CARDS
        .iter()
        .enumerate()
        .map(|(i, &(tier, bonus, points, cost))| Card {
            id: i as u8,
            tier,
            bonus,
            points,
            cost,
        })
        .collect()
}

/// The 10 nobles, ids 0..10.
pub fn all_nobles() -> Vec<Noble> {
    NOBLES
        .iter()
        .enumerate()
        .map(|(i, &(name, requirement))| Noble {
            id: i as u8,
            name: name.to_string(),
            points: 3,
            requirement,
        })
        .collect()
}
