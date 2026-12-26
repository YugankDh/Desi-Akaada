import RAPIER from 'https://esm.sh/@dimforge/rapier3d-compat@0.21.0';

let rapierInitPromise = null;

/**
 * Ensures Rapier WASM is initialized exactly once across React StrictMode remounts.
 */
export async function ensureRapierReady() {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init();
  }
  await rapierInitPromise;
  return RAPIER;
}

/**
 * Collision group packing (Rapier uses 32-bit int: upper 16 bits = membership, lower 16 = filter).
 * Bit 0: Arena/static geometry
 * Bit 1: Special projectiles (slipper, dumbbell)
 * Bits 2..6: Fighters P1..P5 (never collide with their own limbs!)
 */
export const COLLISION_BITS = {
  arena: 1 << 0,
  projectile: 1 << 1,
  fighterBase: 2,
  fighterCount: 5,
};
// Bits 2..6 — every fighter slot. NOTE: this must cover ALL roster slots;
// a 4-fighter mask here previously made P5's bit (64) invisible to every
// other fighter's filter, so PATHAAN ghosted straight through other players.
export const ALL_FIGHTER_BITS = ((1 << COLLISION_BITS.fighterCount) - 1) << COLLISION_BITS.fighterBase;

export function packCollisionGroups(membership, filter) {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

export function getFighterCollisionGroups(slotIndex) {
  const myBit = 1 << (COLLISION_BITS.fighterBase + slotIndex);
  const filter = (COLLISION_BITS.arena | COLLISION_BITS.projectile | ALL_FIGHTER_BITS) & ~myBit;
  return packCollisionGroups(myBit, filter);
}

export function getArenaCollisionGroups() {
  return packCollisionGroups(COLLISION_BITS.arena, 0xffff);
}

export function getProjectileCollisionGroups(ownerSlotIndex) {
  const ownerBit = 1 << (COLLISION_BITS.fighterBase + ownerSlotIndex);
  const filter = 0xffff & ~ownerBit;
  return packCollisionGroups(COLLISION_BITS.projectile, filter);
}

/**
 * Creates a Rapier world populated with fixed colliders matching the rooftop arena.
 */
export async function createPhysicsWorld(arenaColliders = []) {
  const rapier = await ensureRapierReady();

  // Slightly punchier gravity makes jumps & ragdoll tumbles feel snappier and funnier
  const world = new rapier.World({ x: 0.0, y: -18.0, z: 0.0 });
  world.integrationParameters.numSolverIterations = 16;
  world.integrationParameters.numAdditionalFrictionIterations = 6;

  const arenaGroups = getArenaCollisionGroups();
  const staticBodies = [];
  // Collider registry by label — lets maps toggle individual colliders
  // (breakable railings) and restore them on reset.
  const colliderRegistry = new Map();

  function spawnStaticCollider(desc, label) {
    const bodyDesc = rapier.RigidBodyDesc.fixed().setTranslation(
      desc.position.x,
      desc.position.y,
      desc.position.z
    );
    const body = world.createRigidBody(bodyDesc);
    const colliderDesc = rapier.ColliderDesc.cuboid(
      desc.size.x / 2,
      desc.size.y / 2,
      desc.size.z / 2
    )
      .setFriction(0.85)
      .setRestitution(0.08)
      .setCollisionGroups(arenaGroups);
    const collider = world.createCollider(colliderDesc, body);
    staticBodies.push(body);
    colliderRegistry.set(label, { desc, body, collider });
    return collider;
  }

  arenaColliders.forEach((desc, idx) => {
    if (desc.type !== 'box') return;
    spawnStaticCollider(desc, desc.label || `arena_box_${idx}`);
  });

  function disableCollider(label) {
    const entry = colliderRegistry.get(label);
    if (!entry || !entry.collider) return;
    world.removeCollider(entry.collider, true);
    entry.collider = null;
  }

  function enableCollider(label) {
    const entry = colliderRegistry.get(label);
    if (!entry || entry.collider) return;
    const { desc } = entry;
    const colliderDesc = rapier.ColliderDesc.cuboid(
      desc.size.x / 2,
      desc.size.y / 2,
      desc.size.z / 2
    )
      .setFriction(0.85)
      .setRestitution(0.08)
      .setCollisionGroups(arenaGroups);
    entry.collider = world.createCollider(colliderDesc, entry.body);
  }

  // Dynamic props (crates, barrels, tanks, signs, platforms). Uses the
  // projectile collision bit for membership so fighters (whose filter
  // includes that bit) collide with them, filter = everything.
  const propGroups = packCollisionGroups(COLLISION_BITS.projectile, 0xffff);

  function dynamicBodyDesc(position, rotationY, linearDamping, angularDamping) {
    const desc = rapier.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setLinearDamping(linearDamping)
      .setAngularDamping(angularDamping)
      .setCanSleep(false);
    if (rotationY) {
      desc.setRotation({ x: 0, y: Math.sin(rotationY / 2), z: 0, w: Math.cos(rotationY / 2) });
    }
    return desc;
  }

  function createDynamicBox({ position, rotationY = 0, halfExtents, density = 1, friction = 0.7, restitution = 0.1, linearDamping = 0.35, angularDamping = 1.6, collisionGroups = propGroups }) {
    const body = world.createRigidBody(dynamicBodyDesc(position, rotationY, linearDamping, angularDamping));
    world.createCollider(
      rapier.ColliderDesc.cuboid(halfExtents.x, halfExtents.y, halfExtents.z)
        .setDensity(density)
        .setFriction(friction)
        .setRestitution(restitution)
        .setCollisionGroups(collisionGroups),
      body
    );
    return body;
  }

  // Cylinder prop (barrel / loose water tank / pot) — rolls naturally.
  function createDynamicCylinder({ position, rotationY = 0, halfHeight, radius, density = 1, friction = 0.7, restitution = 0.1, linearDamping = 0.35, angularDamping = 1.6 }) {
    const body = world.createRigidBody(dynamicBodyDesc(position, rotationY, linearDamping, angularDamping));
    world.createCollider(
      rapier.ColliderDesc.cylinder(halfHeight, radius)
        .setDensity(density)
        .setFriction(friction)
        .setRestitution(restitution)
        .setCollisionGroups(propGroups),
      body
    );
    return body;
  }

  function createFixedBody(position) {
    return world.createRigidBody(
      rapier.RigidBodyDesc.fixed().setTranslation(position.x, position.y, position.z)
    );
  }

  // Spherical impulse joint between a fixed anchor point and a local anchor
  // on a dynamic body — the building block for hanging signs/platforms
  // (two of these = a rigid-rod swing that fighters can push and ride).
  function createSphericalJoint(bodyA, anchorA, bodyB, anchorB) {
    const jData = rapier.JointData.spherical(
      { x: anchorA.x, y: anchorA.y, z: anchorA.z },
      { x: anchorB.x, y: anchorB.y, z: anchorB.z }
    );
    return world.createImpulseJoint(jData, bodyA, bodyB, true);
  }

  function removeRigidBody(body) {
    if (body) world.removeRigidBody(body);
  }

  let steppedOnce = false;

  function step(dt) {
    world.timestep = dt;
    world.step();
    steppedOnce = true;
  }

  function raycastGround(origin, maxDist = 0.65, ignoreGroupsMask = null) {
    const ray = new rapier.Ray(origin, { x: 0, y: -1, z: 0 });
    const filterGroups = ignoreGroupsMask
      ? packCollisionGroups(ignoreGroupsMask, COLLISION_BITS.arena | COLLISION_BITS.projectile | ALL_FIGHTER_BITS)
      : packCollisionGroups(0xffff, COLLISION_BITS.arena | COLLISION_BITS.projectile);
    const hit = world.castRay(ray, maxDist, true, undefined, filterGroups);
    return hit ? (hit.timeOfImpact ?? hit.toi ?? 0) : null;
  }

  function dispose() {
    world.free();
  }

  return {
    rapier,
    world,
    step,
    raycastGround,
    dispose,
    hasStepped: () => steppedOnce,
    disableCollider,
    enableCollider,
    createDynamicBox,
    createDynamicCylinder,
    createFixedBody,
    createSphericalJoint,
    removeRigidBody,
  };
}
