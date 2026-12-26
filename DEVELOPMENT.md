# DesiAkhaada — developer guide

This file explains how to change things in your game after deploying it. The important idea:

> The game exists in **two copies of the simulation**: the browser copy in `src/game/` (for local bots/practice and for rendering) and the headless server copy in `server/src/sim/` (for online matches). If you change physics/combat/arena behaviour, you must make the **same change in both copies**, or online play will behave differently from local play. UI-only changes (menus, HUD, sounds, names) only need the browser copy.

## The golden rules

1. **The server is authoritative online.** Clients only send inputs; never trust client-sent positions/scores.
2. **Keep the binary protocol in sync.** `src/game/net/snapshotCodec.js` and `server/src/sim/net/snapshotCodec.js` must stay byte-compatible, or online players will see garbage/disconnect.
3. **One `SERVER_URL`.** Change it only in `src/config.js`, then commit/push (GitHub Pages redeploys). For a one-off test use `?server=wss://...` in the URL.
4. **After pushing, hard-refresh** (or use a private window) so the phone doesn't keep the old cached build.

## Online backends (two in this repo)

- **Node authoritative server (shipped default):** `server/` simulates whole matches headlessly (Rapier 60 Hz, snapshots 30 Hz); its browser counterpart is `src/game/net/onlineClient.js` + `snapshotCodec.js`. The "two copies of the simulation" rule below applies to that path. Deploy on Render per `deploy/render/README-RENDER.md` (free, no card; sleeps after 15 idle minutes, wakes in ~1 minute) or on the optional Oracle VM in `deploy/oracle/`.
- **Cloudflare relay (alternative):** the browser client `src/game/net/cloudflareClient.js` simulates your own fighter locally and relays ragdoll transforms at 15 Hz through `multiplayer-server/` (Worker + Durable Object rooms own lobby/rounds/scores). Frame layout/flags must stay in sync between `cloudflareClient.js` (`packStateFrame`/`unpackServerFrame`) and `multiplayer-server/src/room.ts`. Switching backends = the import in `src/main.js` + `SERVER_URL` in `src/config.js` — never mix clients and servers across the two designs. Note its free-tier request cap (~100k/day ≈ two full 5-player matches/day).

## "I want to change…"

### Fighter names / colours
- Browser: `src/game/sceneManager.js` (`FIGHTER_ROSTER[].displayName`, `badgeColor`) — this is what HUD/results show.
- Menu/lobby lists: `src/ui/mainMenu.js` (`ROSTER`) and `src/game/net/onlineClient.js` (`ROSTER_META`).
- Server: `SERVER_ROSTER` in `server/src/matchSim.js` (names in snapshots/results for online guests).
- Change the same name in all four places for consistency. File names like `src/images/face-modi.png` are internal and can stay.

### Game title
- Page title/meta: `index.html` (`<title>`, description).
- In-game menu title + credits: `src/ui/mainMenu.js` (search `DESI` / `menu-title`).
- `GAME_TITLE` in `src/config.js`.

### Movement / punch / grab / bot strength
- File: `src/game/combat/combatSystem.js` (browser) **and** `server/src/sim/combat/combatSystem.js` (server).
- The same file exists in both places with only the import line and the projectile-mesh stub different. Copy your edited browser file over, then re-apply those two differences (import `three` bare specifier on the server; keep the inert `createProjectileMesh` stub), or edit both by hand.

### Physics (gravity, colliders, ragdoll body sizes)
- `src/game/physics/physicsWorld.js` ↔ `server/src/sim/physics/physicsWorld.js` (server differs only in the Rapier import).
- `src/game/physics/ragdollBuilder.js` ↔ `server/src/sim/physics/ragdollBuilder.js` (server version is headless: no meshes, `syncVisuals()` is a no-op — keep it that way).
- Fighter proportions: `src/game/characters/characterConfig.js` ↔ `server/src/sim/characters/characterConfig.js` (identical pure data).

### Arenas (new map, move a platform, change spawns/bounds)
- Browser visuals+colliders: `src/game/arena/*.js` and `mapKit.js`.
- Server copies live in `server/src/sim/arena/` (same files, `three` import only).
- Spawns/bounds are declared at the bottom of each arena file (`spawnPoints`, `bounds`) — these exist in both copies.
- To add a brand-new arena: copy an existing arena file in both trees, register it in `ARENA_BUILDERS` in `src/game/sceneManager.js`, in `server/src/matchSim.js`, and in the lobby arena-name list in `src/ui/onlineLobby.js`.

### Sounds / voices
- Browser only: `src/game/audio/index.js` (clip per fighter, volumes) and `src/audio/*.mp3`.
- Slot→clip mapping: slot 0 Chai Wala `p6`, slot 1 KBC Wala `p2`, slot 2 Dhai Kilo Ka Haath `p3`, slot 3 Champak Chacha `p5`, slot 4 Pathaan `p4`. Replace the `.mp3` files (same names) to change voices.
- Online guests play the same sounds from server-relayed combat events, so no server change is needed.

### Faces / fighter look
- `src/images/face-*.png`, wired in `FIGHTER_ROSTER[].faceTexture` in `src/game/sceneManager.js`. Keep the same file names or update the paths there.

### Menus, HUD, settings, screens
- `src/ui/mainMenu.js`, `src/ui/hud.js`, `src/ui/onlineLobby.js`, `src/ui/settings.js`, `src/index.css`, wiring in `src/main.js`. Browser-only.

### Rules (rounds to win, countdown, max players)
- `MATCH_RULES` in `src/game/config.js` ↔ `server/src/sim/config.js` (keep both in sync).

### Server behaviour (room size, grace periods, limits)
- `server/src/index.js`: `MAX_ROOMS`, `MAX_MATCHES`, `EMPTY_GRACE_MS`, `ALLOWED_ORIGINS` (env var), message validation.
- `server/src/matchSim.js`: tick rate, snapshot rate, bot-takeover delay (`TAKEOVER_GRACE_MS`), input staleness (`INPUT_STALE_MS`).
- After changing server code: commit/push to GitHub — Render redeploys automatically (or use **Manual Deploy** in the Render dashboard). If you use the optional Oracle VM instead, SSH in and run `sudo bash /opt/desiakhaada/repo/deploy/oracle/update.sh`.

### Wire protocol (packet formats)
- Both `snapshotCodec.js` copies together. Changing a byte layout breaks old clients — ship client + server changes together and hard-refresh testers.

## How to test a change

1. Server change: `cd server && npm start`, client: `python3 -m http.server 5173` from repo root.
2. Open two windows (normal + private). Create a room in one, join with the code in the other, ready up, start.
3. Check movement/punch/grab sync, ring-outs, results screen, rematch (lobby host), and what happens when one tab closes mid-match (a bot takes over after ~6 s; the match continues because the server simulates).
4. Push to GitHub (GitHub Pages redeploys the client; Render redeploys the server). Test the live URLs on your phone on mobile data (different network than the server) before announcing it. Note: after 15 idle minutes the free server sleeps — the first connection takes ~1 minute to wake it (the game retries automatically), so don't panic at a slow first connect.

## Common problems

- **"Online unavailable" in game:** server asleep/down, wrong `SERVER_URL`, or `ALLOWED_ORIGINS` doesn't include your Pages origin. Check `https://YOUR-SERVER/health` first.
- **Page loads old version on phone:** hard-refresh / private window (Pages caching).
- **Two tabs fight over one seat:** same browser profile shares one session — use a private window for the second player.
- **Server seems down:** open `https://YOUR-SERVER/health` in a browser — a sleeping free server takes ~1 minute to wake. Still failing? Check the Render dashboard **Logs** for your service (deploy errors, crashes). (Oracle VM users: `systemctl status desiakhaada`; the service is enabled at boot by setup.sh.)
- **Black screen / module error after an edit:** open the browser console (F12); usually a bad import path. Remember `src/` files reference each other relatively, and the entry is `src/main.js` loaded by `index.html`.
- **Blank peach page on GitHub Pages (no menu at all):** the JavaScript module didn't run to completion — usually files were uploaded incompletely or nested (e.g. an extra `DesiAkhaada/` folder, or `src/` not beside `index.html` at the repo root), or `.nojekyll` is missing. The page now shows a red error box after a few seconds saying what failed — screenshot that text. Fix by pushing the whole folder with git (see README step 1) so **every** file lands at the repo root: `index.html`, `.nojekyll`, and `src/` side by side. Quick check: open `https://YOURNAME.github.io/REPO/src/main.js` in a browser — it must display JavaScript text, not a 404.
