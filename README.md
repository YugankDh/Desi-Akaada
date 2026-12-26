# DesiAkhaada

A five-fighter Indian ragdoll party brawler for the browser: **Chai Wala, KBC Wala, Dhai Kilo Ka Haath, Champak Chacha and Pathaan** punch, grab, throw and ring out each other across a Jaipur rooftop, a wedding venue, a railway station and an Indian bazaar. Best-of-3 rounds.

This repository contains everything you need to run the game yourself:

| Part | Where | Host it on |
|---|---|---|
| Playable game (browser client) | repo root `index.html` + `src/` | **GitHub Pages** (static, free) |
| Multiplayer server (runs all physics) | `server/` | **Oracle Cloud Always Free VPS** (permanent, 24/7; see `deploy/oracle/`) |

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

### 3. Deploy the permanent multiplayer server (Oracle Cloud Always Free)

Full step-by-step guide: **`deploy/oracle/README-ORACLE.md`**. In short:

1. Create an **Always Free** VM (Ubuntu, ARM64 Ampere) in the region nearest your players (Mumbai/Singapore), reserve its public IP, and allow TCP **22/80/443** in the security list.
2. Point a free domain at it (e.g. a DuckDNS subdomain, or your own domain via Cloudflare DNS) — Caddy needs it for automatic HTTPS (`wss://`).
3. SSH in, clone this repo, and run the automated setup:

```bash
git clone https://github.com/YOURNAME/desiakhaada.git ~/desiakhaada
cd ~/desiakhaada
sudo DOMAIN=desiakhaada.duckdns.org ALLOWED_ORIGINS=https://YOURNAME.github.io bash deploy/oracle/setup.sh
```

This installs Node 22 + Caddy, a systemd service (auto-restart/boot), HTTPS reverse proxy, and the firewall. Verify with `https://YOUR-DOMAIN/health` → `{"ok":true,...}`. There is **no sleeping and no per-message cost** — it runs permanently.

### 4. Point the game at your Oracle server

Edit **`src/config.js`** and set the production URL to your Oracle domain:

```js
export const SERVER_URL = override || (isLocal ? 'ws://localhost:8787' : 'wss://desiakhaada.duckdns.org');
```

Replace `desiakhaada.duckdns.org` with your domain from step 3. Commit and push — GitHub Pages redeploys automatically.

> Tip: you can test any server without editing code by opening the game with
> `?server=wss://your-server-host` appended to the URL.

### 5. Play

Open the GitHub Pages URL on two devices, choose **Create Room** on one (pick fighter, share the 6-character code), **Join Room** with the code on the other, both press **Ready**, lobby host presses **Start Match**. Empty slots can be filled with bots (checkbox in the lobby).

### Updating the Oracle server later

SSH into the VM and run `sudo bash /opt/desiakhaada/repo/deploy/oracle/update.sh` (pulls latest GitHub code, reinstalls deps, restarts the service). Logs: `journalctl -u desiakhaada -f`.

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
