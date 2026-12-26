import * as THREE from 'https://esm.sh/three@0.170.0';
import { getFighterCollisionGroups } from './physicsWorld.js';

const _offset = new THREE.Vector3();
const _quat = new THREE.Quaternion();

/**
 * Converts a procedural character created by characterFactory.js into a live
 * articulated Rapier ragdoll with 11 rigid bodies and spherical impulse joints.
 *
 * Each fighter gets its own collision group so limbs never self-collide, while
 * still colliding cleanly with the rooftop arena, projectiles, and other fighters.
 */
export function buildRagdoll(physicsWorld, character, slotIndex, spawn) {
  const { rapier, world } = physicsWorld;
  const p = character.config.proportions;
  const s = character.scale;
  const collisionGroups = getFighterCollisionGroups(slotIndex);

  // Detach limb part groups into a world-space visual root for exact 1:1 physics sync
  const visualRoot = new THREE.Group();
  visualRoot.name = `RagdollVisual_P${slotIndex + 1}_${character.id}`;
  character.root.visible = false;

  const partNames = [
    'hips',
    'torso',
    'head',
    'leftUpperArm',
    'rightUpperArm',
    'leftForearm',
    'rightForearm',
    'leftThigh',
    'rightThigh',
    'leftShin',
    'rightShin',
  ];

  // Hide the preview special prop attached to the hand in Phase 2 so it only shows when launched
  // (or keep it tucked small—actually hiding it keeps grabs/punches visually crystal clear!)
  if (character.specialProp) {
    character.specialProp.visible = false;
  }

  partNames.forEach((name) => {
    const part = character.parts[name];
    if (part) {
      part.parent?.remove(part);
      part.scale.setScalar(s);
      visualRoot.add(part);
    }
  });

  // Compute resting body centers in local unscaled character frame relative to feet on y=0
  const footClearance = 0.28;
  const hipCenterY = 0.06 + p.thighLen + p.shinLen + footClearance;
  const torsoCenterY = hipCenterY + 0.16 + p.torsoHeight / 2;
  const headCenterY = hipCenterY + 0.16 + p.torsoHeight + p.headRadius * 0.86;
  const shoulderY = hipCenterY + 0.16 + p.torsoHeight - 0.14;
  const elbowY = shoulderY - p.upperArmLen;
  const thighCenterY = hipCenterY - 0.06 - p.thighLen / 2;
  const shinCenterY = hipCenterY - 0.06 - p.thighLen - p.shinLen / 2;

  const localPositions = {
    hips: new THREE.Vector3(0, hipCenterY, 0),
    torso: new THREE.Vector3(0, torsoCenterY, 0),
    head: new THREE.Vector3(0, headCenterY, 0.04),
    leftUpperArm: new THREE.Vector3(-p.shoulderSpread, shoulderY - p.upperArmLen / 2, 0),
    rightUpperArm: new THREE.Vector3(p.shoulderSpread, shoulderY - p.upperArmLen / 2, 0),
    leftForearm: new THREE.Vector3(-p.shoulderSpread, elbowY - p.forearmLen / 2, 0),
    rightForearm: new THREE.Vector3(p.shoulderSpread, elbowY - p.forearmLen / 2, 0),
    leftThigh: new THREE.Vector3(-p.hipSpread, thighCenterY, 0),
    rightThigh: new THREE.Vector3(p.hipSpread, thighCenterY, 0),
    leftShin: new THREE.Vector3(-p.hipSpread, shinCenterY, 0),
    rightShin: new THREE.Vector3(p.hipSpread, shinCenterY, 0),
  };

  const bodies = {};
  const colliders = {};
  const joints = [];

  const spawnQuat = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    spawn.facing || 0
  );

  function toWorldPos(localVec) {
    const v = localVec.clone().multiplyScalar(s).applyQuaternion(spawnQuat);
    return { x: spawn.x + v.x, y: spawn.y + v.y, z: spawn.z + v.z };
  }

  function makeBody(name, colliderDesc, opts = {}) {
    const wp = toWorldPos(localPositions[name]);
    const bodyDesc = rapier.RigidBodyDesc.dynamic()
      .setTranslation(wp.x, wp.y, wp.z)
      .setRotation({ x: spawnQuat.x, y: spawnQuat.y, z: spawnQuat.z, w: spawnQuat.w })
      .setLinearDamping(opts.linearDamping ?? 0.55)
      .setAngularDamping(opts.angularDamping ?? 2.4)
      // CCD: punch/kick limb tips reach ~11 m/s (~0.18 m/step) and could
      // tunnel clean through another fighter's thin limb capsule or torso
      // edge between discrete steps; continuous collision registers them.
      .setCcdEnabled(true)
      .setCanSleep(false);

    const body = world.createRigidBody(bodyDesc);
    const col = world.createCollider(
      colliderDesc
        .setDensity(opts.density ?? 1.0)
        .setFriction(opts.friction ?? 0.72)
        .setRestitution(opts.restitution ?? 0.08)
        .setCollisionGroups(collisionGroups),
      body
    );

    bodies[name] = body;
    colliders[name] = col;
    return body;
  }

  // Create rigid bodies scaled to match visual geometry
  makeBody(
    'hips',
    rapier.ColliderDesc.cuboid(
      (p.torsoWidth * 0.76 * s) / 2,
      (0.28 * s) / 2,
      (p.torsoDepth * 0.82 * s) / 2
    ),
    { density: 2.3, linearDamping: 0.45, angularDamping: 5.8, friction: 0.35 }
  );

  makeBody(
    'torso',
    rapier.ColliderDesc.cuboid(
      (p.torsoWidth * 0.94 * s) / 2,
      (p.torsoHeight * 0.94 * s) / 2,
      (p.torsoDepth * 0.94 * s) / 2
    ),
    { density: 1.8, linearDamping: 0.45, angularDamping: 5.4, friction: 0.35 }
  );

  makeBody(
    'head',
    rapier.ColliderDesc.ball(p.headRadius * 0.96 * s),
    { density: 0.8, linearDamping: 0.55, angularDamping: 4.8, restitution: 0.1 }
  );

  // Arms (fuller solid capsules with extra rigidity so hands block & push instead of clipping)
  const makeArmBody = (name, len, rScale = 1.04) =>
    makeBody(
      name,
      rapier.ColliderDesc.capsule((len * 0.36) * s, p.armThickness * rScale * s),
      { density: 0.72, linearDamping: 0.65, angularDamping: 5.2, friction: 0.45 }
    );

  makeArmBody('leftUpperArm', p.upperArmLen, 1.04);
  makeArmBody('rightUpperArm', p.upperArmLen, 1.04);
  makeArmBody('leftForearm', p.forearmLen, 1.02);
  makeArmBody('rightForearm', p.forearmLen, 1.02);

  // Legs (fuller solid capsules with moderate rigidity so feet register physically)
  const makeLegBody = (name, len, rScale = 1.05, extraHalfH = 0, friction = 0.2) =>
    makeBody(
      name,
      rapier.ColliderDesc.capsule((len * 0.34 + extraHalfH) * s, p.legThickness * rScale * s),
      { density: 1.15, linearDamping: 0.45, angularDamping: 5.2, friction }
    );

  makeLegBody('leftThigh', p.thighLen, 1.04, 0, 0.16);
  makeLegBody('rightThigh', p.thighLen, 1.04, 0, 0.16);
  makeLegBody('leftShin', p.shinLen, 1.04, 0.05, 0.22);
  makeLegBody('rightShin', p.shinLen, 1.04, 0.05, 0.22);

  // Helper to attach spherical impulse joints at exact shared local anchors
  function linkSpherical(nameA, nameB, anchorA, anchorB) {
    const jData = rapier.JointData.spherical(
      { x: anchorA.x * s, y: anchorA.y * s, z: anchorA.z * s },
      { x: anchorB.x * s, y: anchorB.y * s, z: anchorB.z * s }
    );
    const joint = world.createImpulseJoint(jData, bodies[nameA], bodies[nameB], true);
    joints.push(joint);
    return joint;
  }

  // Spine & Neck
  linkSpherical(
    'hips',
    'torso',
    { x: 0, y: 0.16, z: 0 },
    { x: 0, y: -p.torsoHeight / 2, z: 0 }
  );
  linkSpherical(
    'torso',
    'head',
    { x: 0, y: p.torsoHeight / 2, z: 0.02 },
    { x: 0, y: -p.headRadius * 0.86, z: -0.02 }
  );

  // Shoulders & Elbows
  linkSpherical(
    'torso',
    'leftUpperArm',
    { x: -p.shoulderSpread, y: p.torsoHeight / 2 - 0.14, z: 0 },
    { x: 0, y: p.upperArmLen / 2, z: 0 }
  );
  linkSpherical(
    'torso',
    'rightUpperArm',
    { x: p.shoulderSpread, y: p.torsoHeight / 2 - 0.14, z: 0 },
    { x: 0, y: p.upperArmLen / 2, z: 0 }
  );
  linkSpherical(
    'leftUpperArm',
    'leftForearm',
    { x: 0, y: -p.upperArmLen / 2, z: 0 },
    { x: 0, y: p.forearmLen / 2, z: 0 }
  );
  linkSpherical(
    'rightUpperArm',
    'rightForearm',
    { x: 0, y: -p.upperArmLen / 2, z: 0 },
    { x: 0, y: p.forearmLen / 2, z: 0 }
  );

  // Hips & Knees
  linkSpherical(
    'hips',
    'leftThigh',
    { x: -p.hipSpread, y: -0.06, z: 0 },
    { x: 0, y: p.thighLen / 2, z: 0 }
  );
  linkSpherical(
    'hips',
    'rightThigh',
    { x: p.hipSpread, y: -0.06, z: 0 },
    { x: 0, y: p.thighLen / 2, z: 0 }
  );
  linkSpherical(
    'leftThigh',
    'leftShin',
    { x: 0, y: -p.thighLen / 2, z: 0 },
    { x: 0, y: p.shinLen / 2, z: 0 }
  );
  linkSpherical(
    'rightThigh',
    'rightShin',
    { x: 0, y: -p.thighLen / 2, z: 0 },
    { x: 0, y: p.shinLen / 2, z: 0 }
  );

  function syncVisuals() {
    for (const name of partNames) {
      const part = character.parts[name];
      const body = bodies[name];
      if (!part || !body) continue;

      const t = body.translation();
      const r = body.rotation();
      _quat.set(r.x, r.y, r.z, r.w);
      part.quaternion.copy(_quat);

      _offset
        .copy(character.partPivotOffsets[name])
        .multiplyScalar(s)
        .applyQuaternion(_quat);
      part.position.set(t.x + _offset.x, t.y + _offset.y, t.z + _offset.z);
    }
  }

  function resetToSpawn(newSpawn) {
    const q = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      newSpawn.facing || 0
    );
    for (const name of partNames) {
      const body = bodies[name];
      const v = localPositions[name].clone().multiplyScalar(s).applyQuaternion(q);
      body.setTranslation({ x: newSpawn.x + v.x, y: newSpawn.y + v.y, z: newSpawn.z + v.z }, true);
      body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
  }

  function getWorldCenter() {
    const t = bodies.hips.translation();
    return new THREE.Vector3(t.x, t.y, t.z);
  }

  function getHandAnchorLocal(side = 'right') {
    return { x: 0, y: (-p.forearmLen / 2 - 0.04) * s, z: 0 };
  }

  function getHandWorldPos(side = 'right') {
    const name = side === 'left' ? 'leftForearm' : 'rightForearm';
    const body = bodies[name];
    const t = body.translation();
    const r = body.rotation();
    _quat.set(r.x, r.y, r.z, r.w);
    _offset.set(0, (-p.forearmLen / 2 - 0.04) * s, 0).applyQuaternion(_quat);
    return new THREE.Vector3(t.x + _offset.x, t.y + _offset.y, t.z + _offset.z);
  }

  function dispose() {
    for (const j of joints) {
      world.removeImpulseJoint(j, true);
    }
    for (const name of partNames) {
      if (bodies[name]) {
        world.removeRigidBody(bodies[name]);
      }
    }
  }

  syncVisuals();

  return {
    slotIndex,
    character,
    visualRoot,
    bodies,
    colliders,
    joints,
    scale: s,
    targetHipHeight: hipCenterY * s,
    syncVisuals,
    resetToSpawn,
    getWorldCenter,
    getHandAnchorLocal,
    getHandWorldPos,
    dispose,
  };
}
