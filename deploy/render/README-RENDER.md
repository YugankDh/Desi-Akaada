# DesiAkhaada multiplayer server on Render (Free, no credit card)

This runs the multiplayer server (`server/`) on **Render's Free plan** — no credit card needed to sign up or to create the free service. The playable game itself is served by **GitHub Pages** (see the root `README.md` steps 1–2). Players' phones/laptops only render — this server simulates every match.

```text
Phones/browsers ──HTTPS──▶ GitHub Pages (game files)
Phones/browsers ──wss://──▶ Render free service (Node server: Rapier sim, rooms)
```

Total cost: **$0**. No payment method is required for the Free plan; if you never add one, Render simply suspends the service when a free monthly limit is hit instead of billing you. **Do not add a card.**

> Honest tradeoff vs. the (optional) Oracle VM in `../oracle/`: a Render *free* service spins down after 15 minutes without traffic. The next connection wakes it in about a minute (the game automatically keeps retrying, so the first tap just waits a bit). You can also prevent sleeping entirely with the optional keep-awake workflow at the bottom of this guide.

---

## Part 1 — Create the Render account (no card)

1. Go to [render.com](https://render.com) and sign up with GitHub (easiest — you'll connect the same repo in Part 3) or email. Free plan, no card details anywhere in this flow.
2. Skip any "add payment method" prompt if one appears — the Free workspace works without it.

## Part 2 — Get your exact server URL

Your service URL will look like:

```text
https://desiakhaada-server.onrender.com
```

The exact name depends on what you name the service (Render makes it unique). You'll copy it into `src/config.js` in Part 4. The WebSocket URL in the game is the same host with `wss://` (Render provides HTTPS/TLS automatically — no domain or certificates to manage).

## Part 3 — Deploy the server

### Option A (easiest): Blueprint

This repo contains a `render.yaml` at its root that describes the whole service.

1. On Render: **New → Blueprint**.
2. Connect this GitHub repository and select it.
3. Render reads `render.yaml` and prompts for `ALLOWED_ORIGINS` — enter your GitHub Pages origin exactly, e.g. `https://YOURNAME.github.io` (no trailing slash).
4. Apply. Render builds (`npm install` in `server/`) and starts the service. First boot takes a few minutes.

### Option B: manual web service

1. On Render: **New → Web Service**, connect this repo.
2. Settings:
   - **Root Directory:** `server`
   - **Runtime:** Node
   - **Region:** Singapore (closest free region to India — lowest latency for your players)
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/health`
   - **Plan:** Free
3. Environment variables: add `ALLOWED_ORIGINS = https://YOURNAME.github.io`.
4. Create service and wait for the first deploy to go live.

Notes:

- Render sets the `PORT` environment variable automatically — the server already reads it. You don't set ports, domains, or TLS.
- `ALLOWED_ORIGINS` is recommended but not strictly required: if unset, the server allows localhost and `*.github.io` origins by default.
- Server logs: Render dashboard → your service → **Logs**.

## Part 4 — Point the game at your server

Edit **`src/config.js`** at the repo root, replacing the placeholder host with your Render service host (from Part 2):

```js
export const SERVER_URL = override || (isLocal ? 'ws://localhost:8787' : 'wss://desiakhaada-server.onrender.com');
```

Commit and push — GitHub Pages redeploys the game automatically. (For a one-off test you can also open the game with `?server=wss://YOUR-SERVICE.onrender.com`.)

## Part 5 — Verify

1. Open `https://YOUR-SERVICE.onrender.com/health` in a browser.
   - First time after idle it may take ~1 minute to wake, then you should see `{"ok":true,...}`.
2. Open the game URL, choose **Create Room** — it connects (retrying automatically while the server wakes), gives you a 6-character code.
3. Join from a second device/browser, ready up, start. Empty slots fill with bots (checkbox in the lobby).

## Sleeping, wake-up behaviour, and the optional keep-awake ping

- Free services spin down after **15 minutes** with no inbound traffic (HTTP requests and WebSocket messages count as traffic).
- A new connection wakes the service in about **one minute**. The game's connect button already retries for ~90 seconds, so players just see a brief "CONNECTING…" — no special action needed. If a player somehow times out, tapping again works once the server is awake.
- Free instance hours: 750/month. A service only consumes hours while awake, so normal play + sleep uses far less.
- **Optional — stay awake 24/7:** this repo includes `.github/workflows/ping-server.yml`, which pings `/health` every 10 minutes from GitHub Actions (free for public repos). To enable:
  1. In your GitHub repo: **Settings → Secrets and variables → Actions → Variables** → add `SERVER_HEALTH_URL` = `https://YOUR-SERVICE.onrender.com/health`.
  2. That's it. One service awake 24/7 uses ~720 of the 750 free instance-hours in a 30-day month, so it fits the free allowance.
  - Caveats: GitHub scheduled workflows can be delayed at peak times (an occasional sleep/wake is therefore still possible — harmless, see above), and GitHub auto-disables schedules after 60 days without repo activity (push any small commit to re-enable).

## Updating the server later

Push to GitHub — Render redeploys automatically on every push to the connected branch. To force a redeploy manually: dashboard → service → **Manual Deploy → Deploy latest commit**. No VPS, SSH, or proxy to babysit.

## Troubleshooting

- **Game says ONLINE UNAVAILABLE:** open `https://YOUR-SERVICE.onrender.com/health` — wait ~1 minute for wake-up, confirm `{"ok":true}`. Then check `SERVER_URL` in `src/config.js` matches your service host exactly, and hard-refresh the game.
- **Connection rejected / 4403:** origin not allowed — set `ALLOWED_ORIGINS` in the Render dashboard to your exact Pages origin (e.g. `https://YOURNAME.github.io`, no trailing slash, no path), then redeploy.
- **Deploy fails at build:** check **Logs** in the dashboard. The build is just `npm install` inside `server/`; make sure the Root Directory is `server` (Option B) — the Blueprint already sets this.
- **Service suspended mid-month:** a free monthly limit (instance hours / bandwidth) was hit — it resets on the 1st of the month. Sleeping when idle (no keep-awake workflow) makes this very unlikely for this game.
- **High ping:** make sure the service region is Singapore.

## Why not the other free hosts?

- **Oracle Cloud Always Free:** truly 24/7 and excellent, but signup asks for card verification — see `../oracle/README-ORACLE.md` (kept in this package if you ever have a card and want the no-sleep VM).
- **Hugging Face Spaces:** Docker/Gradio Spaces on compute now require a paid plan to create.
- **Fly.io / Railway / Koyeb:** free tiers unavailable without a payment method.
- **Cloudflare Workers:** free and no card, but its per-message quotas/CPU limits don't fit a 60 Hz physics sim broadcasting 30 snapshots/sec.
- **A spare always-on PC + Cloudflare Tunnel:** also free and no card, and permanent while the PC stays on — fine as a fallback if you have a spare machine that can stay plugged in.
