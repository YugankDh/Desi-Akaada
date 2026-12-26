// DesiAkhaada client configuration.
// Local development talks to the Node server on localhost. The public
// GitHub Pages build talks to the Render free server below — replace
// the host with YOUR Render service URL (see deploy/render/README-RENDER.md).
// You can also override per-visit with ?server=wss://your-server.example
const params = new URLSearchParams(location.search);
const override = params.get('server');
const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
export const SERVER_URL = override || (isLocal ? 'ws://localhost:8787' : 'wss://desiakhaada-server.onrender.com');
export const GAME_TITLE = 'DesiAkhaada';
