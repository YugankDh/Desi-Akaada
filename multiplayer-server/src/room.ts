/**
 * DesiAkhaada multiplayer room — one Durable Object per room code.
 *
 * Responsibilities:
 * - Lobby: seats (max 5), names, ready flags, host + host migration,
 *   fighter-slot picking, bots-fill toggle, arena choice.
 * - Match metadata: status (lobby|playing), round number, per-seat wins,
 *   alive seats, bot seats, host seat. Best-of-3 (first to 2 round wins).
 * - Relay: compact binary ragdoll-state frames from each seat owner
 *   (and from the host for bot seats) are validated lightly (size, rate,
 *   plausible speed) and broadcast to the rest of the room only.
 * - Elimination claims are checked against the claimant's last relayed
 *   hips height (real kill plane is y=-30; claims need y < -8) before the
 *   DO accepts them, ends the round, and broadcasts the result.
 *
 * Persistence: room metadata + seats + scores live in the DO's SQLite
 * storage (see wrangler.toml `new_sqlite_classes`). Transient relay
 * positions and rate-limit counters live in memory only.
 * WebSocket Hibernation: sockets are accepted with ctx.acceptWebSocket,
 * identity is stored via serializeAttachment({sessionHash, seat, code}),
 * and state is rebuilt from SQLite + attachments after hibernation.
 * ctx.storage alarms drive presence sweeps + next-round starts.
 *
 * Wire protocol v1: text frames are JSON control messages; one binary
 * frame kind (0x10) carries ragdoll state. See README.md.
 */

import { DurableObject } from 'cloudflare:workers';

export interface SeatRow {
  seat: number;
  name: string;
  session: string; // sha256 hex slice, never the raw session id
  claimed: boolean;
  present: boolean;
  ready: boolean;
  seq: number; // join order
}

interface Meta {
  code: string;
  arena: string;
  botsFill: boolean;
  status: 'lobby' | 'playing';
  hostSeat: number;
  round: number;
  botSeats: number[];
  createdAt: number;
}

interface Attach {
  v: 1;
  code: string;
  sessionHash?: string;
  seat?: number;
}

const MAX_SEATS = 5;
const ARENAS = new Set(['rooftop', 'wedding', 'railway', 'bazaar']);
const STATE_KIND = 0x10;
const STATE_LEN_CLIENT = 161; // kind, seq u16, flags, grabbedBy, grabbing, escape, 11 bodies x 14B
const STATE_LEN_SERVER = 162; // + stamped seat byte at [1]
const MAX_STATE_PER_SEC = 25;
const MAX_JSON_PER_SEC = 30;
const MAX_TEXT_LEN = 4096;
const PRESENCE_TIMEOUT_MS = 75000;
const DISCONNECT_ELIM_GRACE_MS = 12000;
const NEXT_ROUND_DELAY_MS = 4000;
const ELIM_Y_THRESHOLD = -8; // claimant's last relayed hips Y must be below this
const MAX_PLAUSIBLE_SPEED = 30; // m/s implied by consecutive hips positions
const EMPTY_ROOM_TTL_MS = 10 * 60 * 1000;

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}
function clampStr(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}
function sanitizeName(v: unknown): string {
  const s = clampStr(v, 24).replace(/[<>"'&\u0000-\u001f\u007f]/g, '').trim();
  return s.slice(0, 12) || 'Player';
}

export class RoomDO extends DurableObject {
  ctx: any;
  env: any;
  meta: Meta | null = null;
  seats = new Map<number, SeatRow>();
  scores = new Map<number, number>();
  alive = new Set<number>();
  lastHips = new Map<number, { x: number; y: number; z: number; at: number; seq: number }>();
  lastSeen = new Map<number, number>();
  rate = new Map<any, { winStart: number; stateN: number; jsonN: number }>();
  joinSeqCounter = 0;
  emptySince: number | null = null;

  constructor(ctx: any, env: any) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    ctx.blockConcurrencyWhile(async () => {
      this.initStorage();
      this.load();
      // Hibernation wake: every live socket counts as seen right now.
      const now = Date.now();
      for (const ws of ctx.getWebSockets()) {
        const att = this.attOf(ws);
        if (att?.seat != null) this.lastSeen.set(att.seat, now);
      }
      await ctx.storage.setAlarm(now + 30000);
    });
  }

  // ---------- storage (SQLite) ----------

  initStorage() {
    const sql = this.ctx.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    sql.exec(
      'CREATE TABLE IF NOT EXISTS seats (seat INTEGER PRIMARY KEY, name TEXT NOT NULL, ' +
      'session TEXT NOT NULL, claimed INTEGER NOT NULL, present INTEGER NOT NULL, ready INTEGER NOT NULL, seq INTEGER NOT NULL)',
    );
    sql.exec('CREATE TABLE IF NOT EXISTS scores (seat INTEGER PRIMARY KEY, wins INTEGER NOT NULL)');
  }

  load() {
    const sql = this.ctx.storage.sql;
    const rows = sql.exec("SELECT v FROM meta WHERE k = 'room'").toArray() as any[];
    this.meta = rows.length ? (JSON.parse(rows[0].v) as Meta) : null;
    this.seats.clear();
    for (const r of sql.exec('SELECT seat,name,session,claimed,present,ready,seq FROM seats ORDER BY seat').toArray() as any[]) {
      this.seats.set(r.seat, {
        seat: r.seat, name: r.name, session: r.session,
        claimed: !!r.claimed, present: !!r.present, ready: !!r.ready, seq: r.seq,
      });
      if (r.seq > this.joinSeqCounter) this.joinSeqCounter = r.seq;
    }
    this.scores.clear();
    for (const r of sql.exec('SELECT seat,wins FROM scores ORDER BY seat').toArray() as any[]) {
      this.scores.set(r.seat, r.wins);
    }
    if (this.meta?.status === 'playing') {
      this.alive = new Set(this.seats.keys());
      for (const s of this.meta.botSeats) this.alive.add(s);
    }
  }

  saveMeta() {
    if (!this.meta) return;
    this.ctx.storage.sql.exec(
      'INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v',
      'room', JSON.stringify(this.meta),
    );
  }

  saveSeat(seat: SeatRow) {
    this.ctx.storage.sql.exec(
      'INSERT INTO seats(seat,name,session,claimed,present,ready,seq) VALUES(?,?,?,?,?,?,?) ' +
      'ON CONFLICT(seat) DO UPDATE SET name=excluded.name, session=excluded.session, claimed=excluded.claimed, ' +
      'present=excluded.present, ready=excluded.ready, seq=excluded.seq',
      seat.seat, seat.name, seat.session, seat.claimed ? 1 : 0, seat.present ? 1 : 0, seat.ready ? 1 : 0, seat.seq,
    );
  }

  saveScore(seat: number) {
    this.ctx.storage.sql.exec(
      'INSERT INTO scores(seat,wins) VALUES(?,?) ON CONFLICT(seat) DO UPDATE SET wins=excluded.wins',
      seat, this.scores.get(seat) || 0,
    );
  }

  wipeRoom() {
    const sql = this.ctx.storage.sql;
    sql.exec('DELETE FROM meta');
    sql.exec('DELETE FROM seats');
    sql.exec('DELETE FROM scores');
    this.meta = null;
    this.seats.clear();
    this.scores.clear();
    this.alive.clear();
    this.lastHips.clear();
  }

  // ---------- sockets / attachments ----------

  attOf(ws: any): Attach | null {
    try {
      const a = ws.deserializeAttachment();
      return a && a.v === 1 ? a : null;
    } catch {
      return null;
    }
  }

  setAtt(ws: any, att: Attach) {
    try { ws.serializeAttachment(att); } catch { /* socket already closed */ }
  }

  socketForSeat(seat: number): any | null {
    for (const ws of this.ctx.getWebSockets()) {
      if (this.attOf(ws)?.seat === seat) return ws;
    }
    return null;
  }

  sendJson(ws: any, obj: unknown) {
    try {
      if (ws.readyState === 1) ws.send(JSON.stringify(obj));
    } catch { /* closed mid-send */ }
  }

  sendToSeat(seat: number, obj: unknown) {
    const ws = this.socketForSeat(seat);
    if (ws) this.sendJson(ws, obj);
  }

  broadcast(obj: unknown, exceptSeat?: number) {
    const text = JSON.stringify(obj);
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.attOf(ws);
      if (exceptSeat != null && att?.seat === exceptSeat) continue;
      try { if (ws.readyState === 1) ws.send(text); } catch { /* noop */ }
    }
  }

  broadcastBinary(buf: ArrayBuffer, exceptSeat?: number) {
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.attOf(ws);
      if (exceptSeat != null && att?.seat === exceptSeat) continue;
      try { if (ws.readyState === 1) ws.send(buf); } catch { /* noop */ }
    }
  }

  roomViewFor(seat: number | undefined) {
    const m = this.meta!;
    const seats: any[] = [];
    for (let s = 0; s < MAX_SEATS; s++) {
      const row = this.seats.get(s);
      seats.push({
        seat: s,
        name: row?.name || '',
        claimed: !!row?.claimed,
        present: !!row?.present,
        ready: !!row?.ready,
        isHost: s === m.hostSeat,
      });
    }
    return {
      code: m.code, arena: m.arena, botsFill: m.botsFill, status: m.status,
      hostSeat: m.hostSeat, round: m.round, seats,
      scores: Array.from({ length: MAX_SEATS }, (_, s) => this.scores.get(s) || 0),
      youSeat: seat ?? -1,
    };
  }

  broadcastRoom() {
    if (!this.meta) return;
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.attOf(ws);
      this.sendJson(ws, { t: 'room', room: this.roomViewFor(att?.seat) });
    }
  }

  error(ws: any, code: string, message: string) {
    this.sendJson(ws, { t: 'error', code, message });
  }

  // ---------- fetch (WebSocket upgrade) ----------

  async fetch(request: Request) {
    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }
    const url = new URL(request.url);
    const code = (url.searchParams.get('code') || '').toUpperCase();
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    this.setAtt(server, { v: 1, code });
    return new Response(null, { status: 101, webSocket: client } as any);
  }

  // ---------- messages ----------

  async webSocketMessage(ws: any, message: ArrayBuffer | string) {
    let att = this.attOf(ws);
    if (!att) {
      att = { v: 1, code: '' };
      this.setAtt(ws, att);
    }
    if (message instanceof ArrayBuffer) {
      this.handleBinary(ws, att, message);
      return;
    }
    const text = String(message);
    if (text.length > MAX_TEXT_LEN) return;
    let rate = this.rate.get(ws);
    const now = Date.now();
    if (!rate || now - rate.winStart >= 1000) {
      rate = { winStart: now, stateN: 0, jsonN: 0 };
      this.rate.set(ws, rate);
    }
    rate.jsonN++;
    if (rate.jsonN > MAX_JSON_PER_SEC) return; // drop spam silently
    if (att.seat != null) this.lastSeen.set(att.seat, now);

    let msg: any;
    try { msg = JSON.parse(text); } catch { return; }
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;

    switch (msg.t) {
      case 'hello': this.onHello(ws, att, msg); break;
      case 'create': this.onCreate(ws, att, msg); break;
      case 'join': this.onJoin(ws, att, msg); break;
      case 'select': this.onSelect(ws, att, msg); break;
      case 'ready': this.onReady(ws, att, msg); break;
      case 'bots': this.onBots(ws, att, msg); break;
      case 'start': this.onStart(ws, att); break;
      case 'endMatch': this.onEndMatch(ws, att); break;
      case 'leave': this.onLeave(ws, att, true); break;
      case 'elim': this.onElimClaim(ws, att, msg); break;
      case 'ping': this.sendJson(ws, { t: 'pong', ts: msg.ts ?? now }); break;
      default: break; // unknown message types are ignored, never fatal
    }
  }

  async webSocketClose(ws: any, code: number, reason: string, _wasClean: boolean) {
    this.rate.delete(ws);
    const att = this.attOf(ws);
    if (!att || att.seat == null || !this.meta) return;
    const row = this.seats.get(att.seat);
    if (!row || row.session !== att.sessionHash) return; // superseded socket
    row.present = false;
    this.saveSeat(row);
    this.lastSeen.set(att.seat, Date.now()); // grace measured from close
    this.maybeMigrateHost(att.seat);
    this.broadcastRoom();
    this.scheduleAlarm();
  }

  async webSocketError(ws: any, _err: unknown) {
    this.rate.delete(ws);
  }

  onHello(ws: any, att: Attach, msg: any) {
    const session = clampStr(msg.session, 128);
    if (!session) {
      this.error(ws, 'BAD_HELLO', 'Missing session id.');
      return;
    }
    // The fingerprint is only an equality key for session rebind matching
    // inside this DO (sessions are random client UUIDs); cheap and sync.
    const hash = fingerprint(session);
    att.sessionHash = hash;
    this.setAtt(ws, att);
    this.sendJson(ws, { t: 'hello', ok: true });
    if (this.meta && att.seat == null) {
      // Reconnect/new socket for a session that already owns a seat:
      // rebind it (tab refresh, transient drop) and resync.
      const existing = [...this.seats.values()].find((s) => s.session === hash);
      if (existing) {
        existing.present = true;
        this.saveSeat(existing);
        this.bindSeat(ws, att, existing.seat);
        this.lastSeen.set(existing.seat, Date.now());
        this.sendJson(ws, { t: 'room', room: this.roomViewFor(existing.seat) });
        if (this.meta.status === 'playing') this.sendMatchStarted(existing.seat, ws);
        return;
      }
    }
    if (this.meta && att.seat != null) {
      const row = this.seats.get(att.seat);
      if (row && row.session === hash) {
        row.present = true;
        this.saveSeat(row);
        this.lastSeen.set(att.seat, Date.now());
        this.sendJson(ws, { t: 'room', room: this.roomViewFor(att.seat) });
        if (this.meta.status === 'playing') this.sendMatchStarted(att.seat, ws);
      }
    }
  }

  onCreate(ws: any, att: Attach, msg: any) {
    // The Worker generates the code and puts it in the URL (?mode=create),
    // so the attachment already carries it. Fall back to the message code.
    const code = (att.code || clampStr(msg.code, 8)).toUpperCase();
    if (!/^[A-Z2-9]{6}$/.test(code)) {
      this.error(ws, 'BAD_CODE', 'Invalid room code.');
      ws.close(4404, 'bad code');
      return;
    }
    if (this.meta) {
      // Room already exists in this DO (duplicate create): treat as rebind
      // only if the same session already owns a seat.
      const existing = [...this.seats.values()].find((s) => s.session === att.sessionHash);
      if (existing) {
        this.bindSeat(ws, att, existing.seat);
        return;
      }
      this.error(ws, 'ROOM_EXISTS', 'That room code is already in use.');
      ws.close(4409, 'room exists');
      return;
    }
    const arena = ARENAS.has(msg.arena) ? msg.arena : 'rooftop';
    this.meta = {
      code, arena, botsFill: true, status: 'lobby',
      hostSeat: 0, round: 0, botSeats: [], createdAt: Date.now(),
    };
    this.saveMeta();
    this.emptySince = null;
    this.joinSeqCounter = 0;
    const seat = this.claimSeat(ws, att, sanitizeName(msg.name), 0, true);
    this.scheduleAlarm();
    void seat;
  }

  onJoin(ws: any, att: Attach, msg: any) {
    const code = (clampStr(msg.code, 8) || att.code).toUpperCase();
    if (!/^[A-Z2-9]{6}$/.test(code)) {
      this.error(ws, 'BAD_CODE', 'Enter the 6-character room code.');
      ws.close(4404, 'bad code');
      return;
    }
    if (!this.meta || this.meta.code !== code) {
      this.error(ws, 'NO_ROOM', 'No room with that code. Check the code and try again.');
      ws.close(4404, 'no room');
      return;
    }
    // Reconnect / tab refresh: same session already owns a seat.
    const existing = [...this.seats.values()].find((s) => s.session === att.sessionHash);
    if (existing) {
      existing.present = true;
      this.saveSeat(existing);
      this.bindSeat(ws, att, existing.seat);
      if (this.meta.status === 'playing') this.sendMatchStarted(existing.seat, ws);
      return;
    }
    if (this.meta.status === 'playing') {
      this.error(ws, 'STARTED', 'That match has already started.');
      ws.close(4409, 'match started');
      return;
    }
    if (this.seats.size >= MAX_SEATS) {
      this.error(ws, 'FULL', 'That room is full (5/5).');
      ws.close(4401, 'room full');
      return;
    }
    this.claimSeat(ws, att, sanitizeName(msg.name), this.lowestFreeSeat(), false);
  }

  claimSeat(ws: any, att: Attach, name: string, seat: number, isHost: boolean): number {
    this.joinSeqCounter++;
    const row: SeatRow = {
      seat, name, session: att.sessionHash || '',
      claimed: true, present: true, ready: false, seq: this.joinSeqCounter,
    };
    this.seats.set(seat, row);
    this.saveSeat(row);
    this.bindSeat(ws, att, seat);
    if (isHost && this.meta) this.meta.hostSeat = seat;
    this.lastSeen.set(seat, Date.now());
    this.broadcastRoom();
    return seat;
  }

  bindSeat(ws: any, att: Attach, seat: number) {
    // Close any previous socket bound to this seat (duplicate tab takeover).
    for (const other of this.ctx.getWebSockets()) {
      if (other === ws) continue;
      const oa = this.attOf(other);
      if (oa?.seat === seat) {
        try { other.close(4409, 'superseded'); } catch { /* noop */ }
      }
    }
    att.seat = seat;
    if (this.meta) att.code = this.meta.code;
    this.setAtt(ws, att);
  }

  lowestFreeSeat(): number {
    for (let s = 0; s < MAX_SEATS; s++) if (!this.seats.has(s)) return s;
    return -1;
  }

  rowFor(att: Attach): SeatRow | null {
    if (att.seat == null) return null;
    const row = this.seats.get(att.seat);
    return row && row.session === att.sessionHash ? row : null;
  }

  onSelect(ws: any, att: Attach, msg: any) {
    const row = this.rowFor(att);
    if (!row || !this.meta || this.meta.status === 'playing') return;
    const target = Number(msg.seat);
    if (!Number.isInteger(target) || target < 0 || target >= MAX_SEATS) return;
    if (target === row.seat || this.seats.has(target)) return;
    const wasHost = this.meta.hostSeat === row.seat;
    this.seats.delete(row.seat);
    row.seat = target;
    this.seats.set(target, row);
    this.saveSeat(row);
    this.ctx.storage.sql.exec('DELETE FROM seats WHERE seat = ?', att.seat);
    if (wasHost) this.meta.hostSeat = target;
    att.seat = target;
    this.setAtt(ws, att);
    this.lastSeen.set(target, Date.now());
    this.broadcastRoom();
  }

  onReady(ws: any, att: Attach, msg: any) {
    const row = this.rowFor(att);
    if (!row || !this.meta || this.meta.status !== 'lobby') return;
    row.ready = msg.ready === true;
    this.saveSeat(row);
    this.broadcastRoom();
  }

  onBots(ws: any, att: Attach, msg: any) {
    const row = this.rowFor(att);
    if (!row || !this.meta || this.meta.status !== 'lobby') return;
    if (att.seat !== this.meta.hostSeat) {
      this.error(ws, 'NOT_HOST', 'Only the host can change bot settings.');
      return;
    }
    this.meta.botsFill = msg.v === true;
    this.saveMeta();
    this.broadcastRoom();
  }

  onStart(ws: any, att: Attach) {
    const row = this.rowFor(att);
    if (!row || !this.meta) return;
    if (att.seat !== this.meta.hostSeat) {
      this.error(ws, 'NOT_HOST', 'Only the host can start the match.');
      return;
    }
    if (this.meta.status !== 'lobby') return;
    const present = [...this.seats.values()].filter((s) => s.present);
    const ready = present.filter((s) => s.ready);
    if (present.length < 2 || ready.length < 2) {
      this.error(ws, 'NOT_READY', 'At least 2 ready players are needed to start.');
      return;
    }
    this.meta.round = 1;
    this.scores.clear();
    for (let s = 0; s < MAX_SEATS; s++) this.scores.set(s, 0);
    this.meta.botSeats = this.meta.botsFill
      ? Array.from({ length: MAX_SEATS }, (_, s) => s).filter((s) => !this.seats.has(s))
      : [];
    this.meta.status = 'playing';
    this.saveMeta();
    for (let s = 0; s < MAX_SEATS; s++) this.saveScore(s);
    this.alive = new Set([...this.seats.keys(), ...this.meta.botSeats]);
    this.lastHips.clear();
    this.broadcastRoom();
    for (const s of this.alive) {
      if (this.seats.has(s)) this.sendMatchStarted(s);
    }
    this.scheduleAlarm();
  }

  sendMatchStarted(seat: number, onlyWs?: any) {
    if (!this.meta) return;
    const payload = {
      t: 'matchStarted', round: this.meta.round, arena: this.meta.arena,
      hostSeat: this.meta.hostSeat, botSeats: this.meta.botSeats,
      scores: Array.from({ length: MAX_SEATS }, (_, s) => this.scores.get(s) || 0),
    };
    if (onlyWs) this.sendJson(onlyWs, payload);
    else this.sendToSeat(seat, payload);
  }

  onEndMatch(ws: any, att: Attach) {
    const row = this.rowFor(att);
    if (!row || !this.meta || att.seat !== this.meta.hostSeat) return;
    this.meta.status = 'lobby';
    this.meta.round = 0;
    this.meta.botSeats = [];
    this.alive.clear();
    this.saveMeta();
    this.broadcast({ t: 'matchEnded', reason: 'host' });
    this.broadcastRoom();
  }

  onLeave(ws: any, att: Attach, closeSocket: boolean) {
    const row = this.rowFor(att);
    if (!row || !this.meta) {
      if (closeSocket) { try { ws.close(1000, 'leaving'); } catch { /* noop */ } }
      return;
    }
    const seat = row.seat;
    const wasPlaying = this.meta.status === 'playing';
    this.seats.delete(seat);
    this.ctx.storage.sql.exec('DELETE FROM seats WHERE seat = ?', seat);
    this.scores.delete(seat);
    this.ctx.storage.sql.exec('DELETE FROM scores WHERE seat = ?', seat);
    this.lastHips.delete(seat);
    this.lastSeen.delete(seat);
    const wasAlive = this.alive.delete(seat);
    if (att.seat === seat) { att.seat = undefined; this.setAtt(ws, att); }
    this.maybeMigrateHost(seat);
    if (this.seats.size === 0) {
      this.emptySince = Date.now();
      this.wipeRoom();
      this.broadcast({ t: 'roomClosed' });
    } else {
      this.broadcast({ t: 'playerLeft', seat });
      this.broadcastRoom();
      if (wasPlaying && wasAlive) this.checkRoundEnd('leave');
    }
    if (closeSocket) { try { ws.close(1000, 'leaving'); } catch { /* noop */ } }
  }

  maybeMigrateHost(fromSeat: number) {
    if (!this.meta || this.meta.hostSeat !== fromSeat) return;
    const candidates = [...this.seats.values()]
      .filter((s) => s.present)
      .sort((a, b) => a.seat - b.seat);
    if (candidates.length) {
      this.meta.hostSeat = candidates[0].seat;
      this.saveMeta();
    }
  }

  // ---------- binary state relay ----------

  handleBinary(ws: any, att: Attach, buf: ArrayBuffer) {
    if (!this.meta || att.seat == null) return;
    const bytes = new Uint8Array(buf);
    if (bytes.length !== STATE_LEN_CLIENT || bytes[0] !== STATE_KIND) return;
    const now = Date.now();
    let rate = this.rate.get(ws);
    if (!rate || now - rate.winStart >= 1000) {
      rate = { winStart: now, stateN: 0, jsonN: 0 };
      this.rate.set(ws, rate);
    }
    rate.stateN++;
    if (rate.stateN > MAX_STATE_PER_SEC) return;
    if (this.meta.status !== 'playing') return;

    const seq = bytes[1] | (bytes[2] << 8);
    // Which seat is this frame claiming to describe?
    const view = new DataView(buf);
    const hipsX = view.getInt16(7, true) / 100;
    const hipsZ = view.getInt16(11, true) / 100;
    const hipsY = view.getInt16(9, true) / 100;
    const isHostSeat = att.seat === this.meta.hostSeat;
    // The frame describes the sender's own seat; host-bot relay is encoded
    // by the client putting a bot seat in the seq-adjacent claim byte —
    // we keep it simple: the sender seat is authoritative unless the
    // sender is the host, in which case an optional claim byte at [6]
    // high bits is ignored. Bot frames arrive from the host socket and
    // are stamped with the HOST's seat; bot state fidelity is therefore
    // merged into the host stream by the client (see README protocol).
    const seat = isHostSeat && (bytes[6] & 0x80) ? (bytes[6] & 0x7f) : att.seat;
    if (seat !== att.seat) {
      if (!(isHostSeat && this.meta.botSeats.includes(seat))) return;
    }
    this.lastSeen.set(att.seat, now);
    const prev = this.lastHips.get(seat);
    if (prev && seq !== prev.seq) {
      const dt = (now - prev.at) / 1000;
      if (dt > 0.01) {
        const dist = Math.hypot(hipsX - prev.x, hipsY - prev.y, hipsZ - prev.z);
        if (dist / dt > MAX_PLAUSIBLE_SPEED) return; // teleport cheat guard
      }
    }
    this.lastHips.set(seat, { x: hipsX, y: hipsY, z: hipsZ, at: now, seq });

    // Stamp seat byte at [1] and broadcast to the rest of the room.
    const out = new Uint8Array(STATE_LEN_SERVER);
    out[0] = STATE_KIND;
    out[1] = seat;
    out.set(bytes.subarray(1), 2);
    this.broadcastBinary(out.buffer, att.seat === seat ? att.seat : att.seat);
  }

  // ---------- elimination / rounds ----------

  onElimClaim(ws: any, att: Attach, msg: any) {
    if (!this.meta || this.meta.status !== 'playing') return;
    const row = this.rowFor(att);
    if (!row) return;
    // Claim is for the sender's own seat, or (host only) a bot seat.
    let seat = att.seat!;
    const claimed = Number(msg.seat);
    if (Number.isInteger(claimed) && claimed !== seat) {
      if (att.seat === this.meta.hostSeat && this.meta.botSeats.includes(claimed)) {
        seat = claimed;
      } else {
        return; // players cannot eliminate others by fiat
      }
    }
    this.acceptElimination(seat, 'claim');
  }

  acceptElimination(seat: number, reason: string): boolean {
    if (!this.meta || this.meta.status !== 'playing') return false;
    if (!this.alive.has(seat)) return false;
    const last = this.lastHips.get(seat);
    const isBotSeat = this.meta.botSeats.includes(seat);
    const senderIsHostBot = isBotSeat; // bot elims are already host-relayed
    if (reason === 'claim' && !senderIsHostBot) {
      // A human can only be eliminated by falling: their last relayed
      // hips must be well below the arena deck (kill plane is y=-30).
      if (!last || last.y > ELIM_Y_THRESHOLD) return false;
    }
    this.alive.delete(seat);
    this.broadcast({ t: 'elim', seat, alive: [...this.alive].sort((a, b) => a - b), reason });
    this.checkRoundEnd(reason);
    this.scheduleAlarm();
    return true;
  }

  checkRoundEnd(reason: string) {
    if (!this.meta || this.meta.status !== 'playing') return;
    if (this.alive.size > 1) return;
    const winnerSeat = this.alive.size === 1 ? [...this.alive][0] : null;
    if (winnerSeat != null) {
      this.scores.set(winnerSeat, (this.scores.get(winnerSeat) || 0) + 1);
      this.saveScore(winnerSeat);
    }
    const scores = Array.from({ length: MAX_SEATS }, (_, s) => this.scores.get(s) || 0);
    const matchWinner = winnerSeat != null && scores[winnerSeat] >= 2 ? winnerSeat : null;
    if (matchWinner != null) {
      const rankings = Array.from({ length: MAX_SEATS }, (_, s) => s)
        .filter((s) => this.seats.has(s) || this.meta!.botSeats.includes(s))
        .sort((a, b) => (scores[b] || 0) - (scores[a] || 0))
        .map((s) => ({ seat: s, wins: scores[s] || 0 }));
      this.meta.status = 'lobby';
      const finishedRound = this.meta.round;
      this.meta.round = 0;
      const botSeats = this.meta.botSeats;
      this.meta.botSeats = [];
      this.alive.clear();
      this.saveMeta();
      this.broadcast({ t: 'matchEnd', winnerSeat: matchWinner, scores, rankings, round: finishedRound });
      this.broadcastRoom();
      void botSeats;
    } else {
      this.broadcast({ t: 'roundEnd', winnerSeat, scores, round: this.meta.round, reason });
      // Next round starts via alarm (survives hibernation).
      this.ctx.storage.setAlarm(Date.now() + NEXT_ROUND_DELAY_MS);
    }
  }

  startNextRound() {
    if (!this.meta || this.meta.status !== 'playing') return;
    this.meta.round++;
    this.alive = new Set([...this.seats.keys(), ...this.meta.botSeats]);
    this.lastHips.clear();
    this.saveMeta();
    for (const s of [...this.seats.keys()]) this.sendMatchStarted(s);
  }

  // ---------- alarms: presence sweep, disconnect elims, round timer ----------

  scheduleAlarm() {
    try { this.ctx.storage.setAlarm(Date.now() + 30000); } catch { /* noop */ }
  }

  async alarm() {
    const now = Date.now();
    try {
      if (!this.meta) {
        // Empty DO: nothing to do (object may hibernate away).
        return;
      }
      // Pending room expiry (everyone left).
      if (this.seats.size === 0) {
        if (this.emptySince == null || now - this.emptySince > EMPTY_ROOM_TTL_MS) {
          this.wipeRoom();
        }
        return;
      }
      this.emptySince = null;

      // Round restart due? (status playing but nobody alive and no matchEnd
      // was broadcast is impossible — checkRoundEnd handles endings; the
      // alarm set there fires startNextRound.)
      if (this.meta.status === 'playing' && this.alive.size <= 1) {
        const scores = Array.from({ length: MAX_SEATS }, (_, s) => this.scores.get(s) || 0);
        const matchWon = scores.some((w) => w >= 2);
        if (!matchWon) this.startNextRound();
      }

      // Presence sweep.
      let changed = false;
      for (const row of [...this.seats.values()]) {
        if (!row.present) continue;
        const socket = this.socketForSeat(row.seat);
        const seen = this.lastSeen.get(row.seat);
        if (socket && seen != null && now - seen < PRESENCE_TIMEOUT_MS) continue;
        if (!socket && seen != null && now - seen < PRESENCE_TIMEOUT_MS) continue;
        if (!socket) continue; // hibernated socket still counts as present
        row.present = false;
        this.saveSeat(row);
        changed = true;
        this.maybeMigrateHost(row.seat);
      }
      if (changed) this.broadcastRoom();

      // Disconnect elimination grace during a match.
      if (this.meta.status === 'playing') {
        for (const row of [...this.seats.values()]) {
          if (row.present || !this.alive.has(row.seat)) continue;
          const seen = this.lastSeen.get(row.seat) || 0;
          if (now - seen > DISCONNECT_ELIM_GRACE_MS) {
            this.acceptElimination(row.seat, 'disconnect');
          }
        }
      }
    } finally {
      // Reschedule unless the room was wiped (empty DOs can sleep).
      if (this.meta || this.seats.size > 0) {
        try { this.ctx.storage.setAlarm(Date.now() + 30000); } catch { /* noop */ }
      }
    }
  }
}

// Fast non-crypto fingerprint for session matching (sessions are random
// UUIDs generated client-side; this is only an equality key inside the DO).
function fingerprint(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export { fingerprint };
