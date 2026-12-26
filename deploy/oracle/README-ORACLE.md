# DesiAkhaada on Oracle Cloud — permanent free hosting

This runs the multiplayer server (`server/`) on an **Oracle Cloud Always Free** VM, 24/7, with no sleeping and no per-message fees. The playable game itself is served by **GitHub Pages** (static files). Players' phones/laptops only render — the VM simulates every match.

> **Optional route.** Oracle signup normally asks for card verification. If you don't have a card, use the Render guide instead — `../render/README-RENDER.md` (free, no card, wakes in ~1 minute after idle). Keep this Oracle setup for later if you ever want a permanent no-sleep VM and can verify a card.

```text
Phones/browsers ──HTTPS──▶ GitHub Pages (game files)
Phones/browsers ──wss://──▶ Oracle VM ──Caddy (HTTPS)──▶ Node server (Rapier sim, rooms)
```

Total cost: **$0** (Always Free VM + free GitHub Pages + free TLS certificates from Caddy/Let's Encrypt).

---

## Part 1 — Create the free Oracle VM

1. Sign up at [cloud.oracle.com](https://www.cloud.oracle.com/free/) (card verification is normal; Always Free resources stay free).
2. **Home region matters forever** — pick the region nearest your players (e.g. **Mumbai** or **Singapore**) because you cannot change it later.
3. Create an instance:
   - Image: **Ubuntu 24.04** (or 22.04), architecture **ARM64 (Ampere A1)** — Always Free includes a small ARM shape (allocation varies by region/account; even the smallest is plenty: the server doesn't render, it only steps physics for a handful of rooms).
   - Give it a public IPv4 address. **Reserve that public IP** (Networking → Reserved Public IPs) so it never changes when the VM restarts.
   - Add your **SSH public key** and download/save the matching private key somewhere safe. **Never commit the private key to GitHub.**
4. In the instance's subnet **security list**, add ingress rules:
   - TCP **22** from *your* IP/CIDR (best) — SSH only
   - TCP **80** from `0.0.0.0/0` — HTTPS certificate checks/redirects
   - TCP **443** from `0.0.0.0/0` — the game server (wss)
   
   The setup script also configures the VM firewall (`ufw`), but Oracle's security list is a second door — both must allow the ports.

## Part 2 — Give the VM a domain name (needed for wss/https)

Browsers require `wss://` from an HTTPS page like GitHub Pages, and TLS certificates need a real hostname. Pick one:

- **Free + quick — DuckDNS:** create `desiakhaada.duckdns.org` (or similar) at duckdns.org and set its A record to the VM's reserved public IP. Update it whenever the IP changes (reserving the IP normally makes this a one-time job).
- **Your own domain:** in Cloudflare DNS add an **A record** for e.g. `game.yourdomain.com` → VM public IP, with proxy **off** (DNS only / grey cloud) so Caddy can get certificates and WebSockets pass through directly.

Check it resolves before continuing:

```bash
getent hosts desiakhaada.duckdns.org   # or: nslookup your-domain.example
```

## Part 3 — Install the server (automated setup script)

SSH into the VM and clone your repo, then run the setup script with your domain and your GitHub Pages origin:

```bash
ssh ubuntu@YOUR_VM_PUBLIC_IP
git clone https://github.com/YOURNAME/desiakhaada.git ~/desiakhaada
cd ~/desiakhaada
sudo DOMAIN=desiakhaada.duckdns.org ALLOWED_ORIGINS=https://YOURNAME.github.io bash deploy/oracle/setup.sh
```

Replace `desiakhaada.duckdns.org` with your domain from Part 2 and `YOURNAME` with your GitHub username.

The script installs Node 22 and Caddy, creates a locked-down `desiakhaada` service user, installs the server under `/opt/desiakhaada`, writes `/etc/desiakhaada.env` (port, allowed origins, limits), creates a **systemd service** (auto-starts on boot, auto-restarts on crashes), configures **Caddy HTTPS** for your domain, and opens the firewall. It is safe to re-run.

Verify:

```bash
systemctl status desiakhaada caddy
curl https://desiakhaada.duckdns.org/health
# -> {"ok":true,"service":"desiakhaada-server",...}
```

First certificate issuance can take a minute; watch `journalctl -u caddy -f` if it stalls (almost always DNS or the Oracle security list).

## Part 4 — Point the game at your Oracle server

In the repo (on your own PC), edit **`src/config.js`**:

```js
export const SERVER_URL = override || (isLocal ? 'ws://localhost:8787' : 'wss://desiakhaada.duckdns.org');
```

Commit and push. GitHub Pages redeploys the client automatically.

(Quick test without editing: append `?server=wss://desiakhaada.duckdns.org` to the game URL.)

## Part 5 — Publish the client on GitHub Pages (if not done yet)

Repo **Settings → Pages → Deploy from a branch → `main` → `/ (root)`**. Your game URL is `https://YOURNAME.github.io/desiakhaada/` — note this exact origin is what you put in `ALLOWED_ORIGINS` in Part 3.

## Part 6 — Test like a player

1. Open the GitHub Pages game on your phone (mobile data, not just your home Wi-Fi).
2. **Create Room**, pick a fighter, ready up; join from a laptop/another phone with the code, ready up, lobby host presses **Start Match**.
3. Fight, ring out, check the results screen, rematch. Close one player mid-match — the server match continues and a bot takes over that seat after ~6 seconds.
4. If online shows “unavailable”: check `https://YOUR-DOMAIN/health`, `journalctl -u desiakhaada -f`, DNS, and that `ALLOWED_ORIGINS` matches your Pages origin exactly (including `https://`).

## Part 7 — Day-to-day operations

| Task | Command (on the VM) |
|---|---|
| Update server to latest GitHub code | `sudo bash /opt/desiakhaada/repo/deploy/oracle/update.sh` |
| Service status / logs | `systemctl status desiakhaada` · `journalctl -u desiakhaada -f` |
| Restart server | `sudo systemctl restart desiakhaada` |
| Health check | `curl https://YOUR-DOMAIN/health` |
| Change limits/origins | edit `/etc/desiakhaada.env`, then `sudo systemctl restart desiakhaada` |

Notes:

- The VM and systemd service survive reboots; Caddy renews certificates automatically.
- Oracle's Always Free tier is genuinely free but capacity can be scarce in some regions — if ARM capacity is unavailable, keep trying other hours/regions, or temporarily use the smallest x86 Always Free shape. Also keep the instance used (it is, while friends play) so it isn't treated as idle.
- Keep the VM's Ubuntu packages updated occasionally (`sudo apt update && sudo apt upgrade`) — the game server needs no other maintenance.

## Troubleshooting checklist

- **`/health` times out publicly but works via `curl http://127.0.0.1:8787/health` on the VM:** Oracle security list doesn't allow 80/443 yet, or DNS points at the wrong IP.
- **Certificate errors:** DNS not propagated, domain doesn't resolve to this VM, or port 80 blocked. Check `journalctl -u caddy -f`.
- **Game says “Online unavailable” / origin rejected:** `ALLOWED_ORIGINS` in `/etc/desiakhaada.env` must equal your GitHub Pages origin exactly.
- **Server down after reboot:** `systemctl status desiakhaada`; check `journalctl -u desiakhaada -b -1`.
