# DesiAkhaada multiplayer server (Cloudflare Workers + Durable Objects)

Free-plan backend for the GitHub Pages game in the repo root. No credit card, no domain purchase, no sleeping service: a Worker routes WebSocket upgrades to one **SQLite-backed Durable Object per room code**, using **WebSocket Hibernation** so idle rooms cost nothing.

```text
Phones/browsers ──HTTPS──▶ GitHub Pages (existing frontend, unchanged location)
Phones/browsers ──wss────▶ Worker /ws ──▶ RoomDO[code] (lobby, rounds, relay)
```

## Architecture (hybrid networking)

This is deliberately **not** a server-side physics simulation and **not** host-client simulation:

- **Each client predicts itself:** the local copy of the existing combat system simulates your own fighter immediately from local input. Zero input lag for movement.
- **State relay at 15 Hz:** each client sends its own fighter's ragdoll transforms (11 bodies, compact binary, ~161 bytes) to its room Durable Object, which stamps the sender's seat and broadcasts to the other players in that room only. Receivers interpolate (~120 ms buffer) and pose remote ragdolls kinematically.
- **Bots:** empty slots filled with bots are simulated by the lobby host's client (which already runs the full local sim) and relayed under the bot seats. This is the one host-dependent part; if the host leaves mid-match, host duties migrate to the next player (see below).
- **Server authority where it matters:** room membership, seats, host, ready state, round/match flow, scores, and elimination acceptance. The DO only accepts an elimination claim when the claimant's last relayed hips height proves a real fall (kill plane y=−30; claim needs y<−8), drops teleport-speed state frames, rate-limits sockets, and drops malformed/oversized messages without crashing the room.

### Free-tier limits to know about (honest version)

- A Cloudflare account and Workers Free plan need **no credit card**.
- **Requests/day is the binding constraint.** Every relayed state frame wakes/counts against the room. At 15 Hz × 5 players a match uses ~75 frames/sec ≈ 67k requests per 15-minute match, against the ~100k/day free Worker request allowance. In practice: a couple of full 5-player matches a day, or many more smaller/shorter ones. If you hit the limit, play pauses for the day — it never bills you. You can lower the send rate in `src/game/net/cloudflareClient.js` (`STATE_INTERVAL_SEC`) to trade smoothness for quota.
- Durable Object **hibernation** means sleeping rooms consume no wall-clock; alarms (every 30 s while a room is active) handle presence sweeps and next-round starts across hibernation.
- SQLite storage is per-DO and only stores room metadata/seats/scores — never per-frame physics.

## Existing frontend — inspection summary (Phase 1)

The deployed frontend is vanilla JavaScript ES modules (no build step, no React runtime despite the .jsx-style comments): `src/main.js` wires `sceneManager` (Three.js + Rapier), `combatSystem`, HUD, main menu, and an online client. Integration points used by this backend:

- `onlineLobby.js` renders purely from a client state object — the Cloudflare client produces the same shape, so the lobby UI is reused unchanged.
- `combatSystem.getStatus()` provides per-fighter flags (eliminated/stunned/punching/grabbed…); ragdoll bodies expose translation/rotation for all 11 bodies (`BODY_ORDER` in `snapshotCodec.js`).
- `setControlModes(modes, provider)` per seat: own seat `'p1'`, remote seats `'remote'` (puppet-driven), bot seats `'bot'` on the relaying host.
- Actions are all local-sim (move/jump/punch/grab/throw/special, knockdown, get-up, falling, elimination at killY −30); the network layer only mirrors transforms + flags and arbitrates eliminations/rounds.

## Protocol v1

Text frames are JSON. Binary frames are ragdoll state.

Client → server (JSON): `hello {session}`, `create {name, arena}`, `join {code, name}`, `select {seat}`, `ready {ready}`, `bots {v}`, `start`, `endMatch`, `leave`, `elim {seat?}`, `ping {ts}`.

Server → client (JSON): `hello`, `room {room:{code, arena, botsFill, status, hostSeat, round, seats[], scores[], youSeat}}` (personalised per socket), `error {code, message}`, `matchStarted {round, arena, hostSeat, botSeats, scores}`, `elim {seat, alive[], reason}`, `roundEnd {winnerSeat, scores, round}`, `matchEnd {winnerSeat, scores, rankings[]}`, `playerLeft {seat}`, `roomClosed`, `pong`.

Binary state frame (client → DO), 161 bytes:
`[0]=0x10 kind, [1..2]=seq u16LE, [3]=flags (1 elim,2 stun,4 punch,8 falling,16 special,32 grabbing,64 grabbed), [4]=grabbedBy i8, [5]=grabbingWhom i8, [6]=escape u8 (host bot-relay: bit7 set + low 7 bits = bot seat this frame describes; otherwise the sender's own seat), [7..160]=11 bodies × [x,y,z i16 cm, qx,qy,qz,qw i16 ×32767]` (body order = `BODY_ORDER`).

Binary state frame (DO → clients), 162 bytes: same, with the described seat stamped at `[1]`.

Close codes: `4401` room full, `4404` no such room/bad code, `4409` match already started / session superseded / room exists.

Room rules enforced in the DO: max 5 seats; join rejected when full or match already started (same-session rebind always allowed); host-only start/bots-toggle/end-match; start needs ≥2 present ready players; one player per seat, one seat per session; host migrates to the lowest present seat on disconnect; seats of disconnected players are marked absent and eliminated after a grace period mid-match; empty rooms are wiped.

## Run locally

```bash
cd multiplayer-server
npm install
npx wrangler dev        # http://localhost:8787  (DOs + SQLite emulated locally)
```

Test the client against it: open the game with `?server=ws://localhost:8787` appended to the URL (two browser windows / a normal + private window — same profile shares one session).

## Deploy (free plan)

```bash
cd multiplayer-server
npm install
npx wrangler login      # opens browser; free account, no card
# optional but recommended: set your exact Pages origin in wrangler.toml
#   [vars] ALLOWED_ORIGINS = "https://YOURNAME.github.io"
npx wrangler deploy
```

Wrangler prints your production URL, e.g. `https://desiakhaada-server.<your-account>.workers.dev`. Then in the **game repo root**, edit `src/config.js`:

```js
export const SERVER_URL = override || (isLocal ? 'ws://localhost:8787' : 'wss://desiakhaada-server.<your-account>.workers.dev');
```

Commit/push (GitHub Pages redeploys the frontend; the Worker stays where it is). Verify: open `https://<your-worker>/health` → `{"ok":true,...}`, then create a room from two devices and play.

Updates afterwards: edit code here, `npx wrangler deploy`. Migrations for new DO classes go in `wrangler.toml` (`[[migrations]]`, `new_sqlite_classes`); never rename the existing `v1` migration.

## Files

- `src/index.ts` — Worker: `/health`, CORS + Origin checks, room-code generation, routing to `RoomDO`.
- `src/room.ts` — Durable Object: lobby, match/round management, state relay, validation, presence alarms.
- `wrangler.toml` — bindings (`ROOMS`), SQLite migration `v1`, optional `ALLOWED_ORIGINS`.

No secrets are needed or stored. Never commit `.dev.vars`/`.env` files (see `.gitignore`).
