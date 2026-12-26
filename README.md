# DesiAkhaada

A five-fighter Indian ragdoll party brawler for the browser: **Chai Wala, KBC Wala, Dhai Kilo Ka Haath, Champak Chacha and Pathaan** punch, grab, throw and ring out each other across a Jaipur rooftop, a wedding venue, a railway station and an Indian bazaar. Best-of-3 rounds.

This repository contains everything you need to run the game yourself:

| Part | Where | Host it on |
|---|---|---|
| Playable game (browser client) | repo root `index.html` + `src/` | **GitHub Pages** (static, free) |
| Multiplayer server (runs all physics) | `server/` | **Render Free** (no credit card; see `deploy/render/`) |

**No player's phone or laptop runs the simulation.** Every online player sends inputs to the dedicated server; the server steps Rapier physics at 60 ticks/sec and broadcasts snapshots at 30/sec. A weak phone only renders its own view.

Local bots mode (Play vs Bots) works with no server at all.

---

## Quick start — put it online

### 1. Upload to GitHub

Create a **public** repository (for example `desiakhaada`), then push this folder:

```bash
git init
git add .
git commit -m "DesiAkhaada"
git branch -M main
git remote add origin https://github.com/YOURNAME/desiakhaada.git
git push -u origin main
```

### 2. Turn on GitHub Pages

In the repository: **Settings → Pages → Build and deployment → Deploy from a branch → `main` → `/ (root)` → Save.**

Your game URL will be:

```text
https://YOURNAME.github.io/desiakhaada/
```

Bots mode works immediately at this URL.

### 3. Deploy the free multiplayer server (Render — no credit card)

Full step-by-step guide: **`deploy/render/README-RENDER.md`**. In short:

1. Sign up at [render.com](https://render.com) with GitHub or email — **the Free plan needs no credit card** (don't add a payment method; without one, Render suspends instead of billing if free limits are ever hit).
2. **New → Blueprint**, connect this repo (the included `render.yaml` configures everything: Node, root directory `server`, Singapore region, free plan, health check). When prompted, set `ALLOWED_ORIGINS` to your GitHub Pages origin, e.g. `https://YOURNAME.github.io`.
3. Wait for the first deploy (~a few minutes). Your server URL looks like `https://desiakhaada-server.onrender.com` (exact name from Render), and `https://YOUR-SERVICE.onrender.com/health` should return `{"ok":true,...}` — give it up to a minute the first time.

Sleep note: a free service spins down after 15 minutes without traffic and wakes in ~1 minute on the next connection — the game retries automatically, so the first player just waits briefly. An optional GitHub Actions workflow (`ping-server.yml`) can ping the server every 10 minutes to keep it awake 24/7 within the free hours; see the Render guide.

### 4. Point the game at your Render server

Edit **`src/config.js`** and set the production URL to your Render service host:

```js
export const SERVER_URL = override || (isLocal ? 'ws://localhost:8787' : 'wss://desiakhaada-server.onrender.com');
```

Replace `desiakhaada-server.onrender.com` with your exact service host from step 3. Commit and push — GitHub Pages redeploys automatically.

> Tip: you can test any server without editing code by opening the game with
> `?server=wss://your-server-host` appended to the URL.

### 5. Play

Open the GitHub Pages URL on two devices, choose **Create Room** on one (pick fighter, share the 6-character code), **Join Room** with the code on the other, both press **Ready**, lobby host presses **Start Match**. Empty slots can be filled with bots (checkbox in the lobby).

### Updating the server later

Just push to GitHub — Render redeploys the server automatically on every push. (Manual redeploy: Render dashboard → service → **Manual Deploy → Deploy latest commit**. Logs live in the same dashboard.)

### Optional: permanent 24/7 VM (Oracle)

If you ever have a card for verification and want a server that never sleeps, `deploy/oracle/` contains a complete Oracle Cloud Always Free VM setup (Node + Caddy + systemd). It is **not required** — the Render free setup above is the default path. See `deploy/oracle/README-ORACLE.md`.

### Android APK later (optional)

The web game is the APK source: wrap the client with [Capacitor](https://capacitorjs.com), bundle Three.js/Rapier with a bundler (Vite) so it works offline, build a signed APK in Android Studio, and distribute the APK via **GitHub Releases**. Online play still uses the same server URL.

---

## Run everything locally (development)

Terminal 1 — multiplayer server:

```bash
cd server
npm install
npm start          # ws://localhost:8787, health at http://localhost:8787/health
```

Terminal 2 — game client:

```bash
# from repo root — any static server works, e.g.:
python3 -m http.server 5173
# or: npx serve .
```

Open `http://localhost:5173` in two browser windows (or a normal + private window — each tab is a distinct player). The client auto-connects to `ws://localhost:8787` when the page host is localhost.

To test the mobile layout, use your phone on the same Wi-Fi with `http://YOUR-PC-IP:5173?server=ws://YOUR-PC-IP:8787`.

---

## Repository map

```text
index.html                 Standalone page (GitHub Pages entry point)
src/
  config.js                SERVER_URL + game title  ← edit when your server URL changes
  main.js                  App wiring (menus, HUD, results, pause)
  index.css                All styles
  ui/                      Menu, settings, HUD, online lobby screens
  game/
    sceneManager.js        Three.js renderer + local/logout loop, roster names
    config.js              Controls, rules, arena sizes, spawns
    combat/                Combat + movement + bots (browser copy of the sim)
    physics/               Rapier world + ragdoll rigs (browser copy)
    arena/                 The 4 arenas (visuals + colliders)
    characters/            Fighter models/faces/proportions
    net/onlineClient.js    Browser multiplayer client (lobby + puppet rendering)
    net/snapshotCodec.js   Binary wire protocol (shared with the server)
    audio/                 Voice clips + synthesized sounds
  audio/                   Voice .mp3 clips
  images/                  Face textures + menu art
server/
  package.json             Node deps: ws, three, @dimforge/rapier3d-compat
  src/index.js             Rooms/seats/ready/start + WebSocket + /health
  src/matchSim.js          Per-room authoritative 60 Hz Rapier match + 30 Hz snapshots
  src/sim/                 Headless copies of the physics/combat/arena/net code
                           the server simulates with (see DEVELOPMENT.md)
```

## Controls

- **P1:** `WASD` move · `Space` jump · `J` punch · `K` hold/release grab & throw · `L` special · `Esc` pause menu
- **P2 (local, same keyboard):** arrows + numpad `0/1/2/3`
- Gamepad P1 and on-screen touch controls are supported.
- Grabbed? Mash `Space`/`K`. Camera: drag to orbit, wheel to zoom.

See **DEVELOPMENT.md** for how to change gameplay, names, arenas, sounds and the server code.
