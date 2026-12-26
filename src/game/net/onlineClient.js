/**
 * Online multiplayer client (see src/NETWORKING.md for the architecture).
 *
 * - Session/lobby: talks JSON control messages to the room server
 *   (create/join/select/ready/start/leave). Server is authoritative for
 *   rooms, seats (characters) and host identity.
 * - Host role: runs the existing local simulation with per-seat control
 *   modes (own seat = local P1 input, remote seats = server-relayed inputs,
 *   empty seats = bots or parked), captures binary snapshots at 30 Hz and
 *   relays combat events. Combat is computed once, here on the host.
 * - Remote role: sends local P1 input frames, renders every fighter as a
 *   puppet from the host's snapshots through an adaptive arrival-time
 *   jitter buffer (~90-350 ms, tracks observed interval/jitter; timestamps
 *   are local-clock arrivals so host/guest wall-clock skew cannot cause
 *   rubber-banding), and plays the same audio/HUD events the host relays.
 */
import {
  BODY_ORDER, FLAG_ELIMINATED, FLAG_STUNNED, FLAG_PUNCHING, FLAG_FALLING,
  FLAG_SPECIAL_READY, FLAG_GRABBING, FLAG_GRABBED,
  CONTROL_OFF, CONTROL_HUMAN, CONTROL_BOT,
  encodeSnapshot, decodeSnapshot, encodeInput, decodeInputRelay,
  encodeEvent, decodeEvent,
} from './snapshotCodec.js';
import { SERVER_URL } from '../../config.js';

export const ROSTER_META = [
  { name: 'CHAI WALA', color: '#d92638' },
  { name: 'KBC WALA', color: '#ff9f1c' },
  { name: 'DHAI KILO KA HAATH', color: '#00a896' },
  { name: 'CHAMPAK CHACHA', color: '#6c5ce7' },
  { name: 'PATHAAN', color: '#c9a24b' },
];

const ZERO_INPUT = Object.freeze({
  moveX: 0, moveZ: 0, jump: false, punch: false, grab: false, grabHeld: false, special: false,
});
const SNAPSHOT_INTERVAL_SEC = 1 / 30;
const INTERP_MIN_DELAY_SEC = 0.09;
const INTERP_MAX_DELAY_SEC = 0.35;
const INTERP_DEFAULT_DELAY_SEC = 0.12;
const EXTRAPOLATE_MAX_SEC = 0.06;
const TAKEOVER_GRACE_MS = 6000;
const REMOTE_INPUT_STALE_MS = 400;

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

export function createOnlineClient({ sceneManager, lobbyUi, getArenaId, onEventToast, onNotify, hudSetStatus }) {
  const client = {
    sceneManager, lobbyUi, getArenaId, onEventToast, onNotify, hudSetStatus,
    session: makeSessionId(),
    socket: null,
    connState: 'offline', // offline|connecting|online|reconnecting|error|superseded
    reconnectAttempt: 0,
    reconnectTimer: null,
    view: 'closed', // closed|menu|lobby
    error: '',
    room: null,     // last server lobby view
    youSeat: -1,
    role: null,     // null|'host'|'remote'
    pendingRole: null,

    // host state
    remoteInputs: [null, null, null, null, null], // {input, seq, wall}
    seatModes: null,
    offlineSince: [null, null, null, null, null],
    snapAcc: 1,
    snapSeq: 0,
    forceSnap: false,
    matchEndAt: null,

    // remote state
    inputSeq: 0,
    snaps: [],
    lastSnapSeq: null,
    lastArrAt: null,
    arrIntervalEma: null,
    arrJitterEma: 0.01,
    interpDelay: INTERP_DEFAULT_DELAY_SEC,
    lastStarveAt: 0,
    awaitingSnap: false,
    lastInterp: null,
    puppetTemplate: null,
    fallAudioSlots: new Set(),

    combat() { return this.sceneManager?.getCombatSystem?.() || null; },
    isHost() { return !!(this.room && this.youSeat >= 0 && this.room.hostSeat === this.youSeat); },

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
    connect() {
      if (this.socket && (this.socket.readyState === 0 || this.socket.readyState === 1)) return;
      let s;
      try { s = new WebSocket(SERVER_URL); } catch {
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
        try { s.send(JSON.stringify({ t: 'hello', session: this.session })); } catch { }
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
      if (this.role === 'remote') this.awaitingSnap = true;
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
      // A free-tier server may be asleep: Render's Free plan spins down
      // after 15 minutes idle and takes about a minute to wake on the next
      // connection. Keep retrying for up to ~90s so the first
      // "Create Room" tap simply waits, then works once the server is up.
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
      if (!(await this.ensureOpen())) return;
      this.view = 'lobby';
      this.sendJson({ t: 'create', session: this.session, name: name || 'Player', arena: this.getArenaId?.() || 'rooftop' });
      this.renderAll();
    },
    async joinRoom(code, name) {
      try { localStorage.setItem('gb-name', name || ''); } catch { }
      if (!(await this.ensureOpen())) return;
      this.view = 'lobby';
      this.sendJson({ t: 'join', session: this.session, name: name || 'Player', code: (code || '').trim() });
      this.renderAll();
    },
    selectSeat(seat) { this.sendJson({ t: 'select', seat }); },
    setReady(v) { this.sendJson({ t: 'ready', ready: !!v }); },
    startMatch() { this.sendJson({ t: 'start' }); },
    setBotsFill(v) { this.sendJson({ t: 'setBots', v: !!v }); },
    endMatchHost() { this.sendJson({ t: 'endMatch' }); },
    // Results-screen rematch: end the match keeping everyone's ready flags,
    // then immediately start again (server processes our messages in order).
    hostRematch() {
      this.sendJson({ t: 'endMatch', keepReady: true });
      this.sendJson({ t: 'start' });
    },
    leaveRoom() {
      if (this.role) this.exitMatch(true);
      this.sendJson({ t: 'leave' });
      this.room = null;
      this.youSeat = -1;
      this.view = 'menu';
      try { sessionStorage.removeItem('gb-inroom'); } catch { }
      this.renderAll();
    },

    // ---- incoming messages -----------------------------------------------------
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
      if (msg.t === 'lobby') {
        const prevStatus = this.room?.status;
        this.room = msg;
        if (msg.youSeat != null) {
          this.youSeat = msg.youSeat;
          try { sessionStorage.setItem('gb-inroom', '1'); } catch { }
          if (!this.role && this.view === 'menu') this.view = 'lobby';
        }
        this.error = '';
        // Arena is locked at room creation (host's arena). Joiners on a
        // different arena switch + reload once; the session seat survives
        // the reload via sessionStorage + hello rebind.
        if (msg.arena && this.getArenaId && this.getArenaId() !== msg.arena && this.sceneManager?.setArena) {
          try { sessionStorage.setItem('gb-inroom', '1'); } catch { }
          this.sceneManager.setArena(msg.arena);
          return;
        }
        if (msg.status === 'playing') {
          if (!this.role && !this.pendingRole) {
            this.enterMatch('remote'); // dedicated server simulates for everyone
          } else if (this.role === 'remote' && this.awaitingSnap) {
            this.resetInterp();
            this.sendJson({ t: 'snapReq' });
          } else if (this.role === 'host') {
            this.forceSnap = true;
          }
        } else if (msg.status === 'lobby') {
          this.pendingRole = null;
          if (this.role && prevStatus === 'playing') {
            this.exitMatch(false);
            // Rematch in flight: skip the lobby-overlay flicker; the
            // immediately following 'playing' broadcast re-enters the match.
            if (msg.note === 'rematch') { this.view = 'closed'; this.renderAll(); }
          }
        }
        if (msg.note === 'ended') this.onNotify?.('Match ended — back to the lobby.');
        else if (msg.note === 'aborted') this.onNotify?.('A player disconnected — the match continues on the server.');
        else if (msg.note === 'hostChanged') this.onNotify?.('Host changed.');
        this.renderAll();
      } else if (msg.t === 'noRoom') {
        // Expected on every first connect with no prior seat — only surface
        // an error if this client actually had a room (it closed/gone).
        const hadRoom = this.youSeat >= 0 || !!this.room;
        try { sessionStorage.removeItem('gb-inroom'); } catch { }
        this.room = null;
        this.youSeat = -1;
        if (this.role) this.exitMatch(true);
        // Don't reopen the overlay over the main menu when the UI already
        // closed it (leave flows call closeUi() right after leaveRoom()).
        if (this.view !== 'closed') this.view = 'menu';
        if (hadRoom) this.error = 'That room no longer exists (it may have closed).';
        this.renderAll();
      } else if (msg.t === 'error') {
        this.error = msg.msg || 'Something went wrong.';
        this.renderAll();
      } else if (msg.t === 'seat') {
        this.youSeat = msg.seat;
        this.renderAll();
      } else if (msg.t === 'youHost') {
        if (this.room) this.room = { ...this.room, hostSeat: this.youSeat };
        this.onNotify?.('You are now the host.');
        this.renderAll();
      } else if (msg.t === 'left') {
        this.room = null;
        this.youSeat = -1;
        if (this.view !== 'closed') this.view = 'menu';
        this.renderAll();
      } else if (msg.t === 'snapReq') {
        if (this.role === 'host') this.forceSnap = true;
      }
    },
    onBinary(data) {
      const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
      if (!u8.length) return;
      const kind = u8[0];
      if (kind === 0x01) {
        if (this.role !== 'host') return;
        const dec = decodeInputRelay(u8);
        if (!dec || dec.slot === this.youSeat) return;
        const prev = this.remoteInputs[dec.slot];
        if (prev) {
          const diff = (dec.seq - prev.seq) & 0xffff;
          if (diff === 0 || diff >= 0x8000) return; // stale/duplicate
        }
        this.remoteInputs[dec.slot] = { input: dec.input, seq: dec.seq, wall: performance.now() };
      } else if (kind === 0x02) {
        if (this.role !== 'remote') return; // host ignores its own echo
        const snap = decodeSnapshot(data);
        if (!snap) return;
        if (this.lastSnapSeq != null) {
          const diff = (snap.seq - this.lastSnapSeq) & 0xffff;
          if (diff === 0 || diff >= 0x8000) return;
        }
        this.lastSnapSeq = snap.seq;
        // Arrival-domain jitter buffer: stamp with the LOCAL monotonic clock
        // so playback never depends on host/guest wall-clock skew, and adapt
        // the playout delay to the observed inter-arrival interval + jitter.
        const arr = performance.now() / 1000;
        if (this.lastArrAt != null) {
          const dtArr = arr - this.lastArrAt;
          if (dtArr > 0.001 && dtArr < 1) {
            this.arrIntervalEma = this.arrIntervalEma == null ? dtArr : this.arrIntervalEma * 0.8 + dtArr * 0.2;
            this.arrJitterEma = this.arrJitterEma * 0.8 + Math.abs(dtArr - this.arrIntervalEma) * 0.2;
            const target = Math.max(INTERP_MIN_DELAY_SEC, Math.min(INTERP_MAX_DELAY_SEC,
              this.arrIntervalEma * 2 + this.arrJitterEma * 2.5 + 0.02));
            this.interpDelay += (target - this.interpDelay) * 0.12;
          }
        }
        this.lastArrAt = arr;
        snap.arr = arr;
        this.snaps.push(snap);
        if (this.snaps.length > 60) this.snaps.shift();
      } else if (kind === 0x03) {
        if (this.role === 'host') return; // host already played it locally
        const ev = decodeEvent(u8);
        if (ev) this.applyRemoteEvent(ev);
      }
    },

    // ---- match enter/exit --------------------------------------------------------
    buildSeatModes() {
      const modes = new Array(5);
      for (let s = 0; s < 5; s++) {
        if (s === this.youSeat) modes[s] = 'p1';
        else if (this.room?.seats?.[s]?.claimed && this.room?.seats?.[s]?.present) modes[s] = 'remote';
        else modes[s] = this.room?.botsFill ? 'bot' : 'off';
      }
      return modes;
    },
    provider(slot) {
      const rec = this.remoteInputs[slot];
      if (!rec) return ZERO_INPUT;
      if (performance.now() - rec.wall > REMOTE_INPUT_STALE_MS) return ZERO_INPUT;
      const inp = { ...rec.input };
      // Edge flags are consumed by this first step that sees them; the next
      // step (before a newer packet lands) must not re-fire them.
      rec.input.jump = false;
      rec.input.punch = false;
      rec.input.grab = false;
      rec.input.special = false;
      return inp;
    },
    enterMatch(role) {
      const combat = this.combat();
      if (!combat) { this.pendingRole = role; return; }
      this.pendingRole = null;
      this.role = role;
      this.resetInterp();
      this.fallAudioSlots.clear();
      const audio = this.sceneManager?.getAudioManager?.();
      audio?.handleCombatEvent({ type: 'reset' }); // stop any local fall cries
      if (role === 'host') {
        this.seatModes = this.buildSeatModes();
        this.offlineSince = [null, null, null, null, null];
        this.remoteInputs = [null, null, null, null, null];
        combat.setControlModes(this.seatModes, (slot) => this.provider(slot));
        combat.resetAll();
        try { this.sceneManager.getArena?.()?.resetInteractives?.(); } catch { }
        this.sceneManager?.setOnlineMode?.({ role: 'host', seat: this.youSeat });
        this.snapAcc = 1;
        this.forceSnap = true;
        this.matchEndAt = null;
      } else {
        this.puppetTemplate = combat.getStatus();
        this.sceneManager?.setOnlineMode?.({ role: 'remote', seat: this.youSeat });
        this.sceneManager?.setRemoteStatusProvider?.(() => this.buildPuppetStatus());
        combat.setRemoteProjectiles([]);
        this.awaitingSnap = true;
        this.sendJson({ t: 'snapReq' });
      }
      this.view = 'closed'; // match bar (in lobby UI) keeps room context
      this.renderAll();
    },
    exitMatch(afterLeave) {
      const wasRole = this.role;
      this.role = null;
      this.pendingRole = null;
      this.sceneManager?.setOnlineMode?.(null);
      this.sceneManager?.setRemoteStatusProvider?.(null);
      const combat = this.combat();
      combat?.setControlModes(null, null);
      combat?.setRemoteProjectiles([]);
      this.remoteInputs = [null, null, null, null, null];
      this.seatModes = null;
      this.resetInterp();
      this.fallAudioSlots.clear();
      const audio = this.sceneManager?.getAudioManager?.();
      audio?.handleCombatEvent({ type: 'reset' });
      if (wasRole && combat) {
        combat.resetAll();
        try { this.sceneManager.getArena?.()?.resetInteractives?.(); } catch { }
      }
      this.view = afterLeave ? 'menu' : (this.room ? 'lobby' : 'menu');
      this.renderAll();
    },
    resetInterp() {
      this.snaps = [];
      this.lastSnapSeq = null;
      this.lastArrAt = null;
      this.arrIntervalEma = null;
      this.arrJitterEma = 0.01;
      this.interpDelay = INTERP_DEFAULT_DELAY_SEC;
      this.lastStarveAt = 0;
      this.lastInterp = null;
    },

    // ---- per-frame (called from sceneManager onFrame) ----------------------------
    frame(dt) {
      if (this.pendingRole && this.combat()) {
        const role = this.pendingRole;
        this.enterMatch(role);
      }
      if (this.role === 'host') this.hostFrame(dt);
      else if (this.role === 'remote') this.remoteFrame(dt);
    },
    hostFrame(dt) {
      const combat = this.combat();
      if (!combat) return;
      const now = performance.now();
      // Late joiners / reconnects activate their seat; silent seats get
      // taken over by bot (or parked) after the grace period.
      if (this.room && this.seatModes) {
        let changed = false;
        for (let s = 0; s < 5; s++) {
          if (s === this.youSeat) continue;
          const info = this.room.seats?.[s];
          if (info?.claimed && info.present) {
            if (this.seatModes[s] !== 'remote') { this.seatModes[s] = 'remote'; changed = true; }
            this.offlineSince[s] = null;
          } else if (this.seatModes[s] === 'remote') {
            if (this.offlineSince[s] == null) this.offlineSince[s] = now;
            else if (now - this.offlineSince[s] > TAKEOVER_GRACE_MS) {
              this.seatModes[s] = this.room.botsFill ? 'bot' : 'off';
              this.offlineSince[s] = null;
              changed = true;
            }
          }
        }
        if (changed) combat.setControlModes(this.seatModes, (slot) => this.provider(slot));
      }
      this.snapAcc += dt;
      if (this.snapAcc >= SNAPSHOT_INTERVAL_SEC || this.forceSnap) {
        this.snapAcc = 0;
        this.forceSnap = false;
        this.captureAndSendSnapshot();
      }
      // matchEnd no longer auto-ends: the results screen (main.js) drives
      // rematch / back-to-lobby from here, so guests can read the results.
    },
    captureAndSendSnapshot() {
      const combat = this.combat();
      const ragdolls = this.sceneManager?.getRagdolls?.();
      if (!combat || !ragdolls?.length) return;
      const status = combat.getStatus();
      const arena = this.sceneManager?.getArena?.();
      const fighters = ragdolls.map((rag, slot) => {
        const st = status[slot];
        const bodies = new Array(77);
        for (let b = 0; b < BODY_ORDER.length; b++) {
          const body = rag.bodies[BODY_ORDER[b]];
          const t = body?.translation?.() || { x: 0, y: -100, z: 0 };
          const q = body?.rotation?.() || { x: 0, y: 0, z: 0, w: 1 };
          const i = b * 7;
          bodies[i] = t.x; bodies[i + 1] = t.y; bodies[i + 2] = t.z;
          bodies[i + 3] = q.x; bodies[i + 4] = q.y; bodies[i + 5] = q.z; bodies[i + 6] = q.w;
        }
        let flags = 0;
        if (st?.eliminated) flags |= FLAG_ELIMINATED;
        if (st?.stunned) flags |= FLAG_STUNNED;
        if (st?.punching) flags |= FLAG_PUNCHING;
        if (st?.isFalling) flags |= FLAG_FALLING;
        if (st?.specialReady) flags |= FLAG_SPECIAL_READY;
        if (st?.grabbing) flags |= FLAG_GRABBING;
        if (st?.grabbed) flags |= FLAG_GRABBED;
        const mode = this.seatModes?.[slot];
        return {
          flags,
          grabbedBy: st?.grabbedByWhom ?? -1,
          grabbingWhom: st?.grabbingWhom ?? -1,
          escape: st?.escapeProgress || 0,
          control: mode === 'p1' || mode === 'remote' ? CONTROL_HUMAN : mode === 'bot' ? CONTROL_BOT : CONTROL_OFF,
          bodies,
        };
      });
      let breakBits = 0;
      const breakables = arena?.breakables || [];
      for (let i = 0; i < Math.min(32, breakables.length); i++) {
        if (breakables[i]?.broken) breakBits |= (1 << i);
      }
      const props = [];
      const aprops = Array.isArray(arena?.props) ? arena.props : [];
      for (let i = 0; i < aprops.length && props.length < 24; i++) {
        const p = aprops[i];
        if (!p?.body) continue;
        const t = p.body.translation();
        const q = p.body.rotation();
        props.push({ idx: i, x: t.x, y: t.y, z: t.z, qx: q.x, qy: q.y, qz: q.z, qw: q.w });
      }
      const phase = status[0]?.phase || 'fighting';
      if (phase === 'matchEnd') {
        if (this.matchEndAt == null) this.matchEndAt = performance.now();
      } else {
        this.matchEndAt = null;
      }
      this.snapSeq = (this.snapSeq + 1) & 0xffff;
      const buf = encodeSnapshot({
        phase,
        round: status[0]?.round || 1,
        phaseTimer: status[0]?.phaseTimer || 0,
        wins: status.map((s) => s.wins || 0),
        breakBits: breakBits >>> 0,
        hostTime: Date.now() / 1000,
        seq: this.snapSeq,
        fighters,
        projectiles: combat.getProjectilesForSync?.() || [],
        props,
      });
      this.sendBinary(buf);
    },
    hostEvent(ev) {
      if (this.role !== 'host') return;
      const buf = encodeEvent(ev);
      if (buf) this.sendBinary(buf);
    },

    remoteFrame() {
      const inp = this.sceneManager?.sampleLocalP1?.();
      if (inp && this.socketOpen() && this.youSeat >= 0) {
        this.inputSeq = (this.inputSeq + 1) & 0xffff;
        this.sendBinary(encodeInput(inp, this.inputSeq));
      }
      this.applyPuppets();
      const audio = this.sceneManager?.getAudioManager?.();
      if (audio && this.lastInterp) {
        for (const slot of this.fallAudioSlots) {
          const y = this.lastInterp.hipsY?.[slot];
          if (y != null) audio.handleCombatEvent({ type: 'fall_update', victim: slot, y });
        }
      }
    },
    applyPuppets() {
      const snaps = this.snaps;
      if (!snaps.length) return;
      const ragdolls = this.sceneManager?.getRagdolls?.();
      const combat = this.combat();
      if (!ragdolls?.length || !combat) return;
      const newest = snaps[snaps.length - 1];
      if (this.awaitingSnap) {
        this.applyBlend(newest, newest, 0);
        this.awaitingSnap = false;
        return;
      }
      // Playout position in the arrival-time domain (local monotonic clock):
      // immune to host/guest wall-clock skew, advances smoothly every frame,
      // and trails the newest snapshot by the adaptive jitter-buffer delay.
      // (The previous hostTime-offset scheme recomputed a sawtooth offset
      // every frame, which rubber-banded playback even on perfect networks.)
      const renderArr = performance.now() / 1000 - this.interpDelay;
      if (renderArr >= newest.arr) {
        // Buffer starved: extrapolate briefly from the last interval instead
        // of freezing/teleporting; deepen the buffer slowly if it persists.
        const prev = snaps[snaps.length - 2] || null;
        const extra = renderArr - newest.arr;
        if (prev && extra <= EXTRAPOLATE_MAX_SEC) {
          const span = Math.max(newest.arr - prev.arr, 1e-4);
          this.applyBlend(prev, newest, Math.min(1.6, 1 + (extra / span) * 0.8));
        } else {
          this.applyBlend(newest, newest, 0);
          const nowMs = performance.now();
          if (nowMs - this.lastStarveAt > 250) {
            this.lastStarveAt = nowMs;
            this.interpDelay = Math.min(INTERP_MAX_DELAY_SEC, this.interpDelay * 1.08 + 0.01);
          }
        }
        return;
      }
      let a = snaps[0], b = null;
      for (let i = snaps.length - 1; i >= 0; i--) {
        if (snaps[i].arr <= renderArr) { a = snaps[i]; b = snaps[i + 1] || null; break; }
      }
      if (!b) { this.applyBlend(a, a, 0); return; }
      const span = Math.max(b.arr - a.arr, 1e-4);
      const alpha = Math.max(0, Math.min(1, (renderArr - a.arr) / span));
      this.applyBlend(a, b, alpha);
      while (snaps.length > 2 && snaps[1].arr < renderArr - 0.25) snaps.shift();
    },
    applyBlend(a, b, alpha) {
      const ragdolls = this.sceneManager?.getRagdolls?.();
      const combat = this.combat();
      const arena = this.sceneManager?.getArena?.();
      if (!ragdolls?.length || !combat) return;
      const hipsY = [null, null, null, null, null];
      for (let slot = 0; slot < 5; slot++) {
        const rag = ragdolls[slot];
        const fa = a.fighters[slot], fb = b.fighters[slot];
        if (!rag || !fa || !fb) continue;
        for (let bi = 0; bi < BODY_ORDER.length; bi++) {
          const body = rag.bodies[BODY_ORDER[bi]];
          if (!body) continue;
          const i = bi * 7;
          const x = lerp(fa.bodies[i], fb.bodies[i], alpha);
          const y = lerp(fa.bodies[i + 1], fb.bodies[i + 1], alpha);
          const z = lerp(fa.bodies[i + 2], fb.bodies[i + 2], alpha);
          let qx = lerp(fa.bodies[i + 3], fb.bodies[i + 3], alpha);
          let qy = lerp(fa.bodies[i + 4], fb.bodies[i + 4], alpha);
          let qz = lerp(fa.bodies[i + 5], fb.bodies[i + 5], alpha);
          let qw = lerp(fa.bodies[i + 6], fb.bodies[i + 6], alpha);
          const dot = fa.bodies[i + 3] * fb.bodies[i + 3] + fa.bodies[i + 4] * fb.bodies[i + 4] +
            fa.bodies[i + 5] * fb.bodies[i + 5] + fa.bodies[i + 6] * fb.bodies[i + 6];
          if (dot < 0) {
            qx = lerp(fa.bodies[i + 3], -fb.bodies[i + 3], alpha);
            qy = lerp(fa.bodies[i + 4], -fb.bodies[i + 4], alpha);
            qz = lerp(fa.bodies[i + 5], -fb.bodies[i + 5], alpha);
            qw = lerp(fa.bodies[i + 6], -fb.bodies[i + 6], alpha);
          }
          const n = Math.hypot(qx, qy, qz, qw) || 1;
          body.setTranslation({ x, y, z }, true);
          body.setRotation({ x: qx / n, y: qy / n, z: qz / n, w: qw / n }, true);
          if (bi === 0) hipsY[slot] = y;
        }
      }
      // Projectiles: lerp by owner slot when present in both snaps.
      const aBySlot = new Map((a.projectiles || []).map((p) => [p.slot, p]));
      const projList = (b.projectiles || []).map((p) => {
        const pa = aBySlot.get(p.slot);
        if (!pa || a === b) return p;
        let qx = lerp(pa.qx, p.qx, alpha), qy = lerp(pa.qy, p.qy, alpha);
        let qz = lerp(pa.qz, p.qz, alpha), qw = lerp(pa.qw, p.qw, alpha);
        if (pa.qx * p.qx + pa.qy * p.qy + pa.qz * p.qz + pa.qw * p.qw < 0) {
          qx = lerp(pa.qx, -p.qx, alpha); qy = lerp(pa.qy, -p.qy, alpha);
          qz = lerp(pa.qz, -p.qz, alpha); qw = lerp(pa.qw, -p.qw, alpha);
        }
        const n = Math.hypot(qx, qy, qz, qw) || 1;
        return {
          slot: p.slot,
          x: lerp(pa.x, p.x, alpha), y: lerp(pa.y, p.y, alpha), z: lerp(pa.z, p.z, alpha),
          qx: qx / n, qy: qy / n, qz: qz / n, qw: qw / n,
        };
      });
      combat.setRemoteProjectiles(projList);
      // Dynamic props + breakables: nearest snapshot (visual-only here).
      const near = alpha >= 0.5 ? b : a;
      const aprops = Array.isArray(arena?.props) ? arena.props : null;
      if (aprops) {
        for (const p of near.props || []) {
          const local = aprops[p.idx];
          if (local?.body) {
            local.body.setTranslation({ x: p.x, y: p.y, z: p.z }, true);
            local.body.setRotation({ x: p.qx, y: p.qy, z: p.qz, w: p.qw }, true);
          }
        }
      }
      this.applyBreakBits(b.breakBits, arena);
      this.lastInterp = {
        phase: b.phase, round: b.round, phaseTimer: b.phaseTimer, wins: b.wins,
        fighters: b.fighters, hipsY,
      };
    },
    applyBreakBits(bits, arena) {
      const br = arena?.breakables;
      if (!Array.isArray(br) || !br.length) return;
      let anyBit = false, anyLocal = false;
      const n = Math.min(32, br.length);
      for (let i = 0; i < n; i++) {
        if ((bits >>> i) & 1) anyBit = true;
        if (br[i]?.broken) anyLocal = true;
      }
      if (!anyBit && anyLocal) {
        try { arena.resetInteractives?.(); } catch { }
        return;
      }
      for (let i = 0; i < n; i++) {
        if (br[i]) br[i].broken = !!((bits >>> i) & 1);
      }
    },
    buildPuppetStatus() {
      const t = this.puppetTemplate;
      if (!t) return [];
      const snap = this.lastInterp;
      return t.map((base, i) => {
        const f = snap?.fighters?.[i];
        const flags = f?.flags || 0;
        return {
          ...base,
          eliminated: !!(flags & FLAG_ELIMINATED),
          stunned: !!(flags & FLAG_STUNNED),
          punching: !!(flags & FLAG_PUNCHING),
          isFalling: !!(flags & FLAG_FALLING),
          grabbing: !!(flags & FLAG_GRABBING),
          grabbed: !!(flags & FLAG_GRABBED),
          grabbingWhom: (f?.grabbingWhom ?? -1) >= 0 ? f.grabbingWhom : null,
          grabbedByWhom: (f?.grabbedBy ?? -1) >= 0 ? f.grabbedBy : null,
          escapeProgress: f?.escape || 0,
          specialReady: !!(flags & FLAG_SPECIAL_READY),
          wins: snap?.wins?.[i] ?? base.wins,
          phase: snap?.phase || base.phase,
          round: snap?.round || base.round,
          phaseTimer: snap?.phaseTimer ?? base.phaseTimer,
        };
      });
    },
    applyRemoteEvent(ev) {
      const audio = this.sceneManager?.getAudioManager?.();
      if (ev.type === 'fall_start') this.fallAudioSlots.add(ev.victim);
      if (ev.type === 'fall_recovered' || ev.type === 'eliminated') this.fallAudioSlots.delete(ev.victim);
      if (ev.type === 'round_start') {
        this.fallAudioSlots.clear();
        audio?.handleCombatEvent({ type: 'reset' });
      } else if (ev.type === 'round_end') {
        this.fallAudioSlots.clear();
      } else {
        audio?.handleCombatEvent(ev);
      }
      this.onEventToast?.(ev);
    },

    getDebugState() {
      return {
        role: this.role, youSeat: this.youSeat, connState: this.connState,
        roomCode: this.room?.code || null, roomStatus: this.room?.status || null,
        seatModes: this.seatModes ? [...this.seatModes] : null,
        snapsBuffered: this.snaps.length,
        snapSeq: this.snapSeq,
        interpDelayMs: Math.round(this.interpDelay * 1000),
        snapIntervalMs: this.arrIntervalEma != null ? Math.round(this.arrIntervalEma * 1000) : null,
        snapJitterMs: Math.round(this.arrJitterEma * 1000),
      };
    },
  };

  // Returning from an arena-switch reload (or a plain page reload) with a
  // live session: reconnect and rebind the same seat automatically.
  try {
    if (sessionStorage.getItem('gb-inroom') === '1') {
      client.view = 'lobby';
      setTimeout(() => client.connect(), 300);
    }
  } catch { }

  return client;
}
