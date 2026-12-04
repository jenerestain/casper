# Sound effects

All sounds are generated at runtime with WebAudio (no files, no third-party assets); the recipes are plain data in `apps/web/src/audio/sounds.ts`.

| Sound | Trigger (server event) | Heard by |
|---|---|---|
| `take` | `game.state` event `took_tokens` | everyone |
| `reserve` | `reserved` | everyone |
| `purchase` | `purchased` | everyone |
| `reveal` | `card_revealed` | everyone |
| `noble` | `noble_visited` | everyone |
| `yourTurn` | `turn_started` for your seat (never in the batch that ends the game) | the player whose turn it is |
| `finalRound` | `final_round_triggered` | everyone |
| `win` / `lose` | `game_ended` (you are / are not in `winners`) | seated players |
| `chat` | `chat.message` from another user | everyone else |
| `invalid` | the server rejected your action (WS `error` ack) | the sender |
| `joined` / `left` / `reconnected` | `presence` transitions and `room.updated` member changes (never for yourself); `forfeited` seats count as `left` | everyone else |

Rules (`manager.ts`, covered by `audio.test.ts`):

* **Server-driven.** Sounds follow messages from the server, never optimistic UI, so all players hear the same game events.
* **No replays.** `room.snapshot` (first load, reconnect, resume) only re-seeds what the client already knows; a `game.state` whose version was already seen or whose
  `reason` is `snapshot` is silent; chat ids are tracked so replayed history does not ding.
* **Autoplay policy.** The `AudioContext` is created on the first `pointerdown` / `keydown` / `touchend` anywhere on the page.
* **Hidden tab / muted / volume 0** → silent.
* **Settings.** Table menu → *Sound* (on/off toggle + volume slider, default 60 %), persisted in `localStorage["casper:sound"]` as `{"muted":bool,"volume":0..1}`.
* A batch of events plays as a short queue (max 4 sounds, repeats collapsed).
