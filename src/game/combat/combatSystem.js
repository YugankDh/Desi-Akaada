import * as THREE from 'https://esm.sh/three@0.170.0';
import { ARENA_CONFIG, MATCH_RULES } from '../config.js';
import { getProjectileCollisionGroups, packCollisionGroups, COLLISION_BITS } from '../physics/physicsWorld.js';

const _bodyQuat = new THREE.Quaternion();
const _hipsQuat = new THREE.Quaternion();
const _targetQuat = new THREE.Quaternion();
const _localQuat = new THREE.Quaternion();
const _errQuat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _axis = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _forward = new THREE.Vector3();
const _tmpVec = new THREE.Vector3();
const _tmpVec2 = new THREE.Vector3();

/**
 * Critically damped quaternion pose steering (mass- & inertia-independent!).
 * Smoothly blends a rigid body's angular velocity toward its target orientation
 * instead of applying raw exploding torques. Zero vibration, zero pretzel folding,
 * while still allowing full limp ragdoll knockouts when strength drops during stun.
 */
function steerBodyToRotation(body, targetQuat, kp, blend, maxAngSpeed = 9.0) {
  if (blend <= 0.001) return;

  const r = body.rotation();
  _bodyQuat.set(r.x, r.y, r.z, r.w);

  _errQuat.copy(targetQuat).multiply(_bodyQuat.invert());
  if (_errQuat.w < 0) {
    _errQuat.x = -_errQuat.x;
    _errQuat.y = -_errQuat.y;
    _errQuat.z = -_errQuat.z;
    _errQuat.w = -_errQuat.w;
  }

  const sinHalf = Math.sqrt(
    _errQuat.x * _errQuat.x + _errQuat.y * _errQuat.y + _errQuat.z * _errQuat.z
  );

  let wx = 0;
  let wy = 0;
  let wz = 0;
  if (sinHalf > 0.001) {
    const angle = 2 * Math.atan2(sinHalf, _errQuat.w);
    _axis.set(_errQuat.x / sinHalf, _errQuat.y / sinHalf, _errQuat.z / sinHalf);
    const speed = Math.min(angle * kp, maxAngSpeed);
    wx = _axis.x * speed;
    wy = _axis.y * speed;
    wz = _axis.z * speed;
  }

  const av = body.angvel();
  const t = Math.min(1, blend);
  body.setAngvel(
    {
      x: av.x + (wx - av.x) * t,
      y: av.y + (wy - av.y) * t,
      z: av.z + (wz - av.z) * t,
    },
    true
  );
}

/**
 * Helper to steer a limb relative to the fighter's facing yaw using local XYZ Euler angles.
 * Note: Character faces +Z, limbs hang down along -Y:
 *   - negative pitch (rx < 0) swings limb FORWARD (+Z) / UP
 *   - positive pitch (rx > 0) swings limb BACKWARD (-Z)
 */
function steerLimbPose(body, yawQuat, rx, ry, rz, kp, blend, maxSpeed = 10.0) {
  _euler.set(rx, ry, rz, 'YXZ');
  _localQuat.setFromEuler(_euler);
  _targetQuat.copy(yawQuat).multiply(_localQuat);
  steerBodyToRotation(body, _targetQuat, kp, blend, maxSpeed);
}

const CORE_BODY_NAMES = ['hips', 'torso'];
const LIMB_BODY_NAMES = [
  'leftUpperArm', 'rightUpperArm', 'leftForearm', 'rightForearm',
  'leftThigh', 'rightThigh', 'leftShin', 'rightShin',
];

/** Soft-clamp a body's angular speed (anti helicopter-spin / infinite tumble). */
function clampAngularSpeed(body, maxSpeed) {
  const av = body.angvel();
  const m = Math.hypot(av.x, av.y, av.z);
  if (m > maxSpeed && m > 0.001) {
    const f = maxSpeed / m;
    body.setAngvel({ x: av.x * f, y: av.y * f, z: av.z * f }, true);
  }
}

/** Soft-clamp a body's horizontal speed (vertical momentum untouched). */
function clampHorizontalSpeed(body, maxSpeed) {
  const v = body.linvel();
  const m = Math.hypot(v.x, v.z);
  if (m > maxSpeed && m > 0.001) {
    const f = maxSpeed / m;
    body.setLinvel({ x: v.x * f, y: v.y, z: v.z * f }, true);
  }
}

/** Generous vertical clamp: kills solver-pop launches (vy 30+) while leaving
 *  jumps (~10), throws (~5 up) and real falls (to ~-24 before killY) intact. */
function clampVerticalSpeed(body, minVy = -26, maxVy = 13) {
  const v = body.linvel();
  if (v.y > maxVy || v.y < minVy) {
    body.setLinvel({ x: v.x, y: THREE.MathUtils.clamp(v.y, minVy, maxVy), z: v.z }, true);
  }
}

/**
 * Creates a lightweight 3D mesh for the launched special projectile.
 *//**
 * Creates a lightweight 3D mesh for the launched special projectile.
 */
function createProjectileMesh(characterId) {
  const g = new THREE.Group();
  const geometries = [];
  const materials = [];

  const track = (geo, mat) => {
    geometries.push(geo);
    materials.push(mat);
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    return m;
  };

  if (characterId === 'filmy_hero') {
    // Giant Flying Chappal!
    const sole = track(
      new THREE.BoxGeometry(0.46, 0.11, 0.94),
      new THREE.MeshStandardMaterial({ color: 0x0088cc, roughness: 0.6 })
    );
    const top = track(
      new THREE.BoxGeometry(0.4, 0.04, 0.86),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 })
    );
    top.position.y = 0.06;
    const strapL = track(
      new THREE.BoxGeometry(0.08, 0.15, 0.42),
      new THREE.MeshStandardMaterial({ color: 0xffd000, roughness: 0.55 })
    );
    strapL.position.set(-0.1, 0.12, -0.05);
    strapL.rotation.y = 0.42;
    const strapR = strapL.clone();
    strapR.position.x = 0.1;
    strapR.rotation.y = -0.42;
    g.add(sole, top, strapL, strapR);
  } else {
    // Oversized Dumbbell!
    const bar = track(
      new THREE.CylinderGeometry(0.06, 0.06, 1.0, 8),
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.28, metalness: 0.8 })
    );
    bar.rotation.z = Math.PI / 2;
    g.add(bar);
    [-0.4, 0.4].forEach((px) => {
      const plate = track(
        new THREE.CylinderGeometry(0.3, 0.3, 0.18, 8),
        new THREE.MeshStandardMaterial({ color: 0x262930, roughness: 0.45, metalness: 0.6 })
      );
      plate.rotation.z = Math.PI / 2;
      plate.position.x = px;
      g.add(plate);
    });
  }

  return {
    mesh: g,
    dispose: () => {
      geometries.forEach((geo) => geo.dispose());
      materials.forEach((mat) => mat.dispose());
    },
  };
}

/**
 * Manages active-ragdoll movement, jumping, punching, grab/hold/drag/throw,
 * special projectiles, AI bot sparring, and ring-out checks.
 */
export function createCombatSystem(physicsWorld, scene, ragdolls, onEvent, options = {}) {
  const { rapier, world } = physicsWorld;
  const projectiles = [];
  // Online host control override (see src/NETWORKING.md): when set, each
  // seat's input source is modes[slot] = 'p1' | 'remote' | 'bot' | 'off'
  // instead of the local aiMode rules. 'remote' inputs come from
  // remoteInputProvider(slot) (host client, fed by the room server relay).
  let controlModes = null;
  let remoteInputProvider = null;
  const remoteProjectiles = []; // cosmetic puppet projectiles {slot, visual}
  // Per-arena overrides (Wedding Venue etc.). Defaults reproduce the original
  // Jaipur Rooftop behaviour exactly: config spawns + centered deck bounds.
  const spawnPoints = options.spawnPoints || ARENA_CONFIG.spawnPoints;
  const arenaBounds = options.bounds || {
    minX: -(ARENA_CONFIG.width * 0.5 + 0.3),
    maxX: ARENA_CONFIG.width * 0.5 + 0.3,
    minZ: -(ARENA_CONFIG.depth * 0.5 + 0.3),
    maxZ: ARENA_CONFIG.depth * 0.5 + 0.3,
    floorY: 0,
  };
  // Lowest playable surface Y for the fall-audio body gate (railway track
  // bed is -0.9; decks/lanes/lawn are 0).
  const fallLevelY = arenaBounds.floorY ?? 0;

  const states = ragdolls.map((rag, i) => ({
    slotIndex: i,
    ragdoll: rag,
    facingYaw: spawnPoints[i]?.facing ?? ARENA_CONFIG.spawnPoints[i]?.facing ?? 0,
    walkPhase: i * 1.4,
    grounded: false,
    eliminated: false,
    isFalling: false,
    fallAudioStarted: false,
    stunTimer: 0,
    punchTimer: 0,
    punchCooldown: 0,
    punchHand: 'right',
    punchHitIds: new Set(),
    punchWindupTimer: 0,
    punchRecoveryTimer: 0,
    punchLanded: false,
    jumpCooldown: 0,
    grabJoint: null,
    grabJointLeft: null,
    grabbedSlot: null,
    grabbedBySlot: null,
    grabbedBodyName: null,
    escapeProgress: 0,
    grabCooldown: 0,
    grabHoldTimer: 0,
    grabLiftT: 0,
    grabFromTorsoY: 0,
    grabFromHipsY: 0,
    grabFromHeadY: 0,
    grabFromTorsoX: 0,
    grabFromTorsoZ: 0,
    grabFromHipsX: 0,
    grabFromHipsZ: 0,
    grabFromHeadX: 0,
    grabFromHeadZ: 0,
    grabAirTimer: 0,
    aiGrabHoldTimer: 0,
    aiGrabHoldDuration: 0,
    specialCooldown: 0,
    aiDecisionTimer: 0,
    aiStrafeDir: i % 2 === 0 ? 1 : -1,
    aiEscapeTimer: 0,
    aiStuckTimer: 0,
    lastHitBy: null,
    // Movement/combat polish state
    elapsed: 0,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    recoverTimer: 0,
    prevJumpHeld: false,
    prevPunchHeld: false,
    prevGrabHeld: false,
    prevSpecialHeld: false,
    leanPitch: 0,
    leanRoll: 0,
    leanKickPitch: 0,
    leanKickRoll: 0,
    airFallSpeed: 0,
    airborneBoostTimer: 0,
    stepUpTimer: 0,
    blockedTimer: 0,
    turnRate: 0,
    lastPunchAt: -9,
    smoothGroundY: null,
    hitDist: null,
  }));

  // ---- Match / round state (P0: ring-out elimination + best-of rounds) ----
  // phase: 'fighting' | 'roundEnd' | 'countdown' | 'matchEnd'
  let phase = 'fighting';
  let phaseTimer = 0;
  let finishedRound = 1; // round most recently completed (for roundEnd/matchEnd banner)
  const roundWins = states.map(() => 0);
  const ZERO_INPUT = { moveX: 0, moveZ: 0, jump: false, punch: false, grab: false, grabHeld: false, special: false };
  // Elimination happens at killY (-30), the ORIGINAL full falling distance
  // (cutting the fall short would chop the fall clip, so don't). The
  // falling-audio fade itself is now mapped over a span stretched past
  // killY (gate depth ~-1.5 -> -60 in audio/index.js) so it plays slower
  // and stays clearly audible at elimination, and the elimination stop
  // defers its tail until the clip has been audible 2s (audio/index.js).
  const DROP_OUT_Y = ARENA_CONFIG.killY;
  // Camera framing exclusion is SEPARATE from isFalling: isFalling fires the
  // moment hips cross the original deck's XZ bounds (fall audio), which also
  // happens mid-jump on the far north/upper tier. A fighter must stay in the
  // camera frame while merely airborne above the deck, and only drop out of
  // framing once actually under the map — hips below the deck underside
  // (-deckThickness = -1.2), with a small margin.
  const CAMERA_UNDER_MAP_Y = -1.5;

  function currentRound() {
    return roundWins.reduce((a, b) => a + b, 0) + 1;
  }

  function eliminateFighter(st) {
    if (st.eliminated) return;
    st.eliminated = true;
    // A falling-out fighter must never keep holding (or be held by) anyone.
    if (st.grabbedSlot !== null) releaseGrab(st, false);
    if (st.grabbedBySlot !== null) {
      const grabber = states[st.grabbedBySlot];
      if (grabber && grabber.grabbedSlot === st.slotIndex) releaseGrab(grabber, false);
      st.grabbedBySlot = null;
    }
    onEvent?.({ type: 'eliminated', victim: st.slotIndex, attacker: st.lastHitBy });
  }

  // While kinematically carried, the victim doesn't collide with the
  // carrier (their contact otherwise presses the carrier over during long
  // holds — measured late tip-overs at ~1.8s). Original groups are saved
  // on the victim state and restored in releaseGrab (incl. reset paths,
  // which all funnel through releaseGrab).
  function setCarryCollisionExclusion(holderSt, victimSt, exclude) {
    const holderBit = 1 << (COLLISION_BITS.fighterBase + holderSt.slotIndex);
    if (exclude) {
      victimSt._carryGroups = [];
      for (const b of Object.values(victimSt.ragdoll.bodies)) {
        for (let i = 0; i < b.numColliders(); i++) {
          const col = b.collider(i);
          const orig = col.collisionGroups();
          victimSt._carryGroups.push({ col, orig });
          const membership = (orig >>> 16) & 0xffff;
          const filter = (orig & 0xffff) & ~holderBit;
          col.setCollisionGroups(packCollisionGroups(membership, filter));
        }
      }
    } else if (victimSt._carryGroups) {
      for (const { col, orig } of victimSt._carryGroups) col.setCollisionGroups(orig);
      victimSt._carryGroups = null;
    }
  }

  function releaseGrab(st, withThrow = false, throwDir = null, throwPower = 1) {
    if (!st.grabJoint && !st.grabJointLeft) return;
    const victimSlot = st.grabbedSlot;
    if (st.grabJoint && typeof st.grabJoint === 'object') {
      world.removeImpulseJoint(st.grabJoint, true);
    }
    st.grabJoint = null;
    if (st.grabJointLeft && typeof st.grabJointLeft === 'object') {
      world.removeImpulseJoint(st.grabJointLeft, true);
    }
    st.grabJointLeft = null;
    st.grabbedSlot = null;
    st.grabbedBodyName = null;
    st.grabHoldTimer = 0;
    st.grabLiftT = 0;
    st.grabAirTimer = 0;
    st.grabTiltTimer = 0;
    // A throw costs a longer re-grab lockout than a soft drop/escape.
    st.grabCooldown = withThrow ? 2.0 : 1.8;

    if (victimSlot !== null && states[victimSlot]) {
      const victim = states[victimSlot];
      setCarryCollisionExclusion(st, victim, false);
      victim.grabbedBySlot = null;
      victim.escapeProgress = 0;

      if (withThrow) {
        const dir = throwDir
          ? throwDir.clone().normalize()
          : new THREE.Vector3(Math.sin(st.facingYaw), 0, Math.cos(st.facingYaw));

        const force = 3.15 * throwPower;
        victim.ragdoll.bodies.torso.applyImpulse(
          { x: dir.x * force, y: 2.8 * throwPower, z: dir.z * force },
          true
        );
        victim.ragdoll.bodies.hips.applyImpulse(
          { x: dir.x * force * 0.6, y: 1.75 * throwPower, z: dir.z * force * 0.6 },
          true
        );
        victim.stunTimer = Math.max(victim.stunTimer, Math.min(0.55, 0.22 + 0.33 * throwPower));
        // Bounded launch: strong but capped speed/spin, then the normal
        // safety envelope takes over as airborneBoostTimer expires.
        clampHorizontalSpeed(victim.ragdoll.bodies.torso, 9.0);
        clampHorizontalSpeed(victim.ragdoll.bodies.hips, 9.0);
        clampHorizontalSpeed(victim.ragdoll.bodies.head, 8.0);
        clampAngularSpeed(victim.ragdoll.bodies.torso, 4.2);
        clampAngularSpeed(victim.ragdoll.bodies.hips, 4.2);
        clampAngularSpeed(victim.ragdoll.bodies.head, 5.0);
        victim.airborneBoostTimer = 0.5;
        victim.leanKickPitch += 0.55;
        victim.leanKickRoll += 0.3 * Math.sign(Math.sin(st.facingYaw) || 1);
        victim.lastHitBy = st.slotIndex;
        onEvent?.({ type: 'throw', attacker: st.slotIndex, victim: victimSlot, strength: throwPower });
      }
    }
  }

  function tryGrab(st) {
    if (st.grabCooldown > 0 || st.stunTimer > 0.25) return;
    // A held victim cannot grab ANYONE (no grab-backs / chain-grab joint
    // fights): while grabbed, their only outs are jump-mash escape and
    // movement struggle (see the grabbedBySlot block in stepFighter).
    if (st.grabbedBySlot !== null) return;
    // Grounded grappling only (coyote window included): no mid-air yoinks.
    if (!st.grounded && st.coyoteTimer <= 0) return;

    const handPos = st.ragdoll.getHandWorldPos('right');
    const torsoCenter = st.ragdoll.getWorldCenter();
    const reach = 1.25;

    let bestVictim = null;
    let bestBodyName = null;
    let bestDist = reach;

    for (const other of states) {
      if (other.slotIndex === st.slotIndex || other.eliminated) continue;
      if (other.grabbedSlot !== null) continue; // already holding someone else
      if (other.grabbedBySlot !== null) continue; // already held: no double-grabs on one victim
      if (other.stunTimer > 0.55) continue; // just-thrown grace: no grab<->throw loops
      const oc = other.ragdoll.getWorldCenter();
      const toGx = oc.x - torsoCenter.x, toGz = oc.z - torsoCenter.z;
      const toGLen = Math.hypot(toGx, toGz) || 1;
      if ((toGx / toGLen) * Math.sin(st.facingYaw) + (toGz / toGLen) * Math.cos(st.facingYaw) < 0.05) continue;
      for (const bName of ['torso', 'head', 'hips']) {
        const bp = other.ragdoll.bodies[bName].translation();
        const dHand = handPos.distanceTo(_tmpVec.set(bp.x, bp.y, bp.z));
        const dCenter = torsoCenter.distanceTo(_tmpVec);
        const d = Math.min(dHand, dCenter * 0.9);
        if (d < bestDist) {
          bestDist = d;
          bestVictim = other;
          bestBodyName = bName;
        }
      }
    }

    if (!bestVictim) return;

    // Overhead wrestling military-press grab:
    // Right hand holds victim's TORSO, left hand holds victim's HIPS
    // so they are hoisted horizontally straight over the grabber's head!
    // Kinematic carry: NO physical grip joints. Jointed carries kept
    // somersaulting the holder (creation snap across the hand->centre
    // gap, then constant tension because arms can't reach the victim's
    // centres overhead) — dropped in ~50% of grabs no matter the drive
    // tuning. The PD drive below already puts/keeps the victim in the
    // overhead slot; hands are pose-steered up to "grip" the underside.
    // st.grabJoint/grabJointLeft are boolean markers for the hold state.
    st.grabJoint = true;
    st.grabJointLeft = true;
    st.grabbedSlot = bestVictim.slotIndex;
    st.grabbedBodyName = 'torso';
    st.grabHoldTimer = 0;
    // Hoist ramp: the overhead drive eases the victim from their grab-height
    // up to the carry slot over ~0.45s instead of yanking them (and the
    // grabber, via the grip joints) upward in a few frames.
    st.grabLiftT = 0;
    st.grabFromTorsoY = bestVictim.ragdoll.bodies.torso.translation().y;
    st.grabFromHipsY = bestVictim.ragdoll.bodies.hips.translation().y;
    st.grabFromHeadY = bestVictim.ragdoll.bodies.head.translation().y;
    st.grabFromTorsoX = bestVictim.ragdoll.bodies.torso.translation().x;
    st.grabFromTorsoZ = bestVictim.ragdoll.bodies.torso.translation().z;
    st.grabFromHipsX = bestVictim.ragdoll.bodies.hips.translation().x;
    st.grabFromHipsZ = bestVictim.ragdoll.bodies.hips.translation().z;
    st.grabFromHeadX = bestVictim.ragdoll.bodies.head.translation().x;
    st.grabFromHeadZ = bestVictim.ragdoll.bodies.head.translation().z;
    st.grabAirTimer = 0;
    st.grabTiltTimer = 0;
    bestVictim.grabbedBySlot = st.slotIndex;
    setCarryCollisionExclusion(st, bestVictim, true);
    bestVictim.escapeProgress = 0;
    bestVictim.punchWindupTimer = 0; // seized mid-windup: no punch-out while held
    bestVictim.punchTimer = 0;
    bestVictim.stunTimer = Math.max(bestVictim.stunTimer, 0.35);
    bestVictim.lastHitBy = st.slotIndex;

    onEvent?.({ type: 'grab', attacker: st.slotIndex, victim: bestVictim.slotIndex });
  }

  function spawnSpecialProjectile(st) {
    if (st.specialCooldown > 0 || st.stunTimer > 0.25 || st.eliminated || st.grabbedBySlot !== null) return;
    st.specialCooldown = 2.6;

    const charId = st.ragdoll.character.id;
    const visual = createProjectileMesh(charId);
    const scale = st.ragdoll.scale * 1.15;
    visual.mesh.scale.setScalar(scale);

    const origin = st.ragdoll.getHandWorldPos('right');
    _forward.set(Math.sin(st.facingYaw), 0.14, Math.cos(st.facingYaw)).normalize();
    origin.addScaledVector(_forward, 0.65);

    const bodyDesc = rapier.RigidBodyDesc.dynamic()
      .setTranslation(origin.x, origin.y + 0.35, origin.z)
      .setLinearDamping(0.12)
      .setAngularDamping(0.18)
      .setCcdEnabled(true);
    const body = world.createRigidBody(bodyDesc);

    const colliderDesc =
      charId === 'filmy_hero'
        ? rapier.ColliderDesc.cuboid(0.24 * scale, 0.1 * scale, 0.46 * scale)
        : rapier.ColliderDesc.cuboid(0.5 * scale, 0.3 * scale, 0.3 * scale);

    world.createCollider(
      colliderDesc
        .setDensity(1.8)
        .setRestitution(0.35)
        .setCollisionGroups(getProjectileCollisionGroups(st.slotIndex)),
      body
    );

    const speed = charId === 'filmy_hero' ? 14.5 : 11.2;
    body.setLinvel(
      { x: _forward.x * speed, y: charId === 'filmy_hero' ? 3.8 : 4.8, z: _forward.z * speed },
      true
    );
    body.setAngvel(
      { x: 10, y: charId === 'filmy_hero' ? 18 : 6, z: charId === 'filmy_hero' ? 6 : 12 },
      true
    );

    scene.add(visual.mesh);
    projectiles.push({
      ownerSlot: st.slotIndex,
      charId,
      body,
      visual,
      life: 3.4,
      hitIds: new Set(),
    });

    // Little dramatic throw recoil on attacker
    st.ragdoll.bodies.rightForearm.applyImpulse(
      { x: _forward.x * 2.2, y: 1.4, z: _forward.z * 2.2 },
      true
    );

    onEvent?.({ type: 'special', attacker: st.slotIndex, charId });
  }

  function computeBotInput(st, dt) {
    // If grabbed, bots playfully struggle to escape over ~2-3 seconds so you have to toss them!
    if (st.grabbedBySlot !== null) {
      st.aiEscapeTimer -= dt;
      const tryStruggle = st.aiEscapeTimer <= 0;
      if (tryStruggle) {
        st.aiEscapeTimer = 0.28 + Math.random() * 0.22;
      }
      return {
        moveX: 0,
        moveZ: 0,
        jump: tryStruggle,
        punch: false,
        grab: tryStruggle,
        grabHeld: false,
        special: false,
      };
    }

    st.aiDecisionTimer -= dt;
    if (st.aiDecisionTimer <= 0) {
      st.aiDecisionTimer = 0.6 + Math.random() * 0.9;
      st.aiStrafeDir = Math.random() > 0.5 ? 1 : -1;
    }

    const myPos = st.ragdoll.getWorldCenter();
    let nearest = null;
    let nearestDist = Infinity;

    for (const other of states) {
      if (other.slotIndex === st.slotIndex || other.eliminated) continue;
      const d = myPos.distanceTo(other.ragdoll.getWorldCenter());
      if (d < nearestDist) {
        nearestDist = d;
        nearest = other;
      }
    }

    if (!nearest) {
      return { moveX: 0, moveZ: 0, jump: false, punch: false, grab: false, special: false };
    }

    // Pull back toward the arena centre if dangerously close to an edge.
    // (Per-arena bounds inset — defaults reproduce the rooftop thresholds.)
    const edgeDanger =
      myPos.x < arenaBounds.minX + 1.7 || myPos.x > arenaBounds.maxX - 1.7 ||
      myPos.z < arenaBounds.minZ + 1.7 || myPos.z > arenaBounds.maxZ - 1.7;
    const target = edgeDanger
      ? _tmpVec.set((arenaBounds.minX + arenaBounds.maxX) / 2, 0, (arenaBounds.minZ + arenaBounds.maxZ) / 2)
      : nearest.ragdoll.getWorldCenter();
    const dx = target.x - myPos.x;
    const dz = target.z - myPos.z;
    const len = Math.hypot(dx, dz) || 1;
    let moveX = dx / len;
    let moveZ = dz / len;
    // Separation steering: fighters fight at striking range, not merged into
    // the same point. Two bots both steering at each other's exact centre
    // otherwise walk into overlap and stand interpenetrating forever (the
    // "two bodies stuck in each other" lock). Repulsion from the nearest
    // fighter is additive and ALWAYS applies (also under edge-danger, whose
    // run-to-centre target otherwise routes straight through the opponent
    // they're merged with); below ~0.6 m it overwhelms the approach dir.
    if (nearestDist < 1.15) {
      const awayX = (myPos.x - nearest.ragdoll.getWorldCenter().x);
      const awayZ = (myPos.z - nearest.ragdoll.getWorldCenter().z);
      const awayLen = Math.hypot(awayX, awayZ) || 1;
      const rep = THREE.MathUtils.clamp((1.15 - nearestDist) / 1.15, 0, 1) * 1.6;
      moveX += (awayX / awayLen) * rep;
      moveZ += (awayZ / awayLen) * rep;
      const mLen = Math.hypot(moveX, moveZ) || 1;
      moveX /= mLen;
      moveZ /= mLen;
    }

    // Unstick hop: pinned against a wall/fighter with no progress for over a
    // second → hop (and flip strafe) to break the clinch/wedge.
    const hipsV = st.ragdoll.bodies.hips.linvel();
    const hipsSpeed = Math.hypot(hipsV.x, hipsV.z);
    if (st.grounded && !st.grabbedBySlot && hipsSpeed < 0.4 && nearestDist < 1.6) {
      st.aiStuckTimer = (st.aiStuckTimer || 0) + dt;
    } else {
      st.aiStuckTimer = 0;
    }
    let unstickHop = false;
    if (st.aiStuckTimer > 1.1) {
      unstickHop = true;
      st.aiStuckTimer = 0;
      st.aiStrafeDir = -st.aiStrafeDir;
    }

    // Holding a victim: keep the grab button held, then throw by letting go
    // (K-only scheme) when the bot's hold timer expires — never near an edge.
    const holding = st.grabJoint !== null;
    const grabWanted = !edgeDanger && nearestDist < 1.45 && st.grabCooldown <= 0 && Math.random() < 0.012;
    let punchWanted = !edgeDanger && nearestDist < 1.95 && st.punchCooldown <= 0 && Math.random() < 0.14;
    let grabHeldWanted = grabWanted;
    if (holding) {
      st.aiGrabHoldTimer = (st.aiGrabHoldTimer || 0) + dt;
      if (!st.aiGrabHoldDuration) st.aiGrabHoldDuration = 0.9 + Math.random() * 1.3;
      grabHeldWanted = true;
      punchWanted = false;
      if (!edgeDanger && st.aiGrabHoldTimer >= st.aiGrabHoldDuration) {
        st.aiGrabHoldTimer = 0;
        st.aiGrabHoldDuration = 0.9 + Math.random() * 1.3;
        grabHeldWanted = false; // let go of K = throw
      }
    } else {
      st.aiGrabHoldTimer = 0;
    }

    return {
      moveX,
      moveZ,
      jump: unstickHop || (!edgeDanger && st.grounded && Math.random() < 0.008),
      punch: punchWanted,
      grab: holding ? false : grabWanted,
      grabHeld: grabHeldWanted,
      special: !edgeDanger && nearestDist > 3.2 && nearestDist < 8.5 && st.specialCooldown <= 0 && Math.random() < 0.015,
    };
  }

  function stepFighter(st, input, dt) {
    if (st.eliminated) return;

    const { bodies } = st.ragdoll;
    const hipsPos = bodies.hips.translation();

    // Ring-out / falling detection: isFalling (camera/status) fires the
    // moment the fighter crosses the arena edge. The fall AUDIO is gated
    // separately (below): it used to start at the edge crossing, so it
    // blared even when the fighter jumped/scrambled straight back in.
    const pastEdge =
      hipsPos.x < arenaBounds.minX ||
      hipsPos.x > arenaBounds.maxX ||
      hipsPos.z < arenaBounds.minZ ||
      hipsPos.z > arenaBounds.maxZ ||
      hipsPos.y < -0.25;

    if (pastEdge && !st.isFalling) {
      st.isFalling = true;
    }

    // Fall-audio gate: play only once >=75% of the body (ragdoll body
    // centres) is under the lowest playable level (fallLevelY: deck top 0,
    // railway track bed -0.9) — by then a jump-back is no longer possible.
    // Hysteresis: stop below 50% (climbed back up). The audio fade maps
    // over a stretched span from the gate depth past killY (audio/index.js).
    if (hipsPos.y < fallLevelY + 0.75 || st.fallAudioStarted) {
      let below = 0, total = 0;
      for (const b of Object.values(bodies)) {
        total++;
        if (b.translation().y < fallLevelY) below++;
      }
      const frac = below / total;
      if (frac >= 0.75) {
        if (!st.fallAudioStarted) {
          st.fallAudioStarted = true;
          onEvent?.({ type: 'fall_start', victim: st.slotIndex, y: hipsPos.y });
        }
        onEvent?.({ type: 'fall_update', victim: st.slotIndex, y: hipsPos.y });
      } else if (st.fallAudioStarted && frac < 0.5) {
        st.fallAudioStarted = false;
        onEvent?.({ type: 'fall_recovered', victim: st.slotIndex });
      }
    }

    // Eliminated only once the full fall has played out (audio fade complete).
    if (hipsPos.y < DROP_OUT_Y) {
      eliminateFighter(st);
      return;
    }

    // Timers
    st.elapsed += dt;
    st.stunTimer = Math.max(0, st.stunTimer - dt);
    st.punchTimer = Math.max(0, st.punchTimer - dt);
    st.punchCooldown = Math.max(0, st.punchCooldown - dt);
    st.punchRecoveryTimer = Math.max(0, st.punchRecoveryTimer - dt);
    st.jumpCooldown = Math.max(0, st.jumpCooldown - dt);
    st.grabCooldown = Math.max(0, st.grabCooldown - dt);
    st.specialCooldown = Math.max(0, st.specialCooldown - dt);
    st.coyoteTimer = Math.max(0, st.coyoteTimer - dt);
    st.jumpBufferTimer = Math.max(0, st.jumpBufferTimer - dt);
    st.recoverTimer = Math.max(0, st.recoverTimer - dt);
    st.airborneBoostTimer = Math.max(0, st.airborneBoostTimer - dt);
    if (!st.grounded) st.blockedTimer = 0;
    const leanDecay = Math.exp(-3.2 * dt);
    st.leanKickPitch *= leanDecay;
    st.leanKickRoll *= leanDecay;

    // Edge-triggered actions at the combat level too: holding a button (or a
    // held touch button, or a bot's repeated boolean) can never auto-repeat
    // an attack/jump faster than its cooldown allows.
    const jumpPressed = !!input.jump && !st.prevJumpHeld;
    const punchPressed = !!input.punch && !st.prevPunchHeld;
    const grabPressed = !!input.grab && !st.prevGrabHeld;
    const grabHeld = input.grabHeld !== undefined ? !!input.grabHeld : !!input.grab;
    const specialPressed = !!input.special && !st.prevSpecialHeld;
    st.prevJumpHeld = !!input.jump;
    st.prevPunchHeld = !!input.punch;
    st.prevGrabHeld = !!input.grab;
    st.prevSpecialHeld = !!input.special;
    if (jumpPressed) st.jumpBufferTimer = 0.12;

    // If this fighter is currently being held overhead, they can ONLY struggle
    // with movement keys or mash jump to break free — no grabbing back, no
    // punching, no special while held (those are gated at their call sites).
    if (st.grabbedBySlot !== null) {
      const grabber = states[st.grabbedBySlot];
      if (!grabber || grabber.eliminated || grabber.grabbedSlot !== st.slotIndex) {
        st.grabbedBySlot = null;
        st.escapeProgress = 0;
      } else {
        st.escapeProgress = Math.max(0, st.escapeProgress - 10 * dt);
        // Struggle: mashing jump feeds the meter and pushing movement keys
        // while held fights the hold continuously. The grab button does
        // nothing while held (no grab-backs). The grabber also slows as
        // escape nears (see movement).
        const heldMag = Math.min(1, Math.hypot(input.moveX || 0, input.moveZ || 0));
        if (input.jump) st.escapeProgress = Math.min(100, st.escapeProgress + 10);
        if (heldMag > 0.25) st.escapeProgress = Math.min(100, st.escapeProgress + 22 * dt * heldMag);
        if (input.jump) {
          // Fun little wiggle jolt while mashing to break free!
          bodies.torso.applyImpulse(
            { x: (Math.random() - 0.5) * 0.6, y: 0.25, z: (Math.random() - 0.5) * 0.6 },
            true
          );
        }
        if (st.escapeProgress >= 100) {
          releaseGrab(grabber, false);
          // Pop safely up and briefly stagger the grabber.
          bodies.torso.applyImpulse({ x: 0, y: 2.2, z: 0 }, true);
          grabber.stunTimer = Math.max(grabber.stunTimer, 0.4);
          onEvent?.({ type: 'escape', victim: st.slotIndex, attacker: grabber.slotIndex });
        }
        // Even while held, the victim's core may not spin faster than the grab allows.
        clampAngularSpeed(bodies.torso, 6.5);
        clampAngularSpeed(bodies.hips, 6.5);
        clampAngularSpeed(bodies.head, 8);
        // Held victims ride at carrier pace (+ drive correction), never at
        // joint-pumped speeds of their own.
        clampHorizontalSpeed(bodies.torso, 7.5);
        clampHorizontalSpeed(bodies.hips, 7.5);
        return;
      }
    }

    // Grounded check: sample the ground under the hips centre + four footprint
    // points so stairs/ramps/edges don't flicker the grounded state from a
    // single centre ray, and the hip-height hold uses a smoothed reference.
    const rayLen = st.ragdoll.targetHipHeight + 0.28;
    const fwdX = Math.sin(st.facingYaw), fwdZ = Math.cos(st.facingYaw);
    const sideX = Math.cos(st.facingYaw), sideZ = -Math.sin(st.facingYaw);
    const footSamples = [
      [0, 0], [fwdX * 0.34, fwdZ * 0.34], [-fwdX * 0.34, -fwdZ * 0.34],
      [sideX * 0.30, sideZ * 0.30], [-sideX * 0.30, -sideZ * 0.30],
    ];
    let bestGroundY = -Infinity;
    let centerGroundY = null;
    let fwdGroundY = null;
    for (let si2 = 0; si2 < footSamples.length; si2++) {
      const hd = physicsWorld.raycastGround(
        { x: hipsPos.x + footSamples[si2][0], y: hipsPos.y, z: hipsPos.z + footSamples[si2][1] },
        rayLen
      );
      if (hd !== null) {
        const gy = hipsPos.y - hd;
        if (gy > bestGroundY) bestGroundY = gy;
        if (si2 === 0) centerGroundY = gy;
        if (si2 === 1) fwdGroundY = gy;
      }
    }
    const wasGrounded = st.grounded;
    st.grounded = bestGroundY > -Infinity;
    st.hitDist = st.grounded ? hipsPos.y - bestGroundY : null;
    if (st.grounded) {
      st.coyoteTimer = 0.1;
      // Hip-hold reference tracks the CENTRE sample (the surface actually
      // under the hips); using the highest footprint sample would jump the
      // target a full riser ahead and trip the error gate below.
      const trackGroundY = centerGroundY ?? bestGroundY;
      if (st.smoothGroundY === null || trackGroundY > st.smoothGroundY) {
        // Ascending (stairs/steps): adopt the higher surface instantly so the
        // hip hold never drags feet into the next riser; smooth only downward.
        st.smoothGroundY = trackGroundY;
      } else {
        st.smoothGroundY += (trackGroundY - st.smoothGroundY) * Math.min(1, dt * 18);
      }
    } else {
      st.smoothGroundY = null;
      st.airFallSpeed = Math.max(st.airFallSpeed || 0, -bodies.hips.linvel().y);
    }

    // Landing impact (air -> ground): absorb horizontal speed, brief stagger
    // and a forward lean kick scaled by the fall speed.
    if (!wasGrounded && st.grounded) {
      const impact = st.airFallSpeed || 0;
      if (impact > 4) {
        const dampF = impact > 11 ? 0.55 : impact > 7 ? 0.72 : 0.85;
        for (const bn of ['hips', 'torso', 'head']) {
          const b = bodies[bn]; const v = b.linvel();
          b.setLinvel({ x: v.x * dampF, y: v.y, z: v.z * dampF }, true);
        }
        st.leanKickPitch += Math.min(0.5, (impact - 4) * 0.05);
        if (impact > 7) st.stunTimer = Math.max(st.stunTimer, impact > 11 ? 0.35 : 0.18);
        st.recoverTimer = Math.max(st.recoverTimer, impact > 7 ? 0.5 : 0.25);
        onEvent?.({ type: 'land', victim: st.slotIndex, strength: Math.min(1, (impact - 4) / 9) });
      }
      st.airFallSpeed = 0;
    }

    // Scrambled back onto the rooftop in time: cancel the fall.
    if (st.isFalling && st.grounded && hipsPos.y > -0.5) {
      st.isFalling = false;
      st.fallAudioStarted = false;
      onEvent?.({ type: 'fall_recovered', victim: st.slotIndex });
    }

    // Movement: critically-damped velocity steering with separate accel/brake
    // rates, a capped turn rate, analog magnitude (touch stick), and a slowed
    // recovery shuffle for a moment after stun ends. No setLinvel teleports of
    // velocity: momentum, knockback and collisions stay physical.
    const moveLen = Math.hypot(input.moveX, input.moveZ);
    const inputMag = Math.min(1, moveLen);
    const hasMove = inputMag > 0.08 && st.stunTimer <= 0.15;
    let moveDirX = 0;
    let moveDirZ = 0;

    if (hasMove) {
      moveDirX = input.moveX / moveLen;
      moveDirZ = input.moveZ / moveLen;

      // Responsive but capped turning (no instant 180s or spin-outs).
      const desiredYaw = Math.atan2(moveDirX, moveDirZ);
      let diff = desiredYaw - st.facingYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const maxTurn = st.grounded ? 8.5 : 5;
      const turnDelta = THREE.MathUtils.clamp(
        diff * (1 - Math.exp(-13 * dt)), -maxTurn * dt, maxTurn * dt
      );
      st.facingYaw += turnDelta;
      st.turnRate = dt > 0 ? turnDelta / dt : 0;

      const speedScale = (0.3 + 0.7 * inputMag) * (st.stunTimer > 0.02 ? 0.5 : 1)
        * (st.punchWindupTimer > 0 ? 0.45 : 1) * (st.punchRecoveryTimer > 0 ? 0.6 : 1);
      const stepPulse = st.grounded ? 0.88 + Math.abs(Math.sin(st.walkPhase)) * 0.24 : 1.0;
      const victimEscape = st.grabJoint ? (states[st.grabbedSlot]?.escapeProgress || 0) : 0;
      const grabSpeedNow = 4.6 * (1 - 0.22 * (victimEscape / 100));
      const targetSpeed = (st.grabJoint ? grabSpeedNow : st.grounded ? 4.6 : 3.8) * stepPulse * speedScale;
      let desiredVx = moveDirX * targetSpeed;
      let desiredVz = moveDirZ * targetSpeed;

      const hv = bodies.hips.linvel();
      const braking = desiredVx * hv.x + desiredVz * hv.z < 0;
      const climbing = fwdGroundY !== null && centerGroundY !== null && fwdGroundY > centerGroundY + 0.1;
      // Blocked (pushing a wall/tier face-first): ease the velocity steering
      // right off instead of ramming the hips into the obstacle every step —
      // that constant shove is what pitches the hips over the planted feet
      // into a stuck forward fold while grinding into walls.
      const hsMove = Math.hypot(hv.x, hv.z);
      const blocked = st.grounded && inputMag > 0.4 && hsMove < 0.7 && !braking;
      let rate = st.grounded ? (braking ? 9.5 : climbing ? 8.5 : 6.2) : 2.8;
      if (blocked) rate = 2.5;
      // Carrying: stiffer velocity steering so the jointed victim mass
      // doesn't bleed the grabber's speed away between steps.
      if (st.grabJoint && !blocked) rate = Math.max(rate, 10);
      // Sustained grinding against a face: stop shoving almost entirely so
      // contact torques can't keep folding the hips over the planted feet.
      // Fully zeroed after 0.45s: the fighter stands at the wall (and the
      // upright guard recovers the hips) instead of grinding into a fold.
      st.blockedTimer = blocked ? (st.blockedTimer || 0) + dt : 0;
      if (st.blockedTimer > 0.45) {
        // Climbing a riser: keep a partial shove so the stride can work the
        // step; flat faces get the full stop. Same for pushing against
        // another FIGHTER: zeroing the shove there locks two bodies merged
        // nose-to-nose forever (nobody can punch/grab/slip free), so a
        // fighter blocker keeps a partial shove like a riser does.
        let fighterAhead = false;
        for (const other of states) {
          if (other === st || other.eliminated) continue;
          if (other.grabbedBySlot === st.slotIndex) continue; // my own overhead victim is not a blocker
          const op = other.ragdoll.bodies.hips.translation();
          const ox = op.x - hipsPos.x, oz = op.z - hipsPos.z;
          const od = Math.hypot(ox, oz);
          if (od < 1.3 && od > 0.01 && (ox / od) * moveDirX + (oz / od) * moveDirZ > 0.2) { fighterAhead = true; break; }
        }
        if (climbing || fighterAhead) { desiredVx *= 0.35; desiredVz *= 0.35; }
        // Creep, not a hard zero: a latched zero could never re-accelerate
        // (blocked stays true at standstill), leaving the fighter frozen
        // after a hard reversal into a wall-side stop. 0.12 still lets the
        // upright guard win against the wall.
        else { desiredVx *= 0.12; desiredVz *= 0.12; }
      }
      else if (st.blockedTimer > 0.25) { desiredVx *= 0.2; desiredVz *= 0.2; }
      // Hips badly tilted last step (upright guard active): recovery wins
      // over locomotion — shove is cut hard (fully only past ~35deg, so
      // hovering near the guard threshold doesn't stutter the walk speed).
      // Exempt while turning fast: hard reversals transiently dip the hips
      // past the guard line, and cutting the shove then stalls the very
      // velocity recovery the turn needs (the guard STEER still rights them).
      const guardSev = Math.abs(st.turnRate || 0) > 3.5 ? 0 : (st._hipsGuardPrev || 0);
      if (guardSev >= 2) { desiredVx = 0; desiredVz = 0; }
      else if (guardSev === 1) { desiredVx *= 0.3; desiredVz *= 0.3; }
      const blendMove = 1 - Math.exp(-rate * dt);

      bodies.hips.setLinvel(
        { x: hv.x + (desiredVx - hv.x) * blendMove, y: hv.y, z: hv.z + (desiredVz - hv.z) * blendMove },
        true
      );
      const tv = bodies.torso.linvel();
      bodies.torso.setLinvel(
        { x: tv.x + (desiredVx - tv.x) * blendMove, y: tv.y, z: tv.z + (desiredVz - tv.z) * blendMove },
        true
      );

      // Carry head and legs along so legs never lag behind like crawling.
      for (const bName of ['head', 'leftThigh', 'rightThigh', 'leftShin', 'rightShin']) {
        const b = bodies[bName];
        const bv = b.linvel();
        b.setLinvel(
          { x: bv.x + (desiredVx - bv.x) * blendMove * (st.grabJoint ? 1.0 : 0.72), y: bv.y, z: bv.z + (desiredVz - bv.z) * blendMove * (st.grabJoint ? 1.0 : 0.72) },
          true
        );
      }

      if (st.grounded) {
        // Walk cycle advances with actual speed (no moonwalking into walls),
        // but keeps a stride floor while climbing so feet keep lifting.
        // No floor on flat ground: stride-cycling in place against a wall
        // torques the hips into a forward fold while grinding into it.
        const hs = Math.hypot(hv.x, hv.z);
        st.walkPhase += dt * 14.5 * THREE.MathUtils.clamp(hs / 4.2, climbing ? 0.55 : 0, 1.15);
      }

      // Step-up assist: pushing into a measurably higher surface ahead (stair
      // riser / lip) for a moment grants a small hop instead of toe-catching.
      // Tall faces (tier walls, riser >> a step) don't get the hop: hopping
      // repeatedly into them just folds the fighter over the lip. A blocked
      // fighter facing a mere step still hops (that's how stairs are climbed).
      const riserH = (fwdGroundY !== null && centerGroundY !== null) ? fwdGroundY - centerGroundY : 999;
      if (st.grounded && riserH > 0.1 && riserH < 0.5) {
        st.stepUpTimer += dt;
        if (st.stepUpTimer > 0.35) {
          st.stepUpTimer = 0;
          for (const bn of CORE_BODY_NAMES) {
            const b = bodies[bn]; const v = b.linvel();
            b.setLinvel({ x: v.x, y: Math.max(v.y, 4.2), z: v.z }, true);
          }
        }
      } else {
        st.stepUpTimer = 0;
      }
    } else if (st.grounded && st.stunTimer <= 0) {
      // Foot braking when idle: damp the WHOLE rig horizontally so limbs
      // don't skid after the core stops. Stunned slides are unaffected.
      st.blockedTimer = 0;
      const damp = Math.exp(-8.5 * dt);
      for (const bn of ['hips', 'torso', 'head', 'leftThigh', 'rightThigh', 'leftShin', 'rightShin']) {
        const b = bodies[bn]; const v = b.linvel();
        b.setLinvel({ x: v.x * damp, y: v.y, z: v.z * damp }, true);
      }
      st.stepUpTimer = 0;
    }

    // Active-ragdoll posture strength:
    // Solid, slightly rigid Gang-Beasts / Human Fall Flat feel while standing;
    // drops smoothly during stun so hits still produce hilarious ragdoll flops!
    const isStunned = st.stunTimer > 0.08;
    const poseBase = st.grounded ? 0.58 : 0.32;
    // Balance recovery: right after stun/landing ends, posture authority ramps
    // up briefly so the fighter visibly catches themselves instead of staying limp.
    const poseBlend = isStunned ? 0.06 : st.recoverTimer > 0 ? Math.max(poseBase, 0.5) : poseBase;
    const limbBlend = isStunned ? 0.04 : st.grounded ? 0.68 : 0.38;
    const yawQuat = new THREE.Quaternion().setFromAxisAngle(_up, st.facingYaw);

    // Goofy chunky waddle sway, smoothed so starts/stops don't pop; impact
    // lean kicks (hits, throws, landings) decay on top of the walk sway.
    // Walk lean targets stay SMALL on purpose: the gait itself already leans
    // the rig a few degrees physically, so >~3deg of target lean reads as a
    // permanent forward slouch while walking.
    const leanRate = 1 - Math.exp(-9 * dt);
    st.leanPitch += ((hasMove && st.grounded ? 0.035 : 0) - st.leanPitch) * leanRate;
    st.leanRoll += (((hasMove && st.grounded) ? Math.sin(st.walkPhase) * 0.055 : 0) - st.leanRoll) * leanRate;
    const walkLean = st.leanPitch;
    // Impact kicks are clamped before application so stacked hits/landings
    // can never bend the waist into a stuck lean.
    const kickPitch = THREE.MathUtils.clamp(st.leanKickPitch, -0.3, 0.4);
    const kickRoll = THREE.MathUtils.clamp(st.leanKickRoll, -0.2, 0.2);
    const walkBobRoll = st.leanRoll + kickRoll;

    // Upright-recovery guard: the swinging legs torque the hips through the
    // hip joints every stride. Normally the hips' own steering wins, but if
    // the hips (or torso) ever get dragged past ~26deg while grounded and
    // conscious, temporarily steer them back hard instead of settling into
    // a crossed, bent-at-the-waist equilibrium with the thighs.
    const hipsRot = bodies.hips.rotation();
    const hipsUpY = 1 - 2 * (hipsRot.x * hipsRot.x + hipsRot.z * hipsRot.z);
    const torsoRot = bodies.torso.rotation();
    const torsoUpY = 1 - 2 * (torsoRot.x * torsoRot.x + torsoRot.z * torsoRot.z);
    const hipsGuard = st.grounded && !isStunned && hipsUpY < 0.9;
    const torsoGuard = st.grounded && !isStunned && torsoUpY < 0.9;
    st._hipsGuardPrev = !st.grounded || isStunned ? 0 : hipsUpY < 0.82 ? 2 : hipsGuard ? 1 : 0;
    _hipsQuat.set(hipsRot.x, hipsRot.y, hipsRot.z, hipsRot.w);
    // While the hips-recovery guard is active, legs take their pose frame
    // from the hips body itself instead of world yaw: their joints then
    // follow the hips as it rotates back upright rather than anchoring a
    // crossed (flipped-hips) configuration in place. (Guard-only: switching
    // earlier makes legs inherit a moderate hips pitch, dragging the feet
    // and sustaining a slow, tilted equilibrium after landings.)
    const legFrame = hipsGuard ? _hipsQuat : yawQuat;

    // 1. Core body upright steering (hips, torso, head) — rigid & bouncy!
    // Hips steer hardest: they are the root the legs push against, so their
    // pose authority must beat the thigh stride torques or the whole rig
    // slowly ratchets hips-first into a forward fold while walking.
    // While hoisting a victim, the carrier's core steers at full authority:
    // the grip-joint reactions during the lift otherwise somersault the
    // holder (hips flipping past 90deg in ~half of grabs, measured — the
    // tilt-drop then fired instantly). Stun still overrides (poseBlend).
    const hoisting = st.grabJoint !== null && !isStunned;
    steerLimbPose(bodies.hips, yawQuat, kickPitch * 0.5, 0, walkBobRoll * 0.55,
      hipsGuard ? 34 : hoisting ? 26 : 18, hipsGuard || hoisting ? 1.0 : isStunned ? poseBlend : st.grounded ? 0.8 : 0.45, hipsGuard ? 14 : hoisting ? 12 : 9);
    steerLimbPose(bodies.torso, yawQuat, walkLean + kickPitch, 0, -walkBobRoll,
      torsoGuard ? 20 : hoisting ? 20 : 12, torsoGuard || hoisting ? Math.max(poseBlend, 0.85) : poseBlend, torsoGuard ? 11 : hoisting ? 11 : st.grounded ? 9 : 7);
    steerLimbPose(bodies.head, yawQuat, kickPitch * 0.6, 0, walkBobRoll * 0.65, 11, poseBlend * 0.9, st.grounded ? 8 : 6.5);

    // 2. Legs: bouncy, chunky, goofy stride (non-glitchy physical stepping)
    // Leg steering stays deliberately WEAKER than hips steering: the thighs
    // are jointed to the hips, so over-strong absolute thigh poses drag the
    // hips into a forward ratchet over successive strides (the stuck lean).
    const legBlend = isStunned ? limbBlend : st.grounded ? 0.5 : 0.38;
    if (hasMove && st.grounded) {
      const s = Math.sin(st.walkPhase);
      const leftHipPitch = -s * 0.68;
      const rightHipPitch = s * 0.68;
      // Bend knee smoothly while lifting forward (+Z, i.e., hipPitch < 0)
      const leftKneeBend = Math.max(0, s) * 0.62;
      const rightKneeBend = Math.max(0, -s) * 0.62;

      steerLimbPose(bodies.leftThigh, legFrame, leftHipPitch, 0, -0.05, 11, legBlend, 10);
      steerLimbPose(bodies.rightThigh, legFrame, rightHipPitch, 0, 0.05, 11, legBlend, 10);
      steerLimbPose(bodies.leftShin, legFrame, leftHipPitch + leftKneeBend, 0, 0, 11, legBlend, 10);
      steerLimbPose(bodies.rightShin, legFrame, rightHipPitch + rightKneeBend, 0, 0, 11, legBlend, 10);

      // Gently lift the swinging shin so the foot clears the rooftop cleanly
      const liftShin = s > 0 ? bodies.leftShin : bodies.rightShin;
      const liftAmt = Math.abs(s) * 1.55;
      const lsv = liftShin.linvel();
      liftShin.setLinvel({ x: lsv.x, y: Math.max(lsv.y, liftAmt), z: lsv.z }, true);
    } else if (!st.grounded) {
      // Funny mid-air jump tuck
      steerLimbPose(bodies.leftThigh, legFrame, -0.45, 0, -0.08, 11, limbBlend, 9);
      steerLimbPose(bodies.rightThigh, legFrame, -0.45, 0, 0.08, 11, limbBlend, 9);
      steerLimbPose(bodies.leftShin, legFrame, 0.25, 0, 0, 11, limbBlend, 9);
      steerLimbPose(bodies.rightShin, legFrame, 0.25, 0, 0, 11, limbBlend, 9);
    } else {
      // Firm straight standing stance
      steerLimbPose(bodies.leftThigh, legFrame, -0.02, 0, -0.05, 11, legBlend, 9);
      steerLimbPose(bodies.rightThigh, legFrame, -0.02, 0, 0.05, 11, legBlend, 9);
      steerLimbPose(bodies.leftShin, legFrame, 0.02, 0, 0, 11, legBlend, 9);
      steerLimbPose(bodies.rightShin, legFrame, 0.02, 0, 0, 11, legBlend, 9);
    }

    // 3. Arms: ALWAYS held UP or IN FRONT (Gang Beasts boxing guard / overhead grab hoist!)
    const isPunching = st.punchTimer > 0;
    const isGrabbing = st.grabJoint !== null;
    const armPump = hasMove && st.grounded ? Math.sin(st.walkPhase) * 0.34 : 0;

    let lUpperX = -1.25 - armPump;
    let lForeX = -1.85 - armPump * 0.5;
    let rUpperX = -1.25 + armPump;
    let rForeX = -1.85 + armPump * 0.5;
    let lSpreadZ = -0.18;
    let rSpreadZ = 0.18;

    if (!st.grounded) {
      // Hands UP above head when jumping / falling!
      lUpperX = -2.45;
      lForeX = -2.6;
      rUpperX = -2.45;
      rForeX = -2.6;
      lSpreadZ = -0.35;
      rSpreadZ = 0.35;
    } else if (isGrabbing) {
      // Exact overhead wrestling military-press pose (like reference image!):
      // Both arms straight UP overhead in a wide V, hoisting victim horizontally sideways!
      lUpperX = -3.02;
      lForeX = -3.06;
      rUpperX = -3.02;
      rForeX = -3.06;
      lSpreadZ = -0.26;
      rSpreadZ = 0.26;

      // Support and orient the grabbed fighter horizontally straight above the grabber's head
      const victim = states[st.grabbedSlot];
      if (victim && !victim.eliminated) {
        const vb = victim.ragdoll.bodies;
        const targetLiftY = bodies.head.translation().y + 0.52 * st.ragdoll.scale;

        // Horizontal sideways roll (rz = +PI/2 relative to grabber facing yaw)
        steerLimbPose(vb.torso, yawQuat, 0, 0, Math.PI * 0.5, 12, 0.55, 11);
        steerLimbPose(vb.hips, yawQuat, 0, 0, Math.PI * 0.5, 12, 0.55, 11);
        steerLimbPose(vb.head, yawQuat, 0, 0, Math.PI * 0.58, 12, 0.55, 10);
        // Legs slightly extended sideways in the air
        steerLimbPose(vb.leftThigh, yawQuat, 0, 0, Math.PI * 0.52, 10, 0.38, 8);
        steerLimbPose(vb.rightThigh, yawQuat, 0, 0, Math.PI * 0.48, 10, 0.38, 8);
        steerLimbPose(vb.leftShin, yawQuat, 0, 0, Math.PI * 0.56, 10, 0.38, 8);
        steerLimbPose(vb.rightShin, yawQuat, 0, 0, Math.PI * 0.5, 10, 0.38, 8);
        // Victim arms flailing slightly while struggling to break free
        const flail = Math.sin(st.walkPhase * 1.4 + victim.escapeProgress * 0.2) * 0.35;
        steerLimbPose(vb.leftUpperArm, yawQuat, -0.6 + flail, 0, Math.PI * 0.35, 9, 0.3, 8);
        steerLimbPose(vb.rightUpperArm, yawQuat, -0.6 - flail, 0, Math.PI * 0.65, 9, 0.3, 8);

        // HARD-DRIVE the victim to the overhead slot (direct velocity
        // assignment): the soft blend lost to joint constraints + weight.
        const sideX = Math.cos(st.facingYaw);
        const sideZ = -Math.sin(st.facingYaw);
        const halfSpread = 0.30 * st.ragdoll.scale;
        const targetTorsoX = hipsPos.x + sideX * halfSpread;
        const targetTorsoZ = hipsPos.z + sideZ * halfSpread;
        const gHv = bodies.hips.linvel();
        const driveTo = (body, tx, ty, tz, gainY, maxUp) => {
          const p = body.translation();
          const v = body.linvel();
          // PD + feed-forward, correction clamped RELATIVE to the grabber's
          // velocity (<=2.0 m/s): the victim can never be commanded to a
          // wildly different velocity than the grabber's own, so the grip
          // joints can't pump momentum back into the grabber (the old
          // FF + flat-9 clamp flung a running grabber backwards at 6.5 m/s
          // when the slot error was ~1m, and spiked both to ~6 on reversals).
          let cx = (tx - p.x) * 7 - (v.x - gHv.x) * 1.4;
          let cz = (tz - p.z) * 7 - (v.z - gHv.z) * 1.4;
          // Once overhead, soften the drive (maxC 2.0 -> 1.1, gains x0.55):
          // the victim just rides; full authority kept pumping joint
          // torques into the carrier and slowly tipped him over mid-hold.
          const settled = (st.grabLiftT || 0) >= 1;
          if (settled) { cx *= 0.55; cz *= 0.55; }
          const maxC = settled ? 1.1 : 2.0;
          const cl = Math.hypot(cx, cz);
          if (cl > maxC) { cx *= maxC / cl; cz *= maxC / cl; }
          const desY = gHv.y + THREE.MathUtils.clamp((ty - p.y) * gainY - (v.y - gHv.y) * 1.2, -3, maxUp);
          // Blend toward the desired velocity (~0.4/step) instead of
          // assigning it: instant velocity sets create a discontinuity the
          // grip-joint solver pays for with an impulse into the carrier
          // (measured: holder somersaulted in ~50% of grabs at lift-off).
          const vb2 = 0.55;
          body.setLinvel({
            x: v.x + (gHv.x + cx - v.x) * vb2,
            y: v.y + (desY - v.y) * vb2,
            z: v.z + (gHv.z + cz - v.z) * vb2,
          }, true);
        };
        // Hoist ramp: targets rise from the victim's grab-height to the
        // overhead slot over ~0.45s (smoothstep) — a hard snap yanked the
        // grabber off the ground through the grip joints.
        st.grabLiftT = Math.min(1, (st.grabLiftT || 0) + dt / 0.65);
        const lt = st.grabLiftT;
        const ls = lt * lt * (3 - 2 * lt);
        // XZ converges faster (~0.35s) than Y (0.65s): the victim first
        // swings in over the holder's centre, THEN presses up — lifting
        // vertically from in-front pitched the holder over (measured).
        const ltXZ = Math.min(1, lt * (0.65 / 0.35));
        const lsXZ = ltXZ * ltXZ * (3 - 2 * ltXZ);
        const torsoTy = THREE.MathUtils.lerp(st.grabFromTorsoY || targetLiftY, targetLiftY, ls);
        const hipsTy = THREE.MathUtils.lerp(st.grabFromHipsY || targetLiftY, targetLiftY, ls);
        const headTy = THREE.MathUtils.lerp(st.grabFromHeadY || targetLiftY, targetLiftY, ls);
        // XZ ramps too: targets start at the victim's grab position (zero
        // initial slot error -> no sideways yank on a moving grab).
        const torsoTx = THREE.MathUtils.lerp(st.grabFromTorsoX ?? targetTorsoX, targetTorsoX, lsXZ);
        const torsoTz = THREE.MathUtils.lerp(st.grabFromTorsoZ ?? targetTorsoZ, targetTorsoZ, lsXZ);
        driveTo(vb.torso, torsoTx, torsoTy, torsoTz, 12, 4);

        const targetHipsX = hipsPos.x - sideX * halfSpread;
        const targetHipsZ = hipsPos.z - sideZ * halfSpread;
        driveTo(vb.hips,
          THREE.MathUtils.lerp(st.grabFromHipsX ?? targetHipsX, targetHipsX, lsXZ), hipsTy,
          THREE.MathUtils.lerp(st.grabFromHipsZ ?? targetHipsZ, targetHipsZ, lsXZ), 12, 4);
        // Head rides just past the torso end of the horizontal body axis.
        driveTo(vb.head,
          THREE.MathUtils.lerp(st.grabFromHeadX ?? targetTorsoX, targetTorsoX + sideX * 0.52 * st.ragdoll.scale, lsXZ), headTy,
          THREE.MathUtils.lerp(st.grabFromHeadZ ?? targetTorsoZ, targetTorsoZ + sideZ * 0.52 * st.ragdoll.scale, lsXZ), 10, 4);
        // Bleed carrier core angular momentum while holding (hard during
        // the lift, gentle after): joint reactions otherwise slowly tip
        // the holder past the tilt-drop line mid-carry (measured).
        {
          const angDamp = st.grabLiftT < 1 ? 0.72 : 0.8;
          for (const bn of ['hips', 'torso', 'head']) {
            const av = bodies[bn].angvel();
            bodies[bn].setAngvel({ x: av.x * angDamp, y: av.y, z: av.z * angDamp }, true);
          }
        }

        // Anchor grabber horizontally when not pressing movement keys so joint forces don't cause sliding
        if (!hasMove && st.grounded && st.stunTimer <= 0) {
          const gv = bodies.hips.linvel();
          bodies.hips.setLinvel({ x: gv.x * 0.65, y: gv.y, z: gv.z * 0.65 }, true);
          const gtv = bodies.torso.linvel();
          bodies.torso.setLinvel({ x: gtv.x * 0.65, y: gtv.y, z: gtv.z * 0.65 }, true);
        }
      }
    } else if (st.punchWindupTimer > 0) {
      // Wind-up: punching arm cocked back/down before the strike lands.
      if (st.punchHand === 'left') { lUpperX = -0.55; lForeX = -0.85; } else { rUpperX = -0.55; rForeX = -0.85; }
    } else if (isPunching) {
      if (st.punchHand === 'left') {
        lUpperX = -1.58;
        lForeX = -1.55;
      } else {
        rUpperX = -1.58;
        rForeX = -1.55;
      }
    }

    // While hoisting, arms steer at full authority: the grip joints drag
    // them up, and a weak pose torque lets the load pull them back down
    // in front of the chest (the victim then hangs instead of riding overhead).
    const armKp = isGrabbing ? 26 : 12;
    const armBlend = isGrabbing ? 1.0 : limbBlend;
    const armMax = isGrabbing ? 15 : 11;
    steerLimbPose(bodies.leftUpperArm, yawQuat, lUpperX, 0.12, lSpreadZ, armKp, armBlend, armMax);
    steerLimbPose(bodies.leftForearm, yawQuat, lForeX, 0.08, -0.06, armKp, armBlend, armMax);
    steerLimbPose(bodies.rightUpperArm, yawQuat, rUpperX, -0.12, rSpreadZ, armKp, armBlend, armMax);
    steerLimbPose(bodies.rightForearm, yawQuat, rForeX, -0.08, 0.06, armKp, armBlend, armMax);

    // Safety envelope: no body may spin or fly faster than the design caps.
    // A fresh throw/projectile hit sets airborneBoostTimer for one stronger,
    // still-bounded launch; everything else decays back into the envelope.
    const boost = (st.airborneBoostTimer || 0) > 0;
    let coreAngMax = isStunned ? (boost ? 6.5 : 6.0) : st.grounded ? 7.5 : 6.5;
    if (isGrabbing && !isStunned) coreAngMax = Math.min(coreAngMax, 4.5); // carrier stays planted while hoisting
    const coreLinMaxBase = boost ? 15 : st.grounded && !isStunned ? 8.5 : 12.5;
    // While hoisting a victim the carrier's core is stiffened to just above
    // run speed: grip-joint momentum spikes (moving grabs, reversals) can't
    // catapult the carrier — the drive PD above already prevents the
    // victim side from commanding wild velocities.
    const coreLinMax = isGrabbing ? Math.min(coreLinMaxBase, 5.1) : coreLinMaxBase;
    for (const bn of CORE_BODY_NAMES) {
      clampAngularSpeed(bodies[bn], coreAngMax);
      clampHorizontalSpeed(bodies[bn], coreLinMax);
    }
    clampAngularSpeed(bodies.head, coreAngMax + 1.5);
    clampHorizontalSpeed(bodies.head, coreLinMax);
    for (const bn of LIMB_BODY_NAMES) clampAngularSpeed(bodies[bn], 12);

    // 4. Gentle critically damped hip + torso height hold (keeps spine tall so they never slump/crawl!)
    // Platform-relative: target is (ground surface under hips) + standing hip height,
    // so this works on raised platforms/stairs/upper roofs too, not just y=0 deck.
    if (st.grounded && !isStunned && st.hitDist !== null && st.jumpCooldown <= 0.15) {
      const groundY = st.smoothGroundY ?? (hipsPos.y - st.hitDist);
      const targetHipY = groundY + st.ragdoll.targetHipHeight;
      const errY = targetHipY - hipsPos.y;
      if (errY > -0.35 && errY < 0.95) {
        const hv = bodies.hips.linvel();
        const tv = bodies.torso.linvel();
        const bobY = hasMove ? Math.abs(Math.sin(st.walkPhase)) * 0.12 : 0;
        const desiredVy = THREE.MathUtils.clamp((errY + bobY) * 10.5, -2.8, 4.4);
        const blendY = Math.min(1, dt * 11);
        bodies.hips.setLinvel(
          {
            x: hv.x,
            y: hv.y + (desiredVy - hv.y) * blendY,
            z: hv.z,
          },
          true
        );
        bodies.torso.setLinvel(
          {
            x: tv.x,
            y: tv.y + (desiredVy - tv.y) * (blendY * 0.9),
            z: tv.z,
          },
          true
        );
      }
    }

    // Jump: buffered + coyote window so near-ground presses still work, with
    // a weightier arc than the old floaty launch. Horizontal momentum is
    // preserved; legs lag slightly so the rig unfolds instead of stretching.
    if (st.jumpBufferTimer > 0 && st.jumpCooldown <= 0 && st.stunTimer <= 0.2 && (st.grounded || st.coyoteTimer > 0)) {
      st.jumpBufferTimer = 0;
      st.jumpCooldown = 0.5;
      st.coyoteTimer = 0;
      st.airFallSpeed = 0;
      const hv = bodies.hips.linvel();
      bodies.hips.setLinvel({ x: hv.x, y: 9.8, z: hv.z }, true);
      bodies.torso.setLinvel({ x: hv.x, y: 9.2, z: hv.z }, true);
      bodies.head.setLinvel({ x: hv.x, y: 8.6, z: hv.z }, true);
      for (const legName of ['leftThigh', 'rightThigh', 'leftShin', 'rightShin']) {
        const lv = bodies[legName].linvel();
        bodies[legName].setLinvel({ x: lv.x, y: 6.8, z: lv.z }, true);
      }
      onEvent?.({ type: 'jump', slot: st.slotIndex });
    }

    // Grab (single-button K scheme): press K to attempt, HOLD K to carry,
    // RELEASE K to throw at full throw intensity (fresh holds throw harder;
    // long holds tire toward 0.8x). Holding past the 3.2s cap auto-throws.
    // Only a genuine knockdown (holder flattened, hipsUpY < 0.30) loses the
    // victim with a soft drop — ordinary punch staggers (<=0.55s), brief
    // hops/airtime while carrying, and walking bumps no longer shake the
    // victim loose (holds previously died in <1s inside a real brawl).
    // J (punch) does not throw — the arms are busy hoisting.
    if (st.grabJoint) {
      st.grabHoldTimer += dt;
      const victimSt = states[st.grabbedSlot];
      st.grabAirTimer = (!st.grounded && st.coyoteTimer <= 0) ? (st.grabAirTimer || 0) + dt : 0;
      // Tilt debounce: collision spikes in a pile-up can flatten the holder
      // for a few frames; only a SUSTAINED knockdown (~0.18 s below 0.30)
      // shakes the victim loose.
      st.grabTiltTimer = hipsUpY < 0.30 ? (st.grabTiltTimer || 0) + dt : 0;
      // Hoist-transient grace: the lift reaction routinely pitches the
      // holder past the tilt line for the first ~0.4s (measured hips flips
      // in ~50% of grabs, dropping within 0.25s). Only a knockdown that
      // PERSISTS past the grace loses the victim.
      if ((st.grabTiltTimer > 0.18 && st.grabHoldTimer > 0.4) || st.grabAirTimer > 0.7 || !victimSt || victimSt.eliminated) {
        releaseGrab(st, false); // knocked flat / long airborne: lose the hold
      } else if (st.grabHoldTimer >= 3.2 || !grabHeld) {
        const throwDir = hasMove
          ? new THREE.Vector3(moveDirX, 0, moveDirZ)
          : new THREE.Vector3(Math.sin(st.facingYaw), 0, Math.cos(st.facingYaw));
        const hvNow = bodies.hips.linvel();
        const throwPower = THREE.MathUtils.clamp(
          1.3 - st.grabHoldTimer * 0.18 + Math.min(0.15, Math.hypot(hvNow.x, hvNow.z) * 0.03),
          0.8, 1.45);
        const timedOut = st.grabHoldTimer >= 3.2;
        releaseGrab(st, true, throwDir, throwPower);
        st.punchCooldown = 0.6;
        st.recoverTimer = Math.max(st.recoverTimer, 0.45);
        if (timedOut) st.stunTimer = Math.max(st.stunTimer, 0.2); // winded after a max-length hold
      }
    } else if (grabPressed) {
      tryGrab(st);
    }

    // Punch: wind-up -> strike -> brief active window -> recovery.
    // (While hoisting a grabbed opponent the punch input does nothing:
    // throwing is K-release only.)
    if (punchPressed && st.punchCooldown <= 0 && st.punchWindupTimer <= 0 && st.punchTimer <= 0 && st.stunTimer <= 0.2 && !st.grabJoint && st.grabbedBySlot === null) {
      st.punchHand = st.punchHand === 'right' ? 'left' : 'right';
      st.punchWindupTimer = 0.12;
      st.punchLanded = false;
    }
    if (st.punchWindupTimer > 0) {
      st.punchWindupTimer -= dt;
      if (st.stunTimer > 0.2) {
        st.punchWindupTimer = 0; // interrupted: no phantom strike
      } else if (st.punchWindupTimer <= 0) {
        st.punchTimer = 0.18;
        st.punchCooldown = 0.45;
        st.punchRecoveryTimer = 0.12;
        st.punchHitIds.clear();

        _forward.set(Math.sin(st.facingYaw), 0, Math.cos(st.facingYaw));
        const fore = st.punchHand === 'right' ? bodies.rightForearm : bodies.leftForearm;
        const upper = st.punchHand === 'right' ? bodies.rightUpperArm : bodies.leftUpperArm;

        fore.applyImpulse({ x: _forward.x * 1.6, y: 0.35, z: _forward.z * 1.6 }, true);
        upper.applyImpulse({ x: _forward.x * 0.65, y: 0.2, z: _forward.z * 0.65 }, true);
        bodies.torso.applyImpulse({ x: _forward.x * 0.35, y: 0.08, z: _forward.z * 0.35 }, true);
      }
    }

    // Active punch hit detection (distance check against opponent limbs)
    if (st.punchTimer > 0) {
      const handPos = st.ragdoll.getHandWorldPos(st.punchHand);
      const handBody = st.punchHand === 'right' ? bodies.rightForearm : bodies.leftForearm;
      const handVel = handBody.linvel();
      _forward.set(Math.sin(st.facingYaw), 0, Math.cos(st.facingYaw));
      const atkPos = bodies.torso.translation();
      const atkVel = bodies.hips.linvel();
      const atkSpeed = Math.hypot(atkVel.x, atkVel.z);

      for (const other of states) {
        if (other.slotIndex === st.slotIndex || other.eliminated) continue;
        if (st.punchHitIds.has(other.slotIndex)) continue;

        const tp = other.ragdoll.bodies.torso.translation();
        const hp = other.ragdoll.bodies.head.translation();
        const dTorso = handPos.distanceTo(_tmpVec.set(tp.x, tp.y, tp.z));
        const dHead = handPos.distanceTo(_tmpVec2.set(hp.x, hp.y, hp.z));
        const hpp = other.ragdoll.bodies.hips.translation();
        const dHips = handPos.distanceTo(_tmpVec.set(hpp.x, hpp.y, hpp.z));

        if (Math.min(dTorso, dHead, dHips) >= 1.15) continue;

        // Victim must be in the attacker's front hemisphere...
        const toVx = tp.x - atkPos.x, toVz = tp.z - atkPos.z;
        const toVLen = Math.hypot(toVx, toVz) || 1;
        if ((toVx / toVLen) * _forward.x + (toVz / toVLen) * _forward.z < 0.12) continue;
        // ...and the punching hand must actually be travelling toward them.
        if (handVel.x * _forward.x + handVel.z * _forward.z < -1.5) continue;

        st.punchHitIds.add(other.slotIndex);
        st.punchLanded = true;
        st.punchCooldown = Math.max(st.punchCooldown, 0.6);
        st.punchRecoveryTimer = Math.max(st.punchRecoveryTimer, 0.22);
        // Knockback: momentum-scaled mildly, direction-aware (glancing side
        // hits shove far less than square front hits), strongly diminished
        // when the same victim is hit again inside 0.9s, and hard-capped so
        // punch chains can't build launch speed without bound. Ordinary
        // hits mostly STAGGER (short stun + balance kick); only the top end
        // (full-momentum square hits) earns a longer ragdoll reaction.
        const align = THREE.MathUtils.clamp((toVx / toVLen) * _forward.x + (toVz / toVLen) * _forward.z, 0, 1);
        let kb = 2.58 + Math.min(0.85, atkSpeed * 0.11);
        kb *= 0.6 + 0.4 * align;
        if (st.elapsed - (other.lastPunchAt ?? -9) < 0.9) kb *= 0.5;
        other.lastPunchAt = st.elapsed;
        const upKb = 0.49 + kb * 0.12;
        other.ragdoll.bodies.torso.applyImpulse(
          { x: _forward.x * kb, y: upKb, z: _forward.z * kb },
          true
        );
        other.ragdoll.bodies.head.applyImpulse(
          { x: _forward.x * kb * 0.35, y: upKb * 0.75, z: _forward.z * kb * 0.35 },
          true
        );
        const victimCap = (other.airborneBoostTimer || 0) > 0 ? 8 : 6.5;
        clampHorizontalSpeed(other.ragdoll.bodies.torso, victimCap);
        clampHorizontalSpeed(other.ragdoll.bodies.hips, victimCap);
        clampHorizontalSpeed(other.ragdoll.bodies.head, victimCap);
        const heavy = kb > 2.95;
        other.stunTimer = Math.max(other.stunTimer,
          THREE.MathUtils.clamp(0.18 + kb * 0.07, 0.22, heavy ? 0.55 : 0.38));
        // Balance-recovery window right after the stagger: posture authority
        // ramps back up (recoverTimer) so the victim catches themselves
        // instead of staying limp through chained hits.
        other.recoverTimer = Math.max(other.recoverTimer || 0, 0.45);
        if (heavy) other.airborneBoostTimer = Math.max(other.airborneBoostTimer || 0, 0.35);
        other.leanKickPitch = (other.leanKickPitch || 0) + 0.16 + kb * 0.045;
        other.leanKickRoll += (st.punchHand === 'right' ? -1 : 1) * (0.1 + kb * 0.03);
        other.lastHitBy = st.slotIndex;
        // Small attacker recoil sells the impact.
        bodies.torso.applyImpulse({ x: -_forward.x * 0.3, y: 0.05, z: -_forward.z * 0.3 }, true);
        onEvent?.({ type: 'punch', attacker: st.slotIndex, victim: other.slotIndex, strength: kb / 3.35 });
      }
    }

    // Special projectile (not while someone is holding you overhead)
    if (specialPressed && st.grabbedBySlot === null) {
      spawnSpecialProjectile(st);
    }
  }

  function stepProjectiles(dt) {
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const proj = projectiles[i];
      proj.life -= dt;

      const t = proj.body.translation();
      const r = proj.body.rotation();
      proj.visual.mesh.position.set(t.x, t.y, t.z);
      proj.visual.mesh.quaternion.set(r.x, r.y, r.z, r.w);

      // Hit check against non-owner fighters
      const projPos = _tmpVec.set(t.x, t.y, t.z);
      const pv = proj.body.linvel();
      const speed = Math.hypot(pv.x, pv.y, pv.z);

      if (phase === 'fighting' && speed > 2.2) {
        for (const st of states) {
          if (st.slotIndex === proj.ownerSlot || st.eliminated || proj.hitIds.has(st.slotIndex)) {
            continue;
          }
          const tp = st.ragdoll.bodies.torso.translation();
          const dist = projPos.distanceTo(_tmpVec2.set(tp.x, tp.y, tp.z));
          if (dist < 1.1) {
            proj.hitIds.add(st.slotIndex);
            const kb = proj.charId === 'filmy_hero' ? 3.6 : 4.4;
            const nx = pv.x / (speed || 1);
            const nz = pv.z / (speed || 1);
            st.ragdoll.bodies.torso.applyImpulse({ x: nx * kb, y: 2.2, z: nz * kb }, true);
            st.ragdoll.bodies.head.applyImpulse({ x: nx * kb * 0.35, y: 1.2, z: nz * kb * 0.35 }, true);
            clampHorizontalSpeed(st.ragdoll.bodies.torso, 12.5);
            clampHorizontalSpeed(st.ragdoll.bodies.hips, 12.5);
            clampAngularSpeed(st.ragdoll.bodies.torso, 7);
            st.airborneBoostTimer = 0.7;
            st.leanKickPitch += 0.5;
            st.stunTimer = Math.max(st.stunTimer, 0.6);
            st.lastHitBy = proj.ownerSlot;
            onEvent?.({
              type: 'special_hit',
              attacker: proj.ownerSlot,
              victim: st.slotIndex,
              charId: proj.charId,
            });
          }
        }
      }

      if (proj.life <= 0 || t.y < ARENA_CONFIG.killY - 2) {
        scene.remove(proj.visual.mesh);
        proj.visual.dispose();
        world.removeRigidBody(proj.body);
        projectiles.splice(i, 1);
      }
    }
  }

  function checkRoundEnd() {
    const alive = states.filter((s) => !s.eliminated);
    if (alive.length > 1) return;
    // <=1 alive and at least one elimination happened this round.
    const winner = alive.length === 1 ? alive[0].slotIndex : null; // null = draw (double ring-out)
    finishedRound = currentRound();
    if (winner !== null) roundWins[winner]++;
    onEvent?.({ type: 'round_end', winner, wins: [...roundWins], round: finishedRound });
    if (winner !== null && roundWins[winner] >= MATCH_RULES.roundsToWin) {
      phase = 'matchEnd';
      phaseTimer = 0;
      onEvent?.({ type: 'match_end', winner, wins: [...roundWins] });
    } else {
      phase = 'roundEnd';
      phaseTimer = 1.8;
    }
  }

  function step(dt, inputManager, aiMode = 'bots') {
    if (phase === 'roundEnd' || phase === 'countdown') {
      phaseTimer -= dt;
      if (phaseTimer <= 0) {
        if (phase === 'roundEnd') {
          resetPositions();
          phase = 'countdown';
          phaseTimer = MATCH_RULES.countdownSeconds;
          onEvent?.({ type: 'round_start', round: currentRound(), wins: [...roundWins] });
        } else {
          phase = 'fighting';
          onEvent?.({ type: 'fight_start', round: currentRound(), wins: [...roundWins] });
        }
      }
    }

    const frozen = phase !== 'fighting';
    for (const st of states) {
      let input;
      if (frozen || st.eliminated) {
        input = ZERO_INPUT;
      } else if (controlModes) {
        const mode = controlModes[st.slotIndex];
        if (mode === 'p1') input = inputManager.samplePlayer('p1');
        else if (mode === 'remote') input = remoteInputProvider?.(st.slotIndex) || ZERO_INPUT;
        else if (mode === 'bot') input = computeBotInput(st, dt);
        else input = ZERO_INPUT; // 'off': parked seat, no input
      } else if (st.slotIndex === 0) {
        input = inputManager.samplePlayer('p1');
      } else if (aiMode === 'local_p2' && st.slotIndex === 1) {
        input = inputManager.samplePlayer('p2');
      } else if (aiMode === 'bots') {
        input = computeBotInput(st, dt);
      } else {
        input = ZERO_INPUT;
      }
      stepFighter(st, input, dt);
    }

    // De-overlap safety net: two fighters whose torsos end up interpenetrating
    // (merged centres, e.g. bots that walked into the same point) get a gentle
    // horizontal push apart each step until they clear each other. Grabbed
    // pairs are exempt (the hoist pose legitimately stacks bodies close).
    if (!frozen) {
      for (let i = 0; i < states.length; i++) {
        for (let j = i + 1; j < states.length; j++) {
          const a = states[i], b = states[j];
          if (a.eliminated || b.eliminated) continue;
          if (a.grabbedSlot === b.slotIndex || b.grabbedSlot === a.slotIndex) continue;
          const pa = a.ragdoll.bodies.torso.translation();
          const pb = b.ragdoll.bodies.torso.translation();
          const ox = pb.x - pa.x, oz = pb.z - pa.z;
          const od = Math.hypot(ox, oz);
          if (od < 0.62 && od > 0.001) {
            // Sized to beat one step of velocity-steering pull-back: bots
            // actively steered into each other shrugged off a gentler push.
            const imp = Math.min(0.12, (0.62 - od) * 0.2);
            const ux = ox / od, uz = oz / od;
            for (const bn of ['torso', 'hips']) {
              a.ragdoll.bodies[bn].applyImpulse({ x: -ux * imp, y: 0, z: -uz * imp }, true);
              b.ragdoll.bodies[bn].applyImpulse({ x: ux * imp, y: 0, z: uz * imp }, true);
            }
          }
        }
      }
    }

    stepProjectiles(dt);
    if (phase === 'fighting') checkRoundEnd();
  }

  function resetPositions() {
    // Random corner draw every round/reset: shuffle the arena's spawn
    // points (corners/edges per arena) plus a small position jitter so
    // fighters never start in the same spot two rounds running.
    const spawnOrder = states.map((_, i) => i);
    for (let i = spawnOrder.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [spawnOrder[i], spawnOrder[j]] = [spawnOrder[j], spawnOrder[i]];
    }
    for (const st of states) {
      releaseGrab(st, false);
      const idx = spawnOrder[st.slotIndex];
      const base = spawnPoints[idx] || ARENA_CONFIG.spawnPoints[idx]
        || spawnPoints[st.slotIndex] || ARENA_CONFIG.spawnPoints[st.slotIndex];
      const sp = {
        ...base,
        x: base.x + (Math.random() - 0.5) * 0.7,
        z: base.z + (Math.random() - 0.5) * 0.7,
      };
      st.ragdoll.resetToSpawn(sp);
      st.facingYaw = sp.facing;
      st.eliminated = false;
      st.grabbedBySlot = null;
      st.escapeProgress = 0;
      st.stunTimer = 0;
      st.punchTimer = 0;
      st.punchCooldown = 0;
      st.punchHitIds.clear();
      st.punchWindupTimer = 0;
      st.punchRecoveryTimer = 0;
      st.punchLanded = false;
      st.jumpCooldown = 0;
      st.coyoteTimer = 0;
      st.jumpBufferTimer = 0;
      st.recoverTimer = 0;
      st.prevJumpHeld = false;
      st.prevPunchHeld = false;
      st.prevGrabHeld = false;
      st.prevSpecialHeld = false;
      st.leanPitch = 0;
      st.leanRoll = 0;
      st.leanKickPitch = 0;
      st.leanKickRoll = 0;
      st.airFallSpeed = 0;
      st.airborneBoostTimer = 0;
      st.stepUpTimer = 0;
      st.blockedTimer = 0;
      st._hipsGuardPrev = 0;
      st.turnRate = 0;
      st.lastPunchAt = -9;
      st.smoothGroundY = null;
      st.hitDist = null;
      st.grabCooldown = 0;
      st.grabHoldTimer = 0;
      st.grabAirTimer = 0;
      st.aiGrabHoldTimer = 0;
      st.aiGrabHoldDuration = 0;
      st.specialCooldown = 0;
      st.aiStuckTimer = 0;
      st.lastHitBy = null;
      st.isFalling = false;
      st.fallAudioStarted = false;
      if (controlModes && controlModes[st.slotIndex] === 'off') {
        // Unfilled seat with bots-fill off (online host): park far below
        // the arena and exclude from play until the seat fills next match.
        st.ragdoll.resetToSpawn({ x: 0, y: -100, z: 0, facing: 0 });
        st.eliminated = true;
      }
    }

    for (const proj of projectiles) {
      scene.remove(proj.visual.mesh);
      proj.visual.dispose();
      world.removeRigidBody(proj.body);
    }
    projectiles.length = 0;
  }

  // opts.countdown: start in the 3s countdown phase (local Play-vs-Bots
  // start / Play Again). Default keeps the legacy instant-fighting start
  // that online host entry and practice/regressions rely on.
  function resetAll(opts) {
    roundWins.fill(0);
    finishedRound = 1;
    resetPositions();
    if (opts?.countdown) {
      phase = 'countdown';
      phaseTimer = MATCH_RULES.countdownSeconds;
      onEvent?.({ type: 'round_start', round: 1, wins: [...roundWins] });
    } else {
      phase = 'fighting';
      phaseTimer = 0;
    }
  }

  function getStatus() {
    return states.map((s) => ({
      slotIndex: s.slotIndex,
      id: s.ragdoll.character.id,
      name: s.ragdoll.character.config.name,
      accentColor: s.ragdoll.character.config.accentColor,
      eliminated: s.eliminated,
      grabbing: s.grabbedSlot !== null,
      grabbed: s.grabbedBySlot !== null,
      escapeProgress: Math.round(s.escapeProgress),
      grabbingWhom: s.grabbedSlot,
      grabbedByWhom: s.grabbedBySlot,
      grabHoldTime: Number((s.grabHoldTimer || 0).toFixed(2)),
      punching: s.punchTimer > 0 || s.punchWindupTimer > 0,
      punchCooldown: Number((s.punchCooldown || 0).toFixed(2)),
      specialReady: s.specialCooldown <= 0,
      specialCooldown: Number(s.specialCooldown.toFixed(1)),
      stunned: s.stunTimer > 0.15,
      isFalling: s.isFalling,
      wins: roundWins[s.slotIndex],
      phase,
      round: (phase === 'roundEnd' || phase === 'matchEnd') ? finishedRound : currentRound(),
      phaseTimer: Math.max(0, Math.ceil(phaseTimer)),
    }));
  }

  function getFighterDynamics() {
    return states.map((s) => {
      const t = s.ragdoll.bodies.hips.translation();
      const v = s.ragdoll.bodies.hips.linvel();
      return {
        slotIndex: s.slotIndex,
        x: t.x, y: t.y, z: t.z,
        speed: Math.hypot(v.x, v.y, v.z),
        hSpeed: Math.hypot(v.x, v.z),
        stunned: s.stunTimer > 0.08,
        grounded: s.grounded,
        eliminated: s.eliminated,
      };
    });
  }

  function getActivePositions() {
    // NOTE: intentionally NOT filtered on isFalling — that flag is set by the
    // past-edge XZ test, so it is true for a fighter simply jumping on the
    // far north side (upper tier sits at z < -6.3, outside the original deck
    // bounds) while still well above the deck. Exclude from camera framing
    // only fighters actually under the map (hips below CAMERA_UNDER_MAP_Y).
    return states
      .filter((s) => !s.eliminated)
      .map((s) => s.ragdoll.getWorldCenter())
      .filter((p) => p.y > CAMERA_UNDER_MAP_Y);
  }

  // Post-physics velocity envelope (called by sceneManager AFTER the physics
  // step): pile-up solver pops happen during integration, after stepFighter's
  // own clamps ran — without this they launch fighters for one frame at
  // 25-40 m/s. Same caps as the in-step envelope, applied again here.
  function enforceVelocityEnvelope() {
    for (const st of states) {
      if (st.eliminated) continue;
      const bodies = st.ragdoll.bodies;
      const boost = (st.airborneBoostTimer || 0) > 0;
      const isStunned = st.stunTimer > 0.08;
      const carried = st.grabbedBySlot !== null;
      let angMax = isStunned ? (boost ? 6.5 : 6.0) : st.grounded ? 7.5 : 6.5;
      let linMax = boost ? 15 : st.grounded && !isStunned ? 8.5 : 12.5;
      if (carried) {
        // A hoisted victim moves at hoist speeds (~5 m/s max); anything far
        // beyond that is a solver pop — clamp carried fighters much tighter.
        angMax = Math.min(angMax, 5);
        linMax = Math.min(linMax, 6);
      }
      for (const bn of CORE_BODY_NAMES) {
        clampAngularSpeed(bodies[bn], angMax);
        clampHorizontalSpeed(bodies[bn], linMax);
        if (carried) clampVerticalSpeed(bodies[bn], -10, 9);
        else clampVerticalSpeed(bodies[bn]);
      }
      clampAngularSpeed(bodies.head, angMax + 1.5);
      clampHorizontalSpeed(bodies.head, linMax);
      if (carried) clampVerticalSpeed(bodies.head, -10, 9);
      else clampVerticalSpeed(bodies.head);
      for (const bn of LIMB_BODY_NAMES) clampAngularSpeed(bodies[bn], 12);
    }
  }

  // ---- Online sync (host capture + remote puppet projectiles) ----
  function setControlModes(modes, provider) {
    controlModes = modes ? [...modes] : null;
    remoteInputProvider = provider || null;
    if (!controlModes) setRemoteProjectiles([]);
  }

  function getControlModes() {
    return controlModes ? [...controlModes] : null;
  }

  function getProjectilesForSync() {
    return projectiles.slice(0, 8).map((p) => {
      const t = p.body.translation();
      const q = p.body.rotation();
      return { slot: p.ownerSlot, x: t.x, y: t.y, z: t.z, qx: q.x, qy: q.y, qz: q.z, qw: q.w };
    });
  }

  // Cosmetic-only projectiles for remote puppets (no physics bodies here;
  // the host simulation is authoritative). Reconciled by list position.
  function setRemoteProjectiles(list = []) {
    const items = (list || []).slice(0, 8);
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      let rec = remoteProjectiles[i];
      if (rec && rec.slot !== it.slot) {
        scene.remove(rec.visual.mesh);
        rec.visual.dispose();
        rec = null;
      }
      if (!rec) {
        const st = states[it.slot];
        const visual = createProjectileMesh(st?.ragdoll.character.id || 'filmy_hero');
        visual.mesh.scale.setScalar((st?.ragdoll.scale || 1) * 1.15);
        scene.add(visual.mesh);
        rec = { slot: it.slot, visual };
        remoteProjectiles[i] = rec;
      }
      rec.visual.mesh.position.set(it.x, it.y, it.z);
      rec.visual.mesh.quaternion.set(it.qx, it.qy, it.qz, it.qw);
    }
    for (let i = remoteProjectiles.length - 1; i >= items.length; i--) {
      const rec = remoteProjectiles[i];
      scene.remove(rec.visual.mesh);
      rec.visual.dispose();
      remoteProjectiles.splice(i, 1);
    }
  }

  function dispose() {
    for (const st of states) {
      releaseGrab(st, false);
    }
    for (const proj of projectiles) {
      scene.remove(proj.visual.mesh);
      proj.visual.dispose();
      world.removeRigidBody(proj.body);
    }
    projectiles.length = 0;
    setRemoteProjectiles([]);
  }

  return {
    step,
    enforceVelocityEnvelope,
    resetAll,
    getStatus,
    getFighterDynamics,
    getActivePositions,
    setControlModes,
    getControlModes,
    getProjectilesForSync,
    setRemoteProjectiles,
    dispose,
  };
}
