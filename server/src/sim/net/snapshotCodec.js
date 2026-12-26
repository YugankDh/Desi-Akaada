/**
 * Binary wire codecs for online play (see src/NETWORKING.md).
 *
 * Three frame kinds (first byte), all relayed verbatim by the room server
 * except inputs, which the server re-stamps with the sender's seat:
 *   0x01 input    client->server 6 bytes: [kind, seq u16LE, buttons, moveX i8, moveZ i8]
 *                 server->host  7 bytes: [kind, seat, ...same 6-byte payload after kind]
 *   0x02 snapshot host->room: header + per-fighter bodies + projectiles + props
 *   0x03 event    host->room: [kind, typeId, a i8, b i8, c i8, strength f32LE]
 *
 * Snapshot layout v1:
 *   0 kind=2, 1 version=1, 2 phase (0 fighting|1 countdown|2 roundEnd|3 matchEnd),
 *   3 round, 4 phaseTimerSec (ceil), 5..9 wins[5], 10..13 breakBits u32LE,
 *   14..21 hostTime f64 (Date.now()/1000 at capture), 22..23 seq u16LE
 *   per fighter (5 x 162 bytes):
 *     +0 flags u8 (1 eliminated, 2 stunned, 4 punching, 8 fallAudio/isFalling,
 *        16 specialReady, 32 grabbing, 64 grabbed)
 *     +1 grabbedBy i8, +2 grabbingWhom i8, +3 escapeProgress u8,
 *     +4 control u8 (0 off | 1 human | 2 bot), +5..7 reserved
 *     +8 bodies: 11 x [x,y,z i16 (cm), qx,qy,qz,qw i16 (quat*32767)] = 154 bytes
 *   projectiles: u8 count (<=8), each 18 bytes [slot, pad, pos3 i16, quat4 i16]
 *   props: u8 count (<=24), each 18 bytes [idx, pad, pos3 i16, quat4 i16]
 */

export const BODY_ORDER = [
  'hips', 'torso', 'head',
  'leftUpperArm', 'rightUpperArm', 'leftForearm', 'rightForearm',
  'leftThigh', 'rightThigh', 'leftShin', 'rightShin',
];

export const FLAG_ELIMINATED = 1;
export const FLAG_STUNNED = 2;
export const FLAG_PUNCHING = 4;
export const FLAG_FALLING = 8;
export const FLAG_SPECIAL_READY = 16;
export const FLAG_GRABBING = 32;
export const FLAG_GRABBED = 64;

export const CONTROL_OFF = 0;
export const CONTROL_HUMAN = 1;
export const CONTROL_BOT = 2;

export const PHASE_TO_ID = { fighting: 0, countdown: 1, roundEnd: 2, matchEnd: 3 };
export const ID_TO_PHASE = ['fighting', 'countdown', 'roundEnd', 'matchEnd'];

const MAX_PROJECTILES = 8;
const MAX_PROPS = 24;
const FIGHTER_BYTES = 162;
const SNAP_HEADER = 24;

function clampI16(v) {
  v = Math.round(v);
  return v < -32767 ? -32767 : v > 32767 ? 32767 : v;
}
function writePos(view, off, x, y, z) {
  view.setInt16(off, clampI16(x * 100), true);
  view.setInt16(off + 2, clampI16(y * 100), true);
  view.setInt16(off + 4, clampI16(z * 100), true);
}
function writeQuat(view, off, x, y, z, w) {
  view.setInt16(off, clampI16(x * 32767), true);
  view.setInt16(off + 2, clampI16(y * 32767), true);
  view.setInt16(off + 4, clampI16(z * 32767), true);
  view.setInt16(off + 6, clampI16(w * 32767), true);
}
function readPos(view, off, out, o) {
  out[o] = view.getInt16(off, true) / 100;
  out[o + 1] = view.getInt16(off + 2, true) / 100;
  out[o + 2] = view.getInt16(off + 4, true) / 100;
}
function readQuat(view, off, out, o) {
  let x = view.getInt16(off, true) / 32767;
  let y = view.getInt16(off + 2, true) / 32767;
  let z = view.getInt16(off + 4, true) / 32767;
  let w = view.getInt16(off + 6, true) / 32767;
  const n = Math.hypot(x, y, z, w) || 1;
  out[o] = x / n; out[o + 1] = y / n; out[o + 2] = z / n; out[o + 3] = w / n;
}

/**
 * snap: { phase, round, phaseTimer, wins[5], breakBits, hostTime, seq,
 *   fighters: [{ flags, grabbedBy, grabbingWhom, escape, control,
 *                bodies: flat number[77] }],
 *   projectiles: [{slot,x,y,z,qx,qy,qz,qw}],
 *   props: [{idx,x,y,z,qx,qy,qz,qw}] }
 */
export function encodeSnapshot(snap) {
  const projectiles = (snap.projectiles || []).slice(0, MAX_PROJECTILES);
  const props = (snap.props || []).slice(0, MAX_PROPS);
  const size = SNAP_HEADER + 5 * FIGHTER_BYTES + 1 + projectiles.length * 18 + 1 + props.length * 18;
  const buf = new ArrayBuffer(size);
  const view = new DataView(buf);
  const u8 = new Uint8Array(buf);
  u8[0] = 0x02;
  u8[1] = 1;
  u8[2] = PHASE_TO_ID[snap.phase] ?? 0;
  u8[3] = snap.round || 1;
  u8[4] = Math.max(0, Math.min(255, Math.ceil(snap.phaseTimer || 0)));
  for (let i = 0; i < 5; i++) u8[5 + i] = snap.wins?.[i] || 0;
  view.setUint32(10, snap.breakBits || 0, true);
  view.setFloat64(14, snap.hostTime || 0, true);
  view.setUint16(22, (snap.seq || 0) & 0xffff, true);

  let off = SNAP_HEADER;
  for (let s = 0; s < 5; s++) {
    const f = snap.fighters[s];
    u8[off] = f?.flags || 0;
    view.setInt8(off + 1, f?.grabbedBy ?? -1);
    view.setInt8(off + 2, f?.grabbingWhom ?? -1);
    u8[off + 3] = Math.max(0, Math.min(255, Math.round(f?.escape || 0)));
    u8[off + 4] = f?.control ?? CONTROL_OFF;
    const bodies = f?.bodies || [];
    let bo = off + 8;
    for (let b = 0; b < 11; b++) {
      const i = b * 7;
      writePos(view, bo, bodies[i] || 0, bodies[i + 1] || 0, bodies[i + 2] || 0);
      writeQuat(view, bo + 6, bodies[i + 3] || 0, bodies[i + 4] || 0, bodies[i + 5] || 0, bodies[i + 6] ?? 1);
      bo += 14;
    }
    off += FIGHTER_BYTES;
  }

  u8[off] = projectiles.length; off++;
  for (const p of projectiles) {
    u8[off] = p.slot || 0;
    writePos(view, off + 2, p.x, p.y, p.z);
    writeQuat(view, off + 8, p.qx, p.qy, p.qz, p.qw);
    off += 18;
  }
  u8[off] = props.length; off++;
  for (const p of props) {
    u8[off] = p.idx || 0;
    writePos(view, off + 2, p.x, p.y, p.z);
    writeQuat(view, off + 8, p.qx, p.qy, p.qz, p.qw);
    off += 18;
  }
  return buf;
}

export function decodeSnapshot(data) {
  const buf = data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  if (buf.byteLength < SNAP_HEADER + 5 * FIGHTER_BYTES + 2) return null;
  const view = new DataView(buf);
  const u8 = new Uint8Array(buf);
  if (u8[0] !== 0x02 || u8[1] !== 1) return null;
  const snap = {
    phase: ID_TO_PHASE[u8[2]] || 'fighting',
    round: u8[3],
    phaseTimer: u8[4],
    wins: [u8[5], u8[6], u8[7], u8[8], u8[9]],
    breakBits: view.getUint32(10, true),
    hostTime: view.getFloat64(14, true),
    seq: view.getUint16(22, true),
    fighters: [],
    projectiles: [],
    props: [],
  };
  let off = SNAP_HEADER;
  for (let s = 0; s < 5; s++) {
    const bodies = new Float32Array(77);
    let bo = off + 8;
    for (let b = 0; b < 11; b++) {
      readPos(view, bo, bodies, b * 7);
      readQuat(view, bo + 6, bodies, b * 7 + 3);
      bo += 14;
    }
    snap.fighters.push({
      flags: u8[off],
      grabbedBy: view.getInt8(off + 1),
      grabbingWhom: view.getInt8(off + 2),
      escape: u8[off + 3],
      control: u8[off + 4],
      bodies,
    });
    off += FIGHTER_BYTES;
  }
  const pCount = Math.min(u8[off] || 0, MAX_PROJECTILES); off++;
  for (let i = 0; i < pCount; i++) {
    const q = new Float32Array(4);
    readQuat(view, off + 8, q, 0);
    snap.projectiles.push({
      slot: u8[off],
      x: view.getInt16(off + 2, true) / 100,
      y: view.getInt16(off + 4, true) / 100,
      z: view.getInt16(off + 6, true) / 100,
      qx: q[0], qy: q[1], qz: q[2], qw: q[3],
    });
    off += 18;
  }
  if (off < u8.length) {
    const prCount = Math.min(u8[off] || 0, MAX_PROPS); off++;
    for (let i = 0; i < prCount; i++) {
      const q = new Float32Array(4);
      readQuat(view, off + 8, q, 0);
      snap.props.push({
        idx: u8[off],
        x: view.getInt16(off + 2, true) / 100,
        y: view.getInt16(off + 4, true) / 100,
        z: view.getInt16(off + 6, true) / 100,
        qx: q[0], qy: q[1], qz: q[2], qw: q[3],
      });
      off += 18;
    }
  }
  return snap;
}

// ---- Input frames -----------------------------------------------------------

const BTN_JUMP = 1, BTN_PUNCH = 2, BTN_GRAB = 4, BTN_GRAB_HELD = 8, BTN_SPECIAL = 16;

export function encodeInput(input, seq) {
  const buf = new ArrayBuffer(6);
  const u8 = new Uint8Array(buf);
  const view = new DataView(buf);
  u8[0] = 0x01;
  view.setUint16(1, seq & 0xffff, true);
  let btns = 0;
  if (input.jump) btns |= BTN_JUMP;
  if (input.punch) btns |= BTN_PUNCH;
  if (input.grab) btns |= BTN_GRAB;
  if (input.grabHeld) btns |= BTN_GRAB_HELD;
  if (input.special) btns |= BTN_SPECIAL;
  u8[3] = btns;
  view.setInt8(4, Math.max(-127, Math.min(127, Math.round((input.moveX || 0) * 127))));
  view.setInt8(5, Math.max(-127, Math.min(127, Math.round((input.moveZ || 0) * 127))));
  return buf;
}

/** Decode a server-relayed input frame [kind, seat, seq u16, buttons, mx, mz]. */
export function decodeInputRelay(data) {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (u8.length !== 7 || u8[0] !== 0x01) return null;
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const btns = u8[4];
  return {
    slot: u8[1],
    seq: view.getUint16(2, true),
    input: {
      jump: !!(btns & BTN_JUMP),
      punch: !!(btns & BTN_PUNCH),
      grab: !!(btns & BTN_GRAB),
      grabHeld: !!(btns & BTN_GRAB_HELD),
      special: !!(btns & BTN_SPECIAL),
      moveX: view.getInt8(5) / 127,
      moveZ: view.getInt8(6) / 127,
    },
  };
}

// ---- Combat event frames ----------------------------------------------------

const EVENT_IDS = {
  punch: 0, grab: 1, escape: 2, throw: 3, special: 4, special_hit: 5,
  eliminated: 6, land: 7, fall_start: 8, fall_recovered: 9,
  round_end: 10, round_start: 11, fight_start: 12, match_end: 13,
};
const EVENT_NAMES = Object.keys(EVENT_IDS).sort((a, b) => EVENT_IDS[a] - EVENT_IDS[b]);

/** Returns an ArrayBuffer, or null for events that are not relayed. */
export function encodeEvent(ev) {
  const id = EVENT_IDS[ev?.type];
  if (id === undefined) return null;
  const buf = new ArrayBuffer(9);
  const view = new DataView(buf);
  const u8 = new Uint8Array(buf);
  u8[0] = 0x03;
  u8[1] = id;
  const a = ev.victim ?? -1;
  const b = ev.attacker ?? ev.winner ?? -1;
  let c = -1;
  if (ev.type === 'round_end' || ev.type === 'round_start' || ev.type === 'fight_start') c = ev.round ?? -1;
  if (ev.type === 'special') c = ev.charId === 'filmy_hero' ? 1 : 0;
  view.setInt8(2, a);
  view.setInt8(3, b);
  view.setInt8(4, c);
  view.setFloat32(5, ev.strength ?? 0, true);
  return buf;
}

export function decodeEvent(data) {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (u8.length !== 9 || u8[0] !== 0x03) return null;
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const type = EVENT_NAMES[u8[1]];
  if (!type) return null;
  const a = view.getInt8(2), b = view.getInt8(3), c = view.getInt8(4);
  const ev = { type, strength: view.getFloat32(5, true) };
  if (type === 'special') {
    ev.attacker = b;
    ev.charId = c === 1 ? 'filmy_hero' : 'gym_anna';
  } else if (type === 'round_end' || type === 'match_end') {
    ev.winner = b < 0 ? null : b;
    ev.round = c >= 0 ? c : undefined;
  } else if (type === 'round_start' || type === 'fight_start') {
    ev.round = c;
  } else {
    ev.victim = a;
    ev.attacker = b;
  }
  return ev;
}
