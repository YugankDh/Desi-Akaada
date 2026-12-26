import { createPhysicsWorld } from './sim/physics/physicsWorld.js';
import { buildRagdoll } from './sim/physics/ragdollBuilder.js';
import { createCombatSystem } from './sim/combat/combatSystem.js';
import { CHARACTER_CONFIGS } from './sim/characters/characterConfig.js';
import { ARENA_CONFIG } from './sim/config.js';
import { createRooftopArena } from './sim/arena/rooftopArena.js';
import { createWeddingArena } from './sim/arena/weddingArena.js';
import { createRailwayStationArena } from './sim/arena/railwayArena.js';
import { createBazaarArena } from './sim/arena/bazaarArena.js';
import {
  BODY_ORDER, FLAG_ELIMINATED, FLAG_STUNNED, FLAG_PUNCHING, FLAG_FALLING,
  FLAG_SPECIAL_READY, FLAG_GRABBING, FLAG_GRABBED,
  CONTROL_OFF, CONTROL_HUMAN, CONTROL_BOT,
  encodeSnapshot, encodeEvent,
} from './sim/net/snapshotCodec.js';

// Server roster — names must match the browser client's roster
// (src/game/sceneManager.js + src/game/net/onlineClient.js ROSTER_META).
export const SERVER_ROSTER = [
  { characterId: 'filmy_hero', displayName: 'CHAI WALA', badgeColor: '#d92638' },
  { characterId: 'gym_anna', displayName: 'KBC WALA', badgeColor: '#ff9f1c' },
  { characterId: 'filmy_hero', displayName: 'DHAI KILO KA HAATH', badgeColor: '#00a896' },
  { characterId: 'gym_anna', displayName: 'CHAMPAK CHACHA', badgeColor: '#6c5ce7' },
  { characterId: 'filmy_hero', displayName: 'PATHAAN', badgeColor: '#c9a24b' },
];

const ARENA_BUILDERS = {
  rooftop: createRooftopArena,
  wedding: createWeddingArena,
  railway: createRailwayStationArena,
  bazaar: createBazaarArena,
};

const FIXED_DT = 1 / 60;
const SNAPSHOT_INTERVAL_SEC = 1 / 30;
const INPUT_STALE_MS = 400;
const TAKEOVER_GRACE_MS = 6000;
const ZERO_INPUT = Object.freeze({
  moveX: 0, moveZ: 0, jump: false, punch: false, grab: false, grabHeld: false, special: false,
});

// Headless stand-ins: the copied combat system never renders, so its scene
// and projectile "meshes" only need to accept add/remove calls.
const DUMMY_SCENE = { add() {}, remove() {} };
const DUMMY_INPUT_MANAGER = { samplePlayer: () => ({ ...ZERO_INPUT }) };

function plainCharacter(entry) {
  const base = CHARACTER_CONFIGS[entry.characterId];
  return {
    id: entry.characterId,
    scale: ARENA_CONFIG.characterScale,
    config: { ...base, name: entry.displayName, accentColor: entry.badgeColor },
  };
}

/**
 * One authoritative match: a private Rapier world + combat system stepped
 * at a fixed 60 Hz, publishing binary snapshots at 30 Hz to the room.
 * No player's device runs any of this.
 */
export class MatchSim {
  constructor(room, broadcastBinary) {
    this.room = room;
    this.broadcastBinary = broadcastBinary;
    this.physics = null;
    this.arena = null;
    this.ragdolls = [];
    this.combat = null;
    this.timer = null;
    this.lastTime = 0;
    this.accumulator = 0;
    this.snapAcc = 1;
    this.snapSeq = 0;
    this.elapsed = 0;
    this.lastSnapshot = null;
    this.inputs = [null, null, null, null, null]; // {input, seq, wall}
    this.offlineSince = [null, null, null, null, null];
    this.seatModes = null;
    this.disposed = false;
  }

  async init() {
    const builder = ARENA_BUILDERS[this.room.arena] || ARENA_BUILDERS.rooftop;
    this.arena = builder();

    const spawnPoints = [...(this.arena.spawnPoints || ARENA_CONFIG.spawnPoints)];
    while (spawnPoints.length < SERVER_ROSTER.length) {
      const src = spawnPoints[spawnPoints.length % spawnPoints.length];
      spawnPoints.push({ x: src.x + 1.6, y: src.y, z: src.z, facing: src.facing });
    }
    for (let i = spawnPoints.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [spawnPoints[i], spawnPoints[j]] = [spawnPoints[j], spawnPoints[i]];
    }
    this.spawnPoints = spawnPoints;

    this.physics = await createPhysicsWorld(this.arena.colliders);
    const characters = SERVER_ROSTER.map((entry) => plainCharacter(entry));
    this.ragdolls = characters.map((ch, i) => buildRagdoll(this.physics, ch, i, spawnPoints[i]));

    this.combat = createCombatSystem(this.physics, DUMMY_SCENE, this.ragdolls, (ev) => {
      if (ev.type === 'reset' || ev.type === 'round_start') {
        try { this.arena.resetInteractives?.(); } catch { /* cosmetic */ }
      }
      const buf = encodeEvent(ev);
      if (buf) this.broadcastBinary(Buffer.from(buf));
    }, { spawnPoints, bounds: this.arena.bounds });

    this.arena.attachDynamicProps?.(this.physics);

    this.refreshModes(true);
    this.combat.setControlModes(this.seatModes, (slot) => this.provider(slot));
    this.combat.resetAll({ countdown: true });

    this.lastTime = performance.now();
    this.timer = setInterval(() => this.tickLoop(), 1000 / 60);
    this.captureSnapshot();
    return this;
  }

  // ---- seat modes / inputs -------------------------------------------------

  refreshModes(force = false) {
    const now = Date.now();
    const modes = [...(this.seatModes || Array(5).fill('off'))];
    let changed = force;
    for (let s = 0; s < 5; s++) {
      const info = this.room.seats[s];
      if (info?.claimed && info.present) {
        if (modes[s] !== 'remote') { modes[s] = 'remote'; changed = true; }
        this.offlineSince[s] = null;
      } else if (modes[s] === 'remote' && info?.claimed) {
        // Just disconnected (or tab hidden): brief grace, then bot takes over.
        if (this.offlineSince[s] == null) this.offlineSince[s] = now;
        else if (now - this.offlineSince[s] > TAKEOVER_GRACE_MS) {
          modes[s] = this.room.botsFill ? 'bot' : 'off';
          this.offlineSince[s] = null;
          changed = true;
        }
      } else {
        const want = this.room.botsFill ? 'bot' : 'off';
        if (modes[s] !== want) { modes[s] = want; changed = true; }
      }
    }
    this.seatModes = modes;
    if (changed && this.combat) {
      this.combat.setControlModes(this.seatModes, (slot) => this.provider(slot));
    }
  }

  setInput(seat, seq, input) {
    if (!Number.isInteger(seat) || seat < 0 || seat > 4) return;
    const prev = this.inputs[seat];
    if (prev) {
      const diff = (seq - prev.seq) & 0xffff;
      if (diff === 0 || diff >= 0x8000) return; // stale/duplicate frame
    }
    this.inputs[seat] = { input: { ...input }, seq, wall: Date.now() };
  }

  provider(slot) {
    const rec = this.inputs[slot];
    if (!rec) return { ...ZERO_INPUT };
    if (Date.now() - rec.wall > INPUT_STALE_MS) return { ...ZERO_INPUT };
    const inp = { ...rec.input };
    // Edge-triggered buttons fire once per packet; holding keeps move/grabHeld.
    rec.input.jump = false;
    rec.input.punch = false;
    rec.input.grab = false;
    rec.input.special = false;
    return inp;
  }

  // ---- fixed-step loop ------------------------------------------------------

  tickLoop() {
    if (this.disposed || !this.combat) return;
    const now = performance.now();
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (dt > 0.25) dt = 0.25;
    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < 4) {
      this.step(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps++;
    }
    if (steps >= 4) this.accumulator = 0; // shed backlog instead of spiral-of-death
  }

  step(dt) {
    this.refreshModes();
    this.combat.step(dt, DUMMY_INPUT_MANAGER, 'bots');
    this.physics.step(dt);
    this.combat.enforceVelocityEnvelope?.();
    try {
      this.arena.updateBreakables?.(this.combat.getFighterDynamics(), this.elapsed);
    } catch { /* breakables are cosmetic on the server */ }
    this.elapsed += dt;

    this.snapAcc += dt;
    if (this.snapAcc >= SNAPSHOT_INTERVAL_SEC) {
      this.snapAcc = 0;
      this.captureSnapshot();
    }
  }

  captureSnapshot() {
    if (!this.combat || !this.ragdolls.length) return this.lastSnapshot;
    const status = this.combat.getStatus();
    const fighters = this.ragdolls.map((rag, slot) => {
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
        control: mode === 'remote' ? CONTROL_HUMAN : mode === 'bot' ? CONTROL_BOT : CONTROL_OFF,
        bodies,
      };
    });

    let breakBits = 0;
    const breakables = this.arena.breakables || [];
    for (let i = 0; i < Math.min(32, breakables.length); i++) {
      if (breakables[i]?.broken) breakBits |= (1 << i);
    }

    const props = [];
    const aprops = Array.isArray(this.arena.props) ? this.arena.props : [];
    for (let i = 0; i < aprops.length && props.length < 24; i++) {
      const p = aprops[i];
      if (!p?.body) continue;
      const t = p.body.translation();
      const q = p.body.rotation();
      props.push({ idx: i, x: t.x, y: t.y, z: t.z, qx: q.x, qy: q.y, qz: q.z, qw: q.w });
    }

    const head = status[0] || {};
    const buf = encodeSnapshot({
      phase: head.phase || 'fighting',
      round: head.round || 1,
      phaseTimer: head.phaseTimer || 0,
      wins: status.map((s) => s.wins || 0),
      breakBits,
      hostTime: Date.now() / 1000,
      seq: (this.snapSeq = (this.snapSeq + 1) & 0xffff),
      fighters,
      projectiles: this.combat.getProjectilesForSync(),
      props,
    });
    this.lastSnapshot = Buffer.from(buf);
    this.broadcastBinary(this.lastSnapshot);
    return this.lastSnapshot;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    try { this.combat?.dispose?.(); } catch { /* noop */ }
    for (const rag of this.ragdolls) {
      try { rag.dispose?.(); } catch { /* noop */ }
    }
    try { this.arena?.dispose?.(); } catch { /* noop */ }
    try { this.physics?.dispose?.(); } catch { /* noop */ }
    this.combat = null;
    this.ragdolls = [];
  }
}

export async function createMatchSim(room, broadcastBinary) {
  const sim = new MatchSim(room, broadcastBinary);
  await sim.init();
  return sim;
}
