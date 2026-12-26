// DesiAkhaada client configuration.
// Local development talks to the Node multiplayer server on localhost
// (cd server && npm start). The public GitHub Pages build talks to the
// Render server below — replace the host with YOUR Render service URL
// (see deploy/render/README-RENDER.md). Free Render services sleep after
// 15 idle minutes and wake in ~1 minute on the next connection; the
// client retries automatically during wake-up.
// You can also override per-visit with ?server=wss://your-server.example
const params = new URLSearchParams(location.search);
const override = params.get('server');
const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
export const SERVER_URL = override || (isLocal ? 'ws://localhost:8787' : 'wss://desiakhaada-server.onrender.com');
export const GAME_TITLE = 'DesiAkhaada';
