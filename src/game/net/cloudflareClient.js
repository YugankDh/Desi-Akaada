/**
 * DesiAkhaada online client for the Cloudflare backend
 * (multiplayer-server/: Worker + Durable Object rooms, protocol v1).
 *
 * Hybrid model:
 * - Your own fighter is simulated locally by the existing combat system
 *   (seat mode 'p1') — movement is predicted with zero input lag.
 * - Every 1/15s each client relays its own fighter's 11 ragdoll body
 *   transforms (+ status flags) as one compact binary frame. The room
 *   Durable Object stamps the seat and broadcasts to the room.
 * - Remote fighters are posed from an interpolation buffer (~120ms
 *   playout delay) exactly like the dedicated-server puppets.
 * - Bot slots are simulated by the host's client and relayed the same way
 *   (host frames carry the bot seat in byte 6's high bits; see README).
 * - The DO owns lobby/rounds/scores and validates elimination claims
 *   against relayed height; this client only claims its own elimination
 *   (or bot-seat eliminations when it is the relaying host).
 *
 * Interface mirrors the Node dedicated-server client (onlineClient.js):
 * main.js wiring + onlineLobby.js work unchanged.
 */
import { BODY_ORDER } from './snapshotCodec.js';
import { SERVER_URL } from '../../config.js';

export const ROSTER_META = [
  { name: 'CHAI WALA', color: '#d92638' },
  { name: 'KBC WALA', color: '#ff9f1c' },
  { name: 'DHAI KILO KA HAATH', color: '#00a896' },
  { name: 'CHAMPAK CHACHA', color: '#6c5ce7' },
  { name: 'PATHAAN', color: '#c9a24b' },
];

const STATE_KIND = 0x10;
const STATE_INTERVAL_SEC = 1 / 15; // ~15 Hz relay (lower this to save free-tier quota)
const INTERP_DELAY_SEC = 0.12;
const ZERO_INPUT = Object.freeze({
  moveX: 0, moveZ: 0, jump: false, punch: false, grab: false, grabHeld: false, special: false,
});
const FLAG_ELIMINATED = 1;
const FLAG_STUNNED = 2;
const FLAG_PUNCHING = 4;
const FLAG_FALLING = 8;
const FLAG_SPECIAL_READY = 16;
const FLAG_GRABBING = 32;
const FLAG_GRABBED = 64;

function makeSessionId() {
  try {
    let s = sessionStorage.getItem('gb-session');
    if (!s) {
      s = (globalThis.crypto?.randomUUID?.() || `s-${Date.now()}-${Math.random()}`);
      sessionStorage.setItem('gb-session', s);
    }
    return s;
  } catch {
    return `s-${Date.now()}-${Math.random()}`;
  }
}
function lerp(a, b, t) { return a + (b - a) * t; }
function clampI16(v) {
  v = Math.round(v);
  return v < -32767 ? -32767 : v > 32767 ? 32767 : v;
}

// ---- compact binary ragdoll-state frames (see multiplayer-server/README.md)
export function packStateFrame({ seq, status, bodiesByName, describeSeat }) {
  // Client -> DO: 161 bytes [kind][seq u16][flags][grabbedBy][grabbingWhom][escape|botSeat<<7][bodies 11x14B i16]
  const buf = new ArrayBuffer(161);
  const view = new DataView(buf);
  const u8 = new Uint8Array(buf);
  u8[0] = STATE_KIND;
  view.setUint16(1, seq & 0xffff, true);
  let flags = 0;
  if (status?.eliminated) flags |= FLAG_ELIMINATED;
  if (status?.stunned) flags |= FLAG_STUNNED;
  if (status?.punching) flags |= FLAG_PUNCHING;
  if (status?.isFalling) flags |= FLAG_FALLING;
  if (status?.specialReady) flags |= FLAG_SPECIAL_READY;
  if (status?.grabbing) flags |= FLAG_GRABBING;
  if (status?.grabbed) flags |= FLAG_GRABBED;
  u8[3] = flags;
  u8[4] = (status?.grabbedByWhom ?? -1) & 0xff;
  u8[5] = (status?.grabbingWhom ?? -1) & 0xff;
  const escape = Math.max(0, Math.min(127, Math.round(status?.escapeProgress || 0)));
  u8[6] = describeSeat != null ? (0x80 | (describeSeat & 0x7f)) : escape;
  let off = 7;
  for (const name of BODY_ORDER) {
    const body = bodiesByName?.[name];
    const t = body?.translation?.() || { x: 0, y: -100, z: 0 };
    const q = body?.rotation?.() || { x: 0, y: 0, z: 0, w: 1 };
    view.setInt16(off, clampI16(t.x * 100), true);
    view.setInt16(off + 2, clampI16(t.y * 100), true);
    view.setInt16(off + 4, clampI16(t.z * 100), true);
    view.setInt16(off + 6, clampI16(q.x * 32767), true);
    view.setInt16(off + 8, clampI16(q.y * 32767), true);
    view.setInt16(off + 10, clampI16(q.z * 32767), true);
    view.setInt16(off + 12, clampI16(q.w * 32767), true);
    off += 14;
  }
  return buf;
}

export function unpackServerFrame(data) {
  // DO -> client: 162 bytes [kind][seat][seq u16][flags][grabbedBy][grabbingWhom][escape][bodies]
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (u8.length !== 162 || u8[0] !== STATE_KIND) return null;
  const view = new DataView(u8.buffer, u8.byteOffset, u8.length);
  const bodies = new Array(77);
  let off = 8;
  for (let b = 0; b < 11; b++) {
    const i = b * 7;
    bodies[i] = view.getInt16(off, true) / 100;
    bodies[i + 1] = view.getInt16(off + 2, true) / 100;
    bodies[i + 2] = view.getInt16(off + 4, true) / 100;
    bodies[i + 3] = view.getInt16(off + 6, true) / 32767;
    bodies[i + 4] = view.getInt16(off + 8, true) / 32767;
    bodies[i + 5] = view.getInt16(off + 10, true) / 32767;
    bodies[i + 6] = view.getInt16(off + 12, true) / 32767;
    off += 14;
  }
  return {
    seat: u8[1],
    seq: view.getUint16(2, true),
    flags: u8[4],
    grabbedBy: (u8[5] << 24) >> 24,
    grabbingWhom: (u8[6] << 24) >> 24,
    escape: u8[7],
    bodies,
  };
}

export function createCloudflareClient({ sceneManager, lobbyUi, getArenaId, onEventToast, onNotify, hudSetStatus, onMatchEnd }) {
  const client = {
    sceneManager, lobbyUi, getArenaId, onEventToast, onNotify, hudSetStatus, onMatchEnd,
    session: makeSessionId(),
    socket: null,
    connState: 'offline',
    reconnectAttempt: 0,
    reconnectTimer: null,
    view: 'closed', // closed|menu|lobby
    error: '',
    room: null,
    youSeat: -1,
    role: null, // null|'host'|'remote' (host = bot-relay duty holder)
    pendingCreate: false,
    pendingJoinCode: null,
    joinCode: null,

    // match/relay state
    matchInfo: null, // {hostSeat, botSeats, arena, round, scores}
    serverPhase: 'fighting',
    deadSeats: new Set(),
    stateSeq: [0, 0, 0, 0, 0],
    sendAcc: 1,
    buffers: new Map(), // seat -> [{arr, bodies, flags, grabbedBy, grabbingWhom, escape}]
    lastFlags: [0, 0, 0, 0, 0],
    lastGrab: Array.from({ length: 5 }, () => ({ grabbedBy: -1, grabbingWhom: -1, escape: 0 })),
    elimClaimed: new Set(),
    pendingEnter: null,
    awaitingState: true,

    combat() { return this.sceneManager?.getCombatSystem?.() || null; },
    isHost() { return !!(this.room && this.youSeat >= 0 && this.room.hostSeat === this.youSeat); },
    botDuty() { return !!this.matchInfo && this.youSeat === this.matchInfo.hostSeat && this.matchInfo.botSeats.length > 0; },

    getUiState() {
      return {
        view: this.view, connState: this.connState, error: this.error,
        room: this.room, youSeat: this.youSeat, isHost: this.isHost(), role: this.role,
      };
    },
    renderAll() {
      this.lobbyUi?.render(this.getUiState());
      this.updatePill();
    },
    updatePill() {
      let text = '', tone = this.connState;
      if (this.role) { text = `ONLINE · ${this.room?.code || ''} · ${this.isHost() ? 'HOST' : 'P' + (this.youSeat + 1)}`; tone = 'live'; }
      else if (this.connState === 'connecting') text = 'CONNECTING…';
      else if (this.connState === 'reconnecting') text = 'RECONNECTING…';
      else if (this.connState === 'online' && this.youSeat >= 0 && this.room) text = `ROOM ${this.room.code}`;
      else if (this.connState === 'error' || this.connState === 'superseded') text = 'ONLINE UNAVAILABLE';
      this.hudSetStatus?.(text, tone);
    },

    // ---- socket lifecycle ----------------------------------------------------
    wsUrl() {
      let base = String(SERVER_URL || '').replace(/\/$/, '');
      if (!/\/ws$/.test(base)) base += '/ws';
      const params = new URLSearchParams();
      if (this.pendingCreate) params.set('mode', 'create');
      else {
        const code = this.pendingJoinCode || this.joinCode || this.room?.code;
        if (code) params.set('code', code);
      }
      const qs = params.toString();
      return qs ? `${base}?${qs}` : base;
    },
    connect() {
      if (this.socket && (this.socket.readyState === 0 || this.socket.readyState === 1)) return;
      let s;
      try { s = new WebSocket(this.wsUrl()); } catch {
        this.connState = 'error';
        this.error = 'Could not connect to the multiplayer server.';
        this.renderAll();
        return;
      }
      this.socket = s;
      try { s.binaryType = 'arraybuffer'; } catch { }
      this.connState = 'connecting';
      s.addEventListener('open', () => {
        if (this.socket !== s) return;
        this.reconnectAttempt = 0;
        this.connState = 'online';
        this.error = '';
        try { s.send(JSON.stringify({ t: 'hello', v: 1, session: this.session })); } catch { }
        if (this.pendingCreate) {
          this.sendJson({ t: 'create', name: this.pendingName || 'Player', arena: this.getArenaId?.() || 'rooftop' });
          this.pendingCreate = false;
        } else if (this.pendingJoinCode) {
          this.sendJson({ t: 'join', code: this.pendingJoinCode, name: this.pendingName || 'Player' });
          this.pendingJoinCode = null;
        } else if (this.youSeat >= 0 && (this.room?.code || this.joinCode)) {
          // Reconnect into a room we already belong to: re-join by session
          // so the DO rebinds our seat (and resyncs a running match).
          this.sendJson({ t: 'join', code: this.room?.code || this.joinCode, name: this.pendingName || 'Player' });
        }
        this.renderAll();
      });
      s.addEventListener('message', (e) => {
        if (this.socket === s) this.onMessage(e?.data);
      });
      s.addEventListener('close', (e) => this.onSocketClose(s, e));
      this.renderAll();
    },
    scheduleReconnect(ms) {
      if (this.reconnectTimer) return;
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.connect();
      }, ms);
    },
    onSocketClose(s, ev) {
      if (this.socket === s) this.socket = null;
      const code = ev?.code || 0;
      if (code === 4409) {
        this.connState = 'superseded';
        this.error = 'This online session was taken over by another tab or window.';
      } else if (code === 4403) {
        this.connState = 'error';
        this.error = 'The multiplayer server connection was rejected.';
      } else if (code === 4429) {
        const m = /(\d+)/.exec(ev?.reason || '');
        const waitMs = m ? Math.min(parseInt(m[1], 10) * 1000, 120000) : 30000;
        this.connState = 'reconnecting';
        this.scheduleReconnect(waitMs);
      } else {
        this.connState = 'reconnecting';
        this.reconnectAttempt++;
        const backoff = Math.min(20000, 800 * Math.pow(2, Math.min(this.reconnectAttempt, 5))) + Math.random() * 500;
        this.scheduleReconnect(backoff);
      }
      this.renderAll();
    },
    socketOpen() { return !!this.socket && this.socket.readyState === 1; },
    sendJson(obj) {
      if (!this.socketOpen()) return false;
      try { this.socket.send(JSON.stringify(obj)); return true; } catch { return false; }
    },
    sendBinary(buf) {
      if (!this.socketOpen()) return false;
      try { this.socket.send(buf); return true; } catch { return false; }
    },
    async ensureOpen() {
      // A free-tier room may be hibernating; the first connection wakes it.
      // Retry for up to ~90s so the first tap simply waits, then works.
      const deadline = Date.now() + 90000;
      for (;;) {
        this.connect();
        if (this.socketOpen()) return true;
        const s = this.socket;
        if (s) {
          await new Promise((resolve) => {
            let done = false;
            const finish = () => { if (!done) { done = true; resolve(); } };
            s.addEventListener('open', finish, { once: true });
            s.addEventListener('error', finish, { once: true });
            s.addEventListener('close', finish, { once: true });
            setTimeout(finish, 10000);
          });
          if (this.socketOpen()) return true;
        }
        if (Date.now() >= deadline) break;
        this.connState = 'connecting';
        this.error = '';
        this.renderAll();
        await new Promise((r) => setTimeout(r, 1500));
      }
      this.connState = 'error';
      this.error = 'Could not connect to the multiplayer server. Check your connection and try again.';
      this.renderAll();
      return false;
    },

    // ---- UI actions ------------------------------------------------------------
    openMenu() {
      this.view = (this.youSeat >= 0 && this.room) ? 'lobby' : 'menu';
      this.error = this.error || '';
      this.connect();
      this.renderAll();
    },
    closeUi() {
      this.view = 'closed';
      this.renderAll();
    },
    async createRoom(name) {
      try { localStorage.setItem('gb-name', name || ''); } catch { }
      if (this.youSeat >= 0 && this.room) {
        this.error = 'Leave your current room first.';
        this.renderAll();
        return;
      }
      this.pendingName = name || 'Player';
      this.pendingCreate = true;
      this.joinCode = null;
      this.view = 'lobby';
      if (!(await this.ensureOpen())) { this.pendingCreate = false; return; }
      // Socket was already open before pendingCreate was set (the open
      // handler only sends create for sockets that connect afterwards):
      if (this.pendingCreate) {
        this.pendingCreate = false;
        this.sendJson({ t: 'create', name: this.pendingName || 'Player', arena: this.getArenaId?.() || 'rooftop' });
      }
      this.renderAll();
    },
    async joinRoom(code, name) {
      try { localStorage.setItem('gb-name', name || ''); } catch { }
      const norm = String(code || '').trim().toUpperCase().replace(/[^A-Z2-9]/g, '');
      if (norm.length !== 6) {
        this.error = 'Enter the 6-character room code.';
        this.view = 'menu';
        this.renderAll();
        return;
      }
      if (this.youSeat >= 0 && this.room && this.room.code !== norm) {
        this.error = 'Leave your current room first.';
        this.renderAll();
        return;
      }
      this.pendingName = name || 'Player';
      this.joinCode = norm;
      this.pendingJoinCode = norm;
      this.view = 'lobby';
      // The code must be in the upgrade URL for DO routing: reconnect.
      if (this.socket && !this.room) {
        try { this.socket.close(); } catch { }
        this.socket = null;
      }
      if (!(await this.ensureOpen())) { this.pendingJoinCode = null; return; }
      this.renderAll();
    },
    selectSeat(seat) { this.sendJson({ t: 'select', seat }); },
    setReady(v) { this.sendJson({ t: 'ready', ready: !!v }); },
    startMatch() { this.sendJson({ t: 'start' }); },
    setBotsFill(v) { this.sendJson({ t: 'bots', v: !!v }); },
    endMatchHost() { this.sendJson({ t: 'endMatch' }); },
    hostRematch() { this.sendJson({ t: 'start' }); },
    leaveRoom() {
      if (this.role) this.exitMatch(true);
      this.sendJson({ t: 'leave' });
      this.room = null;
      this.youSeat = -1;
      this.joinCode = null;
      this.view = 'menu';
      try { sessionStorage.removeItem('gb-inroom'); sessionStorage.removeItem('gb-cf-room'); } catch { }
      this.renderAll();
    },

    // ---- incoming ---------------------------------------------------------------
    onMessage(data) {
      if (typeof data === 'string') {
        let msg;
        try { msg = JSON.parse(data); } catch { return; }
        this.onJson(msg);
      } else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
        this.onBinary(data);
      }
    },
    onJson(msg) {
      if (!msg || typeof msg.t !== 'string') return;
      switch (msg.t) {
        case 'hello':
          this.connState = 'online';
          this.renderAll();
          break;
        case 'room': {
          const prevStatus = this.room?.status;
          this.room = msg.room;
          if (msg.room?.youSeat != null) {
            this.youSeat = msg.room.youSeat;
            try {
              sessionStorage.setItem('gb-inroom', '1');
              sessionStorage.setItem('gb-cf-room', msg.room.code);
            } catch { }
            this.joinCode = msg.room.code;
            if (!this.role && this.view === 'menu') this.view = 'lobby';
          }
          this.error = '';
          if (msg.room?.arena && this.getArenaId?.() !== msg.room.arena && this.sceneManager?.setArena) {
            try { this.sceneManager.setArena(msg.room.arena); } catch { }
          }
          if (!this.role && msg.room?.status === 'playing') {
            // DO resync after reconnect: enter the running match.
            this.pendingEnter = { hostSeat: msg.room.hostSeat, botSeats: [], arena: msg.room.arena, round: msg.room.round, scores: msg.room.scores };
          } else if (this.role && msg.room?.status === 'lobby' && prevStatus === 'playing') {
            this.exitMatch(false);
          }
          // Host may have migrated: bot-relay duty can change mid-match.
          if (this.role && this.matchInfo && msg.room) {
            const wasDuty = this.botDuty();
            this.matchInfo.hostSeat = msg.room.hostSeat;
            if (this.botDuty() !== wasDuty) this.applyModes();
          }
          this.renderAll();
          break;
        }
        case 'matchStarted':
          this.enterMatchFromServer(msg);
          break;
        case 'elim':
          this.deadSeats.add(msg.seat);
          if (Array.isArray(msg.alive)) {
            this.lastFlags[msg.seat] = this.lastFlags[msg.seat] | FLAG_ELIMINATED;
          }
          this.onEventToast?.({ type: 'eliminated', victim: msg.seat, attacker: -1 });
          break;
        case 'roundEnd':
          this.serverPhase = 'roundEnd';
          if (this.matchInfo) {
            this.matchInfo.scores = msg.scores || this.matchInfo.scores;
            this.matchInfo.round = msg.round;
          }
          this.onEventToast?.({ type: 'round_end', winner: msg.winnerSeat ?? null });
          break;
        case 'matchEnd': {
          this.serverPhase = 'matchEnd';
          const info = this.matchInfo || {};
          this.onEventToast?.({ type: 'match_end', winner: msg.winnerSeat });
          this.onMatchEnd?.({
            winnerSeat: msg.winnerSeat,
            scores: msg.scores || info.scores || [0, 0, 0, 0, 0],
            rankings: msg.rankings || [],
            hostSeat: info.hostSeat ?? this.room?.hostSeat ?? -1,
            botSeats: info.botSeats || [],
          });
          this.exitMatch(false);
          break;
        }
        case 'matchEnded':
          if (this.role) this.exitMatch(false);
          this.onNotify?.('Match ended — back to the lobby.');
          break;
        case 'playerLeft':
          this.onNotify?.(`Player ${msg.seat + 1} left the room.`);
          break;
        case 'roomClosed':
          this.room = null;
          this.youSeat = -1;
          this.joinCode = null;
          if (this.role) this.exitMatch(true);
          if (this.view !== 'closed') this.view = 'menu';
          try { sessionStorage.removeItem('gb-inroom'); sessionStorage.removeItem('gb-cf-room'); } catch { }
          this.error = 'That room has closed.';
          this.renderAll();
          break;
        case 'error': {
          const fatal = ['NO_ROOM', 'FULL', 'STARTED', 'BAD_CODE', 'ROOM_EXISTS'].includes(msg.code);
          this.error = msg.message || 'Something went wrong.';
          if (fatal) {
            this.pendingCreate = false;
            this.pendingJoinCode = null;
            if (!this.role) this.view = this.room ? 'lobby' : 'menu';
          }
          this.renderAll();
          break;
        }
        case 'pong':
          break;
        default:
          break;
      }
    },
    onBinary(data) {
      const dec = unpackServerFrame(data);
      if (!dec) return;
      if (dec.seat === this.youSeat && !this.botDuty()) return; // never drive ourselves
      if (this.botDuty() && this.matchInfo?.botSeats.includes(dec.seat)) return; // we simulate bots
      let buf = this.buffers.get(dec.seat);
      if (!buf) { buf = []; this.buffers.set(dec.seat, buf); }
      buf.push({ arr: performance.now() / 1000, ...dec });
      while (buf.length > 14) buf.shift();
    },

    // ---- match enter/exit ---------------------------------------------------------
    enterMatchFromServer(msg) {
      const combat = this.combat();
      if (!combat) { this.pendingEnter = msg; return; }
      this.pendingEnter = null;
      this.matchInfo = {
        hostSeat: msg.hostSeat ?? -1,
        botSeats: Array.isArray(msg.botSeats) ? msg.botSeats : [],
        arena: msg.arena || this.room?.arena,
        round: msg.round || 1,
        scores: msg.scores || [0, 0, 0, 0, 0],
      };
      this.role = this.youSeat === this.matchInfo.hostSeat ? 'host' : 'remote';
      this.serverPhase = 'fighting';
      this.deadSeats.clear();
      this.elimClaimed.clear();
      this.buffers.clear();
      this.lastFlags = [0, 0, 0, 0, 0];
      this.awaitingState = true;
      this.sendAcc = 1;
      if (msg.arena && this.getArenaId?.() !== msg.arena && this.sceneManager?.setArena) {
        try { this.sceneManager.setArena(msg.arena); } catch { }
      }
      const audio = this.sceneManager?.getAudioManager?.();
      audio?.handleCombatEvent({ type: 'reset' });
      this.sceneManager?.setOnlineMode?.({ role: this.role, seat: this.youSeat });
      this.sceneManager?.setRemoteStatusProvider?.(() => this.buildPuppetStatus());
      try { this.sceneManager?.resetArena?.({ countdown: true }); } catch { }
      this.applyModes();
      this.view = 'closed';
      this.renderAll();
    },
    applyModes() {
      const combat = this.combat();
      if (!combat || !this.matchInfo) return;
      const modes = new Array(5).fill('off');
      if (this.youSeat >= 0) modes[this.youSeat] = 'p1';
      const duty = this.botDuty();
      for (let s = 0; s < 5; s++) {
        if (s === this.youSeat) continue;
        if (this.matchInfo.botSeats.includes(s)) modes[s] = duty ? 'bot' : 'remote';
        else if (this.room?.seats?.[s]?.claimed) modes[s] = 'remote';
      }
      combat.setControlModes?.(modes, () => ZERO_INPUT);
    },
    exitMatch(afterLeave) {
      const wasRole = this.role;
      this.role = null;
      this.pendingEnter = null;
      this.matchInfo = null;
      this.sceneManager?.setOnlineMode?.(null);
      this.sceneManager?.setRemoteStatusProvider?.(null);
      const combat = this.combat();
      combat?.setControlModes?.(null, null);
      combat?.setRemoteProjectiles?.([]);
      this.buffers.clear();
      this.deadSeats.clear();
      const audio = this.sceneManager?.getAudioManager?.();
      audio?.handleCombatEvent({ type: 'reset' });
      if (wasRole && combat) {
        try { combat.resetAll(); } catch { }
        try { this.sceneManager?.getArena?.()?.resetInteractives?.(); } catch { }
      }
      this.view = afterLeave ? 'menu' : (this.room ? 'lobby' : 'menu');
      this.renderAll();
    },

    // ---- per-frame ------------------------------------------------------------------
    frame(dt) {
      if (this.pendingEnter && this.combat()) {
        const msg = this.pendingEnter;
        this.enterMatchFromServer(msg);
      }
      if (!this.role) return;
      const combat = this.combat();
      const ragdolls = this.sceneManager?.getRagdolls?.();
      if (!combat || !ragdolls?.length) return;

      // Send own (+bot) state at the relay rate.
      this.sendAcc += dt || 0;
      if (this.sendAcc >= STATE_INTERVAL_SEC) {
        this.sendAcc = 0;
        const status = combat.getStatus();
        this.sendSeatState(this.youSeat, ragdolls[this.youSeat], status[this.youSeat], null);
        if (this.botDuty()) {
          for (const bs of this.matchInfo.botSeats) {
            this.sendSeatState(bs, ragdolls[bs], status[bs], bs);
          }
        }
        // Elimination claims: own fall (local flag fires at the real kill
        // plane; the DO re-validates against our relayed height), and
        // bot falls when we are the relaying host.
        if (status[this.youSeat]?.eliminated && !this.elimClaimed.has(this.youSeat)) {
          this.elimClaimed.add(this.youSeat);
          this.sendJson({ t: 'elim', seat: this.youSeat });
        }
        if (this.botDuty()) {
          for (const bs of this.matchInfo.botSeats) {
            if (status[bs]?.eliminated && !this.elimClaimed.has(bs)) {
              this.elimClaimed.add(bs);
              this.sendJson({ t: 'elim', seat: bs });
            }
          }
        }
      }
      this.applyPuppets();
    },
    sendSeatState(seat, rag, statusEntry, describeSeat) {
      if (!rag || seat < 0) return;
      this.stateSeq[seat] = (this.stateSeq[seat] + 1) & 0xffff;
      const buf = packStateFrame({
        seq: this.stateSeq[seat],
        status: statusEntry,
        bodiesByName: rag.bodies,
        describeSeat,
      });
      this.sendBinary(buf);
    },
    applyPuppets() {
      const ragdolls = this.sceneManager?.getRagdolls?.();
      if (!ragdolls?.length) return;
      const renderAt = performance.now() / 1000 - INTERP_DELAY_SEC;
      for (const [seat, buf] of this.buffers) {
        if (seat === this.youSeat) continue;
        if (this.botDuty() && this.matchInfo?.botSeats.includes(seat)) continue;
        if (this.deadSeats.has(seat)) continue;
        const rag = ragdolls[seat];
        if (!rag || !buf.length) continue;
        // Bracketing samples; newest-sample hold when starved.
        let a = buf[0], b = null;
        for (let i = buf.length - 1; i >= 0; i--) {
          if (buf[i].arr <= renderAt) { a = buf[i]; b = buf[i + 1] || null; break; }
          a = buf[i];
        }
        const span = b ? Math.max(b.arr - a.arr, 1e-4) : 0;
        const alpha = b ? Math.max(0, Math.min(1, (renderAt - a.arr) / span)) : 0;
        this.lastFlags[seat] = (b && alpha >= 0.5 ? b : a).flags;
        const src = b && alpha >= 0.5 ? b : a;
        this.lastGrab[seat] = { grabbedBy: src.grabbedBy, grabbingWhom: src.grabbingWhom, escape: src.escape };
        for (let bi = 0; bi < BODY_ORDER.length; bi++) {
          const body = rag.bodies[BODY_ORDER[bi]];
          if (!body) continue;
          const i = bi * 7;
          const x = lerp(a.bodies[i], (b || a).bodies[i], alpha);
          const y = lerp(a.bodies[i + 1], (b || a).bodies[i + 1], alpha);
          const z = lerp(a.bodies[i + 2], (b || a).bodies[i + 2], alpha);
          let qx = lerp(a.bodies[i + 3], (b || a).bodies[i + 3], alpha);
          let qy = lerp(a.bodies[i + 4], (b || a).bodies[i + 4], alpha);
          let qz = lerp(a.bodies[i + 5], (b || a).bodies[i + 5], alpha);
          let qw = lerp(a.bodies[i + 6], (b || a).bodies[i + 6], alpha);
          const fb = (b || a).bodies;
          if (a.bodies[i + 3] * fb[i + 3] + a.bodies[i + 4] * fb[i + 4] + a.bodies[i + 5] * fb[i + 5] + a.bodies[i + 6] * fb[i + 6] < 0) {
            qx = lerp(a.bodies[i + 3], -fb[i + 3], alpha);
            qy = lerp(a.bodies[i + 4], -fb[i + 4], alpha);
            qz = lerp(a.bodies[i + 5], -fb[i + 5], alpha);
            qw = lerp(a.bodies[i + 6], -fb[i + 6], alpha);
          }
          const n = Math.hypot(qx, qy, qz, qw) || 1;
          body.setTranslation({ x, y, z }, true);
          body.setRotation({ x: qx / n, y: qy / n, z: qz / n, w: qw / n }, true);
        }
        this.awaitingState = false;
      }
    },
    buildPuppetStatus() {
      const combat = this.combat();
      const base = combat?.getStatus?.() || [];
      const scores = this.matchInfo?.scores || this.room?.scores || null;
      return base.map((entry, i) => {
        const isMine = i === this.youSeat;
        const isMyBot = this.botDuty() && this.matchInfo?.botSeats.includes(i);
        if (isMine || isMyBot) {
          return {
            ...entry,
            wins: scores?.[i] ?? entry.wins,
            phase: this.serverPhase === 'roundEnd' ? 'roundEnd' : entry.phase,
            round: this.matchInfo?.round || entry.round,
          };
        }
        const flags = this.lastFlags[i] || 0;
        const grab = this.lastGrab[i] || { grabbedBy: -1, grabbingWhom: -1, escape: 0 };
        return {
          ...entry,
          eliminated: !!(flags & FLAG_ELIMINATED) || this.deadSeats.has(i),
          stunned: !!(flags & FLAG_STUNNED),
          punching: !!(flags & FLAG_PUNCHING),
          isFalling: !!(flags & FLAG_FALLING),
          grabbing: !!(flags & FLAG_GRABBING),
          grabbed: !!(flags & FLAG_GRABBED),
          grabbingWhom: grab.grabbingWhom >= 0 ? grab.grabbingWhom : null,
          grabbedByWhom: grab.grabbedBy >= 0 ? grab.grabbedBy : null,
          escapeProgress: grab.escape || 0,
          specialReady: !!(flags & FLAG_SPECIAL_READY),
          wins: scores?.[i] ?? entry.wins,
          phase: this.serverPhase === 'roundEnd' ? 'roundEnd' : 'fighting',
          round: this.matchInfo?.round || entry.round,
          phaseTimer: entry.phaseTimer,
        };
      });
    },

    getDebugState() {
      return {
        role: this.role, youSeat: this.youSeat, connState: this.connState,
        roomCode: this.room?.code || null, roomStatus: this.room?.status || null,
        botSeats: this.matchInfo?.botSeats || [],
        botDuty: this.botDuty(),
        bufferedSeats: [...this.buffers.keys()],
        deadSeats: [...this.deadSeats],
      };
    },
  };

  // Returning from a reload with a live session: reconnect + rebind.
  try {
    if (sessionStorage.getItem('gb-inroom') === '1') {
      client.joinCode = sessionStorage.getItem('gb-cf-room') || null;
      client.view = 'lobby';
      setTimeout(() => client.connect(), 300);
    }
  } catch { }

  return client;
}
