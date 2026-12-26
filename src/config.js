// DesiAkhaada client configuration.
// Local development talks to the Node server on localhost. The public
// GitHub Pages build talks to the Oracle Cloud server below — replace
// the host with YOUR Oracle domain (see deploy/oracle/README-ORACLE.md).
// You can also override per-visit with ?server=wss://your-server.example
const params = new URLSearchParams(location.search);
const override = params.get('server');
const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
export const SERVER_URL = override || (isLocal ? 'ws://localhost:8787' : 'wss://desiakhaada.duckdns.org');
export const GAME_TITLE = 'DesiAkhaada';
