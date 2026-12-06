<h1 align="center">
  <img src="docs/assets/casper-banner.svg" alt="Casper" width="840">
</h1>

<p align="center"><strong>Collect shiny gems. Build your hoard. Charm the nobles.</strong></p>

**Casper** is an online gem-trading board game for **2–4 players**. Every turn is a small gamble: take the gems you need, snap up a card before a rival does, or line up a bigger play for next turn.

- **Make every gem count.** The cards you buy make future purchases cheaper, turning a handful of gems into a collection that pays for itself.
- **Bring the table anywhere.** Share a room code, pick up your seat on a phone or desktop, and drop back in if your connection cuts out.
- **Talk across the table.** Plot your next move over live chat on a chunky pixel-art board.

## A look at the table

<p align="center">
  <a href="docs/assets/desktop-game.png"><img src="docs/assets/desktop-game.png" alt="Desktop: four players around the market, with the live chat open" width="68%"></a>
  <a href="docs/assets/phone-game.png"><img src="docs/assets/phone-game.png" alt="Phone: a portrait view of the market with gem and card actions" width="21%"></a>
</p>

## How to play

On your turn, **take gems**, **reserve a card** for later, or **buy a card** from the market or your reserve. Bought cards give permanent discounts. Build the right mix to **attract patrons** and earn extra prestige.

The first player to reach **15 prestige** triggers the end. Finish the round; whoever has the most prestige wins.

## Run it yourself

Copy [`.env.example`](.env.example) to `.env` and replace the `CHANGE_ME` values, or let `make env` generate it for you. Run `docker compose up -d --build`, then open [localhost:8088](http://localhost:8088).

[Developer guide](docs/development.md) · [More docs](docs/)

## License

Casper is licensed under the [MIT License](LICENSE).
