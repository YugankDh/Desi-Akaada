/**
 * DesiAkhaada dedicated multiplayer server.
 *
 * - Authoritative for rooms/seats/ready/start and for the simulation itself:
 *   each playing room gets a private headless Rapier match (see matchSim.js)
 *   stepped at 60 Hz on THIS server. No player's device simulates.
 * - Clients send lobby JSON + packed binary inputs (6 bytes, see the shared
 *   snapshotCodec). The server stamps each input with the sender's seat,
 *   steps the match, and broadcasts binary snapshots (30 Hz) + combat events.
 * - HTTP: GET /health only (health check / wake-up ping for the host).
 *
 * Environment:
 *   PORT              listen port (host sets this — Render does automatically;
 *                     8787 locally and in the optional Oracle setup)
 *   ALLOWED_ORIGINS   comma-separated browser origins allowed to connect
 *                     (default: localhost + *.github.io). Set this to your
 *                     GitHub Pages origin in production.
 *   MAX_ROOMS         max simultaneous rooms (default 100)
 *   MAX_MATCHES       max simultaneous running matches (default 20)
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { createMatchSim } from './matchSim.js';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_ROOMS = Math.max(1, Number(process.env.MAX_ROOMS || 100));
const MAX_MATCHES = Math.max(1, Number(process.env.MAX_MATCHES || 20));
const EMPTY_GRACE_MS = 120000;
const ARENAS = new Set(['rooftop', 'wedding', 'railway', 'bazaar']);
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',').map((s) => s.trim()).filter(Boolean);

const rooms = new Map(); // code -> room
const sessions = new Map(); // sessionKey -> {code, seat}
let nextJoinSeqGlobal = 1;

function blankSeat(seat) {
  return {
    seat, claimed: false, present: false, ready: false,
    name: '', isHost: false, sessionKey: null, joinedSeq: 0, lastSeen: 0, ws: null,
  };
}
function newRoom(code, arena) {
  return {
    code,
    arena: ARENAS.has(arena) ? arena : 'rooftop',
    botsFill: true,
    status: 'lobby', // lobby | playing
    hostSeat: 0,
    matchSeq: 0,
    nextJoinSeq: 1,
    createdAt: Date.now(),
    seats: [0, 1, 2, 3, 4].map(blankSeat),
    match: null,
  };
}
function sessionKeyOf(session) {
  return crypto.createHash('sha256').update(String(session)).digest('hex').slice(0, 32);
}
function validSession(v) {
  return typeof v === 'string' && v.length >= 8 && v.length <= 128;
}
function sanitizeName(v) {
  let s = typeof v === 'string' ? v : '';
  s = s.replace(/[<>"'&`]/g, '').replace(/[\u0000-\u001f\u007f]/g, '');
  s = s.trim().slice(0, 12);
  return s || 'Player';
}
function genCode() {
  let c = '';
  while (c.length < 6) c += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return c;
}
function claimedSeats(room) {
  return room.seats.filter((s) => s.claimed);
}
function publicView(room, youSeat = -1, note) {
  const view = {
    t: 'lobby',
    code: room.code,
    arena: room.arena,
    botsFill: room.botsFill,
    status: room.status === 'playing' ? 'playing' : 'lobby',
    matchSeq: room.matchSeq,
    hostSeat: room.hostSeat,
    youSeat,
    seats: room.seats.map((s) => ({
      seat: s.seat,
      claimed: s.claimed,
      present: s.present,
      ready: s.ready,
      name: s.name || '',
      isHost: s.seat === room.hostSeat && s.claimed,
    })),
  };
  if (note) view.note = note;
  return view;
}
function sendJson(ws, obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify(obj)); } catch { /* client gone */ }
  }
}
function sendErr(ws, msg) {
  sendJson(ws, { t: 'error', msg });
}
function broadcastLobby(room, note) {
  for (const seat of room.seats) {
    if (seat.claimed && seat.ws) sendJson(seat.ws, publicView(room, seat.seat, note));
  }
}
function broadcastBinary(room, buf) {
  for (const seat of room.seats) {
    if (seat.claimed && seat.ws && seat.ws.readyState === WebSocket.OPEN) {
      try { seat.ws.send(buf); } catch { /* client gone */ }
    }
  }
}
function rateOk(ws, bucket, limit, windowMs) {
  const now = Date.now();
  const rec = ws[bucket];
  if (!rec || now - rec.t0 > windowMs) { ws[bucket] = { n: 1, t0: now }; return true; }
  rec.n++;
  return rec.n <= limit;
}
function bindClient(ws, room, seatIdx, key) {
  const seat = room.seats[seatIdx];
  // Same session in another tab: the newest connection wins (4409 = superseded).
  if (seat.ws && seat.ws !== ws) {
    try { seat.ws.close(4409, 'duplicate session'); } catch { /* noop */ }
  }
  seat.ws = ws;
  seat.sessionKey = key;
  seat.present = true;
  seat.lastSeen = Date.now();
  sessions.set(key, { code: room.code, seat: seatIdx });
  ws._binding = { code: room.code, seat: seatIdx, key };
}
function unbindClient(ws) {
  const b = ws._binding;
  ws._binding = null;
  if (!b) return null;
  const room = rooms.get(b.code);
  if (!room) return null;
  const seat = room.seats[b.seat];
  if (!seat || seat.ws !== ws) return null; // superseded by a newer connection for same session
  seat.ws = null;
  seat.present = false;
  seat.lastSeen = Date.now();
  return { room, seatIdx: b.seat };
}
function migrateAdmin(room) {
  const claimed = claimedSeats(room).sort((a, b2) => a.joinedSeq - b2.joinedSeq);
  if (!claimed.length) { room.hostSeat = -1; return false; }
  const current = room.seats[room.hostSeat];
  if (current?.claimed && current.present) return false;
  const pick = claimed.find((s) => s.present) || claimed[0];
  if (pick.seat === room.hostSeat) return false;
  room.hostSeat = pick.seat;
  return true;
}
function stopMatch(room) {
  if (room.match) {
    try { room.match.dispose(); } catch { /* noop */ }
    room.match = null;
  }
}
function deleteRoom(room) {
  stopMatch(room);
  for (const seat of room.seats) {
    if (seat.sessionKey && sessions.get(seat.sessionKey)?.code === room.code) {
      sessions.delete(seat.sessionKey);
    }
  }
  rooms.delete(room.code);
}
function afterSeatDeparture(room, wasAdmin) {
  if (!claimedSeats(room).length) { deleteRoom(room); return; }
  // The dedicated server keeps simulating even if the lobby admin leaves.
  const migrated = wasAdmin ? migrateAdmin(room) : false;
  broadcastLobby(room, migrated ? 'hostChanged' : undefined);
}
function activeMatchCount() {
  let n = 0;
  for (const room of rooms.values()) if (room.status === 'playing') n++;
  return n;
}
function cleanupStaleRooms() {
  const now = Date.now();
  for (const room of [...rooms.values()]) {
    if (!claimedSeats(room).length) { deleteRoom(room); continue; }
    const anyPresent = room.seats.some((s) => s.claimed && s.present);
    const lastActivity = Math.max(room.createdAt, ...room.seats.map((s) => s.lastSeen || 0));
    if (!anyPresent && now - lastActivity > EMPTY_GRACE_MS) deleteRoom(room);
  }
}
function originAllowed(origin) {
  if (!origin) return true; // non-browser clients (tests, bots)
  if (ALLOWED_ORIGINS.length) return ALLOWED_ORIGINS.includes(origin);
  try {
    const u = new URL(origin);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname.endsWith('.github.io');
  } catch {
    return false;
  }
}
function findSessionRoom(key) {
  const found = sessions.get(key);
  if (!found) return null;
  const room = rooms.get(found.code);
  if (!room || !room.seats[found.seat]?.claimed) return null;
  return { room, seat: found.seat };
}

function handleStart(ws, room, seatIdx) {
  if (seatIdx !== room.hostSeat) { sendErr(ws, 'only the lobby host can start the match'); return; }
  if (room.status !== 'lobby') { sendErr(ws, 'match already running'); return; }
  const ready = room.seats.filter((s) => s.claimed && s.present && s.ready).length;
  if (ready < 2) { sendErr(ws, 'need at least 2 ready players'); return; }
  if (activeMatchCount() >= MAX_MATCHES) { sendErr(ws, 'server is full — try again shortly'); return; }
  room.status = 'starting'; // internal only; publicView maps it to lobby until ready
  createMatchSim(room, (buf) => broadcastBinary(room, buf))
    .then((match) => {
      if (!rooms.has(room.code)) { match.dispose(); return; }
      room.match = match;
      room.status = 'playing';
      room.matchSeq++;
      broadcastLobby(room);
    })
    .catch((err) => {
      console.error('[match] failed to start room', room.code, err);
      room.status = 'lobby';
      broadcastBinary(room, Buffer.alloc(0)); // no-op safeguard, keeps ordering simple
      sendErr(ws, 'could not start the match on the server');
      broadcastLobby(room);
    });
}

function handleControl(ws, msg) {
  if (!msg || typeof msg.t !== 'string') return;
  if (!rateOk(ws, '_ctrlRate', 300, 10000)) return;

  if (msg.t === 'hello') {
    if (!validSession(msg.session)) { sendErr(ws, 'invalid session'); return; }
    const found = findSessionRoom(sessionKeyOf(msg.session));
    if (!found) { sendJson(ws, { t: 'noRoom' }); return; }
    bindClient(ws, found.room, found.seat, sessionKeyOf(msg.session));
    sendJson(ws, publicView(found.room, found.seat));
    if (found.room.status === 'playing' && found.room.match?.lastSnapshot) {
      try { ws.send(found.room.match.lastSnapshot); } catch { /* noop */ }
    }
    broadcastLobby(found.room);
    return;
  }

  if (msg.t === 'create') {
    if (ws._binding) { sendErr(ws, 'already in a room — leave it first'); return; }
    if (!validSession(msg.session)) { sendErr(ws, 'invalid session'); return; }
    cleanupStaleRooms();
    if (rooms.size >= MAX_ROOMS) { sendErr(ws, 'server is full right now'); return; }
    let code = '';
    for (let i = 0; i < 32; i++) {
      const c = genCode();
      if (!rooms.has(c)) { code = c; break; }
    }
    if (!code) { sendErr(ws, 'could not allocate a room code'); return; }
    const room = newRoom(code, msg.arena);
    rooms.set(code, room);
    const seat = room.seats[0];
    seat.claimed = true;
    seat.name = sanitizeName(msg.name);
    seat.joinedSeq = nextJoinSeqGlobal++;
    seat.lastSeen = Date.now();
    bindClient(ws, room, 0, sessionKeyOf(msg.session));
    sendJson(ws, publicView(room, 0));
    return;
  }

  if (msg.t === 'join') {
    if (ws._binding) { sendErr(ws, 'already in a room — leave it first'); return; }
    if (!validSession(msg.session)) { sendErr(ws, 'invalid session'); return; }
    const code = typeof msg.code === 'string' ? msg.code.toUpperCase().replace(/\s+/g, '') : '';
    if (!/^[A-Z2-9]{6}$/.test(code) || code.length !== 6) { sendErr(ws, 'invalid room code'); return; }
    const room = rooms.get(code);
    if (!room) { sendErr(ws, 'room not found'); return; }
    const key = sessionKeyOf(msg.session);
    const existing = findSessionRoom(key);
    if (existing) {
      if (existing.room !== room) { sendErr(ws, 'already in another room'); return; }
      bindClient(ws, room, existing.seat, key);
      sendJson(ws, publicView(room, existing.seat));
      broadcastLobby(room);
      return;
    }
    const seatIdx = room.seats.findIndex((s) => !s.claimed);
    if (seatIdx < 0) { sendErr(ws, 'room is full'); return; }
    const seat = room.seats[seatIdx];
    seat.claimed = true;
    seat.name = sanitizeName(msg.name);
    seat.joinedSeq = nextJoinSeqGlobal++;
    seat.lastSeen = Date.now();
    bindClient(ws, room, seatIdx, key);
    sendJson(ws, publicView(room, seatIdx));
    broadcastLobby(room);
    return;
  }

  const binding = ws._binding;
  if (!binding) return;
  const room = rooms.get(binding.code);
  if (!room) return;
  const seatIdx = binding.seat;
  const seat = room.seats[seatIdx];
  if (!seat?.claimed) return;
  seat.lastSeen = Date.now();

  if (msg.t === 'select') {
    if (room.status === 'playing') { sendErr(ws, 'character is locked while the match is running'); return; }
    const target = msg.seat;
    if (!Number.isInteger(target) || target < 0 || target > 4) { sendErr(ws, 'invalid character'); return; }
    if (target === seatIdx) return;
    if (room.seats[target].claimed) { sendErr(ws, 'character already taken'); return; }
    const moved = { ...seat, seat: target, ready: false };
    room.seats[target] = moved;
    room.seats[seatIdx] = blankSeat(seatIdx);
    if (room.hostSeat === seatIdx) room.hostSeat = target;
    sessions.set(binding.key, { code: room.code, seat: target });
    ws._binding = { ...binding, seat: target };
    sendJson(ws, { t: 'seat', seat: target });
    broadcastLobby(room);
  } else if (msg.t === 'ready') {
    seat.ready = !!msg.ready;
    broadcastLobby(room);
  } else if (msg.t === 'setBots') {
    if (seatIdx !== room.hostSeat) { sendErr(ws, 'only the lobby host can change this'); return; }
    room.botsFill = !!msg.v;
    room.match?.refreshModes(true);
    broadcastLobby(room);
  } else if (msg.t === 'start') {
    handleStart(ws, room, seatIdx);
  } else if (msg.t === 'endMatch') {
    if (seatIdx !== room.hostSeat) { sendErr(ws, 'only the lobby host can end the match'); return; }
    if (room.status !== 'playing' && room.status !== 'starting') return;
    stopMatch(room);
    room.status = 'lobby';
    if (!msg.keepReady) for (const s of room.seats) s.ready = false;
    broadcastLobby(room, msg.keepReady ? 'rematch' : 'ended');
  } else if (msg.t === 'snapReq') {
    if (room.status === 'playing' && room.match?.lastSnapshot) {
      try { ws.send(room.match.lastSnapshot); } catch { /* noop */ }
    }
  } else if (msg.t === 'leave') {
    const wasAdmin = seatIdx === room.hostSeat;
    room.seats[seatIdx] = blankSeat(seatIdx);
    if (sessions.get(binding.key)?.code === room.code) sessions.delete(binding.key);
    ws._binding = null;
    sendJson(ws, { t: 'left' });
    afterSeatDeparture(room, wasAdmin);
  }
}

function handleBinary(ws, data) {
  const binding = ws._binding;
  if (!binding) return;
  const room = rooms.get(binding.code);
  if (!room || room.status !== 'playing' || !room.match) return;
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (buf.length !== 6 || buf[0] !== 0x01) return; // client input frames only; snapshots/events are server-generated
  if (!rateOk(ws, '_binRate', 300, 1000)) return;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const seq = view.getUint16(1, true);
  const btns = buf[3];
  room.match.setInput(binding.seat, seq, {
    jump: !!(btns & 1),
    punch: !!(btns & 2),
    grab: !!(btns & 4),
    grabHeld: !!(btns & 8),
    special: !!(btns & 16),
    moveX: view.getInt8(4) / 127,
    moveZ: view.getInt8(5) / 127,
  });
  const seat = room.seats[binding.seat];
  if (seat) seat.lastSeen = Date.now();
}

const httpServer = http.createServer((req, res) => {
  if (req.url === '/health') {
    const body = JSON.stringify({
      ok: true,
      service: 'desiakhaada-server',
      rooms: rooms.size,
      playing: activeMatchCount(),
      time: new Date().toISOString(),
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(body);
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});

const wss = new WebSocketServer({ noServer: true });
httpServer.on('upgrade', (req, socket, head) => {
  if (!originAllowed(req.headers.origin)) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws) => {
  ws._binding = null;
  ws._alive = true;
  ws.on('pong', () => { ws._alive = true; });
  ws.on('message', (data, isBinary) => {
    try {
      if (isBinary) handleBinary(ws, data);
      else handleControl(ws, JSON.parse(data.toString('utf8')));
    } catch (err) {
      console.warn('[ws] handler error:', err?.message || err);
    }
  });
  ws.on('close', () => {
    const gone = unbindClient(ws);
    if (!gone) return;
    const { room, seatIdx } = gone;
    if (!rooms.has(room.code)) return;
    const wasAdmin = seatIdx === room.hostSeat;
    afterSeatDeparture(room, wasAdmin);
  });
  ws.on('error', () => { /* close handler does the cleanup */ });
});

// Liveness + stale-room sweep.
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    const sock = ws;
    if (sock._alive === false) { try { sock.terminate(); } catch { /* noop */ } continue; }
    sock._alive = false;
    try { sock.ping(); } catch { /* noop */ }
  }
  cleanupStaleRooms();
}, 20000);
heartbeat.unref?.();

function shutdown(signal) {
  console.log(`[server] ${signal} — shutting down`);
  clearInterval(heartbeat);
  for (const room of rooms.values()) stopMatch(room);
  rooms.clear();
  sessions.clear();
  try { wss.close(); } catch { /* noop */ }
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref?.();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

httpServer.listen(PORT, HOST, () => {
  console.log(`[server] DesiAkhaada dedicated server listening on ws://${HOST}:${PORT} (health: /health)`);
});
