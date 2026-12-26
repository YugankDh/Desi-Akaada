import * as THREE from 'https://esm.sh/three@0.170.0';
import { ALL_FIGHTER_BITS, COLLISION_BITS, packCollisionGroups } from '../physics/physicsWorld.js';

/**
 * Reusable arena construction kit (visual geometry + physics collider descriptors
 * are registered separately, matching rooftopArena's existing convention:
 *   colliders[] entries { type:'box', label, position:{x,y,z}, size:{x,y,z} }
 * are turned into static Rapier bodies by physicsWorld.js).
 *
 * Built for reuse across future arenas (Wedding Venue, Railway Station,
 * Bazaar, Construction Site):
 *  - Static: boxes/platforms, stairs, hazard strips, AC units, fixed water
 *    tanks, satellite dishes, plant pots.
 *  - Dynamic props (real Rapier bodies via attachPhysics): pushable crates,
 *    rollable barrels, loose water tanks, fragile pots (shatter on hard hits).
 *  - Destructibles: breakable railings + breakable bridge planks, toggled by
 *    label in the physics world, restored by resetInteractives().
 *  - Pendulum obstacles: hanging signs + hanging platforms on spherical-joint
 *    chains — fighters can push, swing on, and be knocked by them.
 */
export function createArenaKit({ group, colliders }) {
  const geometries = [];
  const materials = [];
  const breakables = [];
  const props = [];
  const shards = [];
  let physicsWorld = null;
  let breakCounter = 0;
  let lastElapsed = 0;
  let lastCheckT = 0;
  const peakBySlot = new Map();

  const trackGeo = (g) => { geometries.push(g); return g; };
  const trackMat = (m) => { materials.push(m); return m; };
  const makeMat = (color, roughness = 0.88, metalness = 0.04, flatShading = true) =>
    trackMat(new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading }));

  const MAT = {
    concrete: makeMat(0xd6c7b2, 0.92, 0.02),
    concreteDark: makeMat(0xbfae97, 0.92, 0.02),
    terracotta: makeMat(0xc75c3c, 0.82, 0.04),
    trimRed: makeMat(0xc84b31, 0.82, 0.04),
    hazardYellow: makeMat(0xf4b41a, 0.65, 0.05),
    hazardRed: makeMat(0xd93829, 0.65, 0.05),
    wood: makeMat(0xb07a45, 0.85, 0.02),
    woodDark: makeMat(0x7c5330, 0.88, 0.02),
    metalTeal: makeMat(0x1f8a80, 0.55, 0.25),
    metalGrey: makeMat(0x9aa5ad, 0.5, 0.35),
    tankBlack: makeMat(0x23272e, 0.45, 0.18, false),
    dishWhite: makeMat(0xeef2f5, 0.42, 0.15, false),
    pot: makeMat(0xb85a3a, 0.85, 0.02),
    plant: makeMat(0x3a8f49, 0.82, 0.02),
    buildingWarm: makeMat(0xe8bd8a, 0.92, 0.02),
    buildingPink: makeMat(0xe8a48c, 0.92, 0.02),
    barrelBlue: makeMat(0x2b6cb0, 0.5, 0.3, false),
    barrelRed: makeMat(0xb03a2b, 0.5, 0.3, false),
    chain: makeMat(0x4b4f57, 0.45, 0.6, false),
  };

  function pushCollider(label, x, y, z, w, h, d) {
    colliders.push({ type: 'box', label, position: { x, y, z }, size: { x: w, y: h, z: d } });
  }

  function addBox(w, h, d, x, y, z, mat, opts = {}) {
    const mesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), mat || MAT.concrete);
    mesh.position.set(x, y, z);
    mesh.castShadow = opts.castShadow ?? true;
    mesh.receiveShadow = opts.receiveShadow ?? true;
    if (opts.rotation) mesh.rotation.set(opts.rotation[0], opts.rotation[1], opts.rotation[2]);
    if (opts.name) mesh.name = opts.name;
    (opts.parent || group).add(mesh);
    if (opts.label) pushCollider(opts.label, x, y, z, w, h, d);
    return mesh;
  }

  function addStairs({ cx, cz, width = 2, steps = 10, rise = 0.3, tread = 0.42, yaw = Math.PI, baseY = 0, labelPrefix = 'stairs' }) {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const alongZ = Math.abs(fz) >= Math.abs(fx);
    for (let i = 0; i < steps; i++) {
      const h = (i + 1) * rise;
      const off = (i + 0.5) * tread;
      const x = cx + fx * off;
      const z = cz + fz * off;
      const mat = i % 2 === 0 ? MAT.concrete : MAT.concreteDark;
      addBox(alongZ ? width : tread, h, alongZ ? tread : width, x, baseY + h / 2, z, mat,
        { label: `${labelPrefix}_${i}`, name: `${labelPrefix}_step_${i}` });
      // Nosing front sits 0.01 proud of the step front face (was flush,
      // so the two front faces fought over the top strip of each riser).
      addBox(alongZ ? width : 0.09, 0.05, alongZ ? 0.09 : width,
        x + fx * (alongZ ? 0 : tread / 2 - 0.035), baseY + h + 0.001,
        z + fz * (alongZ ? tread / 2 - 0.035 : 0), MAT.terracotta, { castShadow: false });
    }
  }

  function addHazardStrip({ x, z, length, alongX = true, y = 0.03 }) {
    const segLen = 0.85;
    const count = Math.max(1, Math.floor(length / segLen));
    const start = -((count - 1) * segLen) / 2;
    for (let i = 0; i < count; i++) {
      const mat = i % 2 === 0 ? MAT.hazardYellow : MAT.hazardRed;
      const sx = alongX ? x + start + i * segLen : x;
      const sz = alongX ? z : z + start + i * segLen;
      addBox(alongX ? segLen - 0.02 : 0.34, 0.06, alongX ? 0.34 : segLen - 0.02, sx, y, sz, mat, { castShadow: false });
    }
  }

  // ---- Destructibles: railings + bridge planks ------------------------------

  function addBreakableRailing({ cx, cz, baseY, length = 1.35, yaw = 0 }) {
    const label = `breakable_rail_${breakCounter++}`;
    const g = new THREE.Group();
    g.position.set(cx, baseY, cz);
    g.rotation.y = yaw;
    group.add(g);
    const postGeo = trackGeo(new THREE.BoxGeometry(0.09, 1.05, 0.09));
    [-1, 1].forEach((s) => {
      const post = new THREE.Mesh(postGeo, MAT.metalTeal);
      post.position.set((s * (length / 2 - 0.07)), 0.525, 0);
      post.castShadow = true;
      g.add(post);
    });
    const topRail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(length, 0.1, 0.13)), MAT.metalTeal);
    topRail.position.y = 1.0;
    topRail.castShadow = true;
    g.add(topRail);
    const midRail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(length, 0.07, 0.1)), MAT.metalGrey);
    midRail.position.y = 0.55;
    midRail.castShadow = true;
    g.add(midRail);
    const alongZ = Math.abs(Math.sin(yaw)) > 0.5;
    pushCollider(label, cx, baseY + 0.525, cz, alongZ ? 0.14 : length, 1.05, alongZ ? length : 0.14);
    const rec = { kind: 'railing', label, group: g, cx, cz, baseY, length, yaw, broken: false, breakT: 0, origY: baseY };
    breakables.push(rec);
    return rec;
  }

  /** Bridge plank that breaks under sustained weight (>0.55s standing on it) or a hard impact. */
  function addBreakablePlank({ cx, cz, cy, w = 0.52, d = 1.5 }) {
    const label = `breakable_plank_${breakCounter++}`;
    const g = new THREE.Group();
    g.position.set(cx, cy, cz);
    group.add(g);
    const board = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.09, d)), MAT.woodDark);
    board.castShadow = true;
    board.receiveShadow = true;
    g.add(board);
    // Crack strips on top so the weak plank reads as weak
    [-0.3, 0.05, 0.38].forEach((zo) => {
      const crack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w * 0.7, 0.012, 0.05)), MAT.tankBlack);
      crack.position.set(0, 0.046, zo * (d / 2)); // embedded 0.005 into the board top
      crack.rotation.y = (zo > 0 ? 0.4 : -0.3);
      g.add(crack);
    });
    pushCollider(label, cx, cy, cz, w, 0.09, d);
    const rec = {
      kind: 'plank', label, group: g, cx, cz, baseY: cy,
      topY: cy + 0.045, w, d,
      broken: false, breakT: 0, origY: cy, standTime: 0,
    };
    breakables.push(rec);
    return rec;
  }

  function breakRecord(b) {
    b.broken = true;
    b.breakT = 0;
    if (physicsWorld) physicsWorld.disableCollider(b.label);
  }

  // ---- Dynamic props ---------------------------------------------------------

  function addCrate({ x, y, z, size = 0.72, rotY = 0 }) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    group.add(g);
    const core = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(size, size, size)), MAT.wood);
    core.castShadow = true;
    core.receiveShadow = true;
    g.add(core);
    const half = size / 2;
    const cornerGeo = trackGeo(new THREE.BoxGeometry(0.11, size + 0.02, 0.11));
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      const c = new THREE.Mesh(cornerGeo, MAT.woodDark);
      c.position.set(sx * (half - 0.045), 0, sz * (half - 0.045)); // outer face 0.01 proud of core (was flush)
      c.castShadow = true;
      g.add(c);
    });
    [-1, 1].forEach((sz) => {
      const slat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(size, 0.12, 0.04)), MAT.woodDark);
      slat.position.set(0, 0, sz * (half + 0.005));
      slat.castShadow = true;
      g.add(slat);
    });
    const prop = {
      kind: 'crate', group: g, size,
      spawn: { x, y, z, rotY },
      shape: { type: 'box', halfExtents: { x: half, y: half, z: half }, density: 0.85, friction: 0.65, restitution: 0.12 },
      body: null,
    };
    props.push(prop);
    return prop;
  }

  /** Rollable steel barrel (cylinder body — tips over and rolls when shoved/thrown). */
  function addBarrel({ x, y, z, radius = 0.34, height = 0.9, color = 'blue' }) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    group.add(g);
    const mat = color === 'red' ? MAT.barrelRed : MAT.barrelBlue;
    const drum = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(radius, radius, height, 14)), mat);
    drum.castShadow = true;
    drum.receiveShadow = true;
    g.add(drum);
    [-0.28, 0, 0.28].forEach((yo) => {
      const rib = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(radius + 0.012, 0.022, 6, 18)), mat);
      rib.rotation.x = Math.PI / 2;
      rib.position.y = yo * height;
      g.add(rib);
    });
    const lid = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(radius * 0.92, radius * 0.92, 0.04, 14)), MAT.metalGrey);
    lid.position.y = height / 2 + 0.02;
    g.add(lid);
    const prop = {
      kind: 'barrel', group: g,
      spawn: { x, y, z, rotY: 0 },
      shape: { type: 'cylinder', halfHeight: height / 2, radius, density: 1.05, friction: 0.55, restitution: 0.18 },
      body: null,
    };
    props.push(prop);
    return prop;
  }

  /** Loose (unmounted) water tank — big, heavy, slow to push, rolls when hurled. */
  function addLooseTank({ x, y, z, radius = 0.55, height = 1.5 }) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    group.add(g);
    const bodyMesh = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(radius, radius, height, 16)), MAT.tankBlack);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    g.add(bodyMesh);
    for (let i = 0; i < 3; i++) {
      const rib = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(radius + 0.015, 0.04, 6, 20)), MAT.tankBlack);
      rib.rotation.x = Math.PI / 2;
      rib.position.y = -height / 2 + 0.35 + i * (height - 0.7) / 2;
      g.add(rib);
    }
    const lid = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(radius * 0.45, radius * 0.52, 0.14, 12)), MAT.metalGrey);
    lid.position.y = height / 2 + 0.07;
    lid.castShadow = true;
    g.add(lid);
    const prop = {
      kind: 'tank', group: g,
      spawn: { x, y, z, rotY: 0 },
      // Heavy: punches shove it, throws mostly stagger it — mostly a rolling wall.
      // Low base friction (wet tank base): flat-bottom props mostly slide-stop
      // under friction, so this keeps shoves satisfying instead of glued to the deck.
      shape: { type: 'cylinder', halfHeight: height / 2, radius, density: 1.5, friction: 0.32, restitution: 0.08 },
      body: null,
    };
    props.push(prop);
    return prop;
  }

  /** Fragile terracotta pot — a dynamic prop that shatters into shards on hard fighter impacts. */
  function addFragilePot({ x, y, z, radius = 0.28, height = 0.5 }) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    group.add(g);
    const pot = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(radius, radius * 0.72, height, 11)), MAT.pot);
    pot.castShadow = true;
    pot.receiveShadow = true;
    g.add(pot);
    const rim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(radius * 0.96, 0.035, 6, 14)), MAT.terracotta);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = height / 2;
    g.add(rim);
    const prop = {
      kind: 'pot', group: g, fragile: true,
      spawn: { x, y, z, rotY: 0 },
      // Low friction: walking shoves slide it away; hard impacts still shatter it.
      shape: { type: 'cylinder', halfHeight: height / 2, radius, density: 0.7, friction: 0.3, restitution: 0.15 },
      body: null,
    };
    props.push(prop);
    return prop;
  }

  function spawnShards(pos) {
    for (let i = 0; i < 6; i++) {
      const mesh = new THREE.Mesh(trackGeo(new THREE.TetrahedronGeometry(0.09 + Math.random() * 0.06)), MAT.pot);
      mesh.position.copy(pos);
      mesh.castShadow = true;
      group.add(mesh);
      shards.push({
        mesh,
        life: 1.1 + Math.random() * 0.3,
        vel: new THREE.Vector3((Math.random() - 0.5) * 4.4, 2.2 + Math.random() * 2.4, (Math.random() - 0.5) * 4.4),
        spin: new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14),
      });
    }
  }

  /** Hanging sign on two chain joints from a static frame. Swings when pushed/struck. */
  function addHangingSign({ cx, cz, baseY = 0, anchorY = 3.3, width = 2.0, height = 0.8, chainLen = 0.55, label = 'hanging_sign' }) {
    const postX = width / 2 + 0.3;
    [-1, 1].forEach((s, i) => {
      addBox(0.13, anchorY - baseY, 0.13, cx + s * postX, baseY + (anchorY - baseY) / 2, cz, MAT.woodDark,
        { label: `${label}_post_${i}` });
    });
    addBox(width + 0.75, 0.13, 0.13, cx, anchorY + 0.07, cz, MAT.woodDark, { label: `${label}_bar` });

    const g = new THREE.Group();
    const cy = anchorY - chainLen - height / 2;
    g.position.set(cx, cy, cz);
    group.add(g);
    const board = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(width, height, 0.07)), MAT.wood);
    board.castShadow = true;
    board.receiveShadow = true;
    g.add(board);
    const stripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(width * 0.88, 0.16, 0.02)), MAT.trimRed);
    stripe.position.set(0, height * 0.22, 0.04); // embedded into the board face (was flush-backed)
    g.add(stripe);
    // Abstract painted "lettering" bars on the face
    [-0.55, -0.15, 0.25, 0.6].forEach((xo, i) => {
      const bar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.22, i % 2 ? 0.3 : 0.38, 0.02)), MAT.tankBlack);
      bar.position.set(xo * width * 0.5, -height * 0.08, 0.04);
      g.add(bar);
    });
    const off = width / 2 - 0.18;
    [-1, 1].forEach((s) => {
      const batten = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.09, height, 0.1)), MAT.woodDark);
      batten.position.set(s * (width / 2 - 0.05), 0, 0);
      g.add(batten);
    });

    // Rigid chain-link rods (separate bodies + ball joints; see createPropBody)
    const links = [-1, 1].map((s) => {
      const rodCenter = { x: cx + s * off, y: anchorY - chainLen / 2, z: cz };
      const lg = new THREE.Group();
      lg.position.set(rodCenter.x, rodCenter.y, rodCenter.z);
      group.add(lg);
      const rod = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.025, 0.025, chainLen, 6)), MAT.chain);
      rod.castShadow = true;
      lg.add(rod);
      return {
        group: lg, body: null, rodLen: chainLen, rodCenter,
        fixed: { x: cx + s * off, y: anchorY, z: cz },
        boardLocal: { x: s * off, y: height / 2, z: 0 },
      };
    });

    const prop = {
      kind: 'sign', group: g, links,
      spawn: { x: cx, y: cy, z: cz, rotY: 0 },
      shape: { type: 'box', halfExtents: { x: width / 2, y: height / 2, z: 0.05 }, density: 1.1, friction: 0.55, restitution: 0.15 },
      body: null,
    };
    props.push(prop);
    return prop;
  }

  /** Hanging swing-platform (scaffold deck on two chains) — ride it, tip it, swing it.
   *  Board attach points sit 0.3 above the deck on bracket posts so the deck's
   *  centre of mass hangs below the joint line — with attach at deck level the
   *  board pitches freely about the joint axis and riders slide off. */
  function addHangingPlatform({ cx, cz, anchorY, chainLen = 1.35, width = 2.4, depth = 1.1, label = 'hanging_platform' }) {
    const g = new THREE.Group();
    const attachY = 0.3;
    const cy = anchorY - chainLen - (attachY - 0.05);
    g.position.set(cx, cy, cz);
    group.add(g);
    [-1, 0, 1].forEach((i) => {
      const plank = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(width, 0.09, depth / 3 - 0.04)),
        i === 0 ? MAT.woodDark : MAT.wood
      );
      plank.position.set(0, 0, i * (depth / 3));
      plank.castShadow = true;
      plank.receiveShadow = true;
      g.add(plank);
    });
    const off = width / 2 - 0.18;
    [-1, 1].forEach((s) => {
      const bracket = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, attachY + 0.04, 0.08)), MAT.chain);
      bracket.position.set(s * off, attachY / 2, 0);
      bracket.castShadow = true;
      g.add(bracket);
    });
    const rodLen = chainLen - 0.05;
    const links = [-1, 1].map((s) => {
      const rodCenter = { x: cx + s * off, y: anchorY - rodLen / 2, z: cz };
      const lg = new THREE.Group();
      lg.position.set(rodCenter.x, rodCenter.y, rodCenter.z);
      group.add(lg);
      const rod = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.028, 0.028, rodLen, 6)), MAT.chain);
      rod.castShadow = true;
      lg.add(rod);
      return {
        group: lg, body: null, rodLen, rodCenter,
        fixed: { x: cx + s * off, y: anchorY, z: cz },
        boardLocal: { x: s * off, y: attachY, z: 0 },
      };
    });
    const prop = {
      kind: 'platform', group: g, links,
      spawn: { x: cx, y: cy, z: cz, rotY: 0 },
      shape: { type: 'box', halfExtents: { x: width / 2, y: 0.05, z: depth / 2 }, density: 1.4, friction: 0.85, restitution: 0.05 },
      body: null,
    };
    props.push(prop);
    return prop;
  }

  function createPropBody(prop) {
    const s = prop.shape;
    const base = { position: prop.spawn, rotationY: prop.spawn.rotY || 0 };
    if (s.type === 'cylinder') {
      prop.body = physicsWorld.createDynamicCylinder({
        ...base, halfHeight: s.halfHeight, radius: s.radius,
        density: s.density, friction: s.friction, restitution: s.restitution,
      });
    } else {
      prop.body = physicsWorld.createDynamicBox({
        ...base, halfExtents: s.halfExtents,
        density: s.density, friction: s.friction, restitution: s.restitution,
      });
    }
    // Pendulum hangers: rigid link rods ball-jointed at both ends
    // (fixed anchor <-> rod top, rod bottom <-> board). Spherical joints pin
    // anchor POINTS together, so the rod body provides the fixed length.
    // Rods collide with arena+fighters only (never props/board) to avoid
    // joint-contact jitter at the endpoints.
    if (prop.links) {
      const rodGroups = packCollisionGroups(
        COLLISION_BITS.projectile,
        COLLISION_BITS.arena | ALL_FIGHTER_BITS
      );
      prop.joints = [];
      for (const link of prop.links) {
        if (!link.body) {
          link.body = physicsWorld.createDynamicBox({
            position: link.rodCenter,
            halfExtents: { x: 0.03, y: link.rodLen / 2, z: 0.03 },
            density: 0.8, friction: 0.4, restitution: 0.05,
            collisionGroups: rodGroups,
          });
        }
        const fixed = physicsWorld.createFixedBody(link.fixed);
        prop.joints.push(physicsWorld.createSphericalJoint(
          fixed, { x: 0, y: 0, z: 0 }, link.body, { x: 0, y: link.rodLen / 2, z: 0 }));
        prop.joints.push(physicsWorld.createSphericalJoint(
          link.body, { x: 0, y: -link.rodLen / 2, z: 0 }, prop.body, link.boardLocal));
      }
    }
  }

  function attachPhysics(pw) {
    physicsWorld = pw;
    for (const prop of props) {
      if (!prop.body) createPropBody(prop);
    }
  }

  // ---- Static builders used by arenas ---------------------------------------

  function addACUnit({ x, z, baseY, yaw = 0, label = 'ac_unit' }) {
    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    g.rotation.y = yaw;
    group.add(g);
    const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.45, 1.0, 0.95)), MAT.metalGrey);
    body.position.y = 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);
    const fan = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.34, 0.34, 0.07, 14)), MAT.tankBlack);
    fan.position.set(-0.3, 1.03, 0);
    fan.castShadow = true;
    g.add(fan);
    const vent = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.7, 0.55, 0.05)), MAT.tankBlack);
    vent.position.set(0.35, 0.5, 0.49); // embedded 0.01 into the body front (was flush-backed)
    g.add(vent);
    pushCollider(label, x, baseY + 0.5, z, Math.abs(Math.sin(yaw)) > 0.5 ? 0.95 : 1.45, 1.0, Math.abs(Math.sin(yaw)) > 0.5 ? 1.45 : 0.95);
    return g;
  }

  function addWaterTank({ x, z, baseY, label = 'water_tank' }) {
    addBox(2.0, 0.5, 2.0, x, baseY + 0.25, z, MAT.terracotta, { label: `${label}_plinth` });
    const g = new THREE.Group();
    g.position.set(x, baseY + 0.5, z);
    group.add(g);
    const bodyMesh = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.82, 0.82, 1.8, 14)), MAT.tankBlack);
    bodyMesh.position.y = 0.9;
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    g.add(bodyMesh);
    for (let i = 0; i < 3; i++) {
      const rib = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.83, 0.04, 6, 16)), MAT.tankBlack);
      rib.rotation.x = Math.PI / 2;
      rib.position.y = 0.4 + i * 0.5;
      g.add(rib);
    }
    const lid = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.36, 0.4, 0.14, 10)), MAT.metalGrey);
    lid.position.y = 1.86;
    lid.castShadow = true;
    g.add(lid);
    pushCollider(`${label}_body`, x, baseY + 0.5 + 0.9, z, 1.62, 1.8, 1.62);
    return g;
  }

  function addDish({ x, z, baseY, yaw = 0, label = 'sat_dish' }) {
    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    g.rotation.y = yaw;
    group.add(g);
    const pole = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.06, 0.08, 1.6, 8)), MAT.metalGrey);
    pole.position.y = 0.8;
    pole.castShadow = true;
    g.add(pole);
    const head = new THREE.Group();
    head.position.set(0, 1.58, 0.05);
    head.rotation.set(-0.55, 0, 0);
    const bowl = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.72, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.34)), MAT.dishWhite);
    bowl.rotation.x = Math.PI;
    bowl.castShadow = true;
    head.add(bowl);
    g.add(head);
    pushCollider(label, x, baseY + 0.8, z, 0.2, 1.6, 0.2);
    return g;
  }

  function addPlantPot({ x, z, baseY = 0, scale = 1 }) {
    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    group.add(g);
    const pot = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.3 * scale, 0.22 * scale, 0.48 * scale, 9)), MAT.pot);
    pot.position.y = 0.24 * scale;
    pot.castShadow = true;
    g.add(pot);
    const bush = new THREE.Mesh(trackGeo(new THREE.DodecahedronGeometry(0.34 * scale, 0)), MAT.plant);
    bush.position.y = 0.64 * scale;
    bush.castShadow = true;
    g.add(bush);
    return g;
  }

  // ---- Interaction checks (called per frame from sceneManager) ---------------

  /**
   * Railings break on hard stunned/airborne impacts. Bridge planks break on
   * sustained standing weight or hard impacts. Fragile pots shatter on hard
   * fighter impacts. Impact speed uses a 0.3s peak-speed window per fighter,
   * because the solver absorbs impact velocity in the impact step itself.
   */
  function checkBreakables(dynamics, now = 0) {
    if (!physicsWorld || !dynamics) return [];
    const dt = Math.max(0, Math.min(0.05, now - lastCheckT));
    lastCheckT = now;
    for (const d of dynamics) {
      const rec = peakBySlot.get(d.slotIndex);
      const hSpeed = d.hSpeed ?? d.speed;
      if (!rec || d.speed > rec.peak || now - rec.t > 0.3) {
        peakBySlot.set(d.slotIndex, { peak: d.speed, peakH: hSpeed, t: now });
      } else if (hSpeed > (rec.peakH ?? 0)) {
        rec.peakH = hSpeed;
      }
    }
    const peakOf = (d) => peakBySlot.get(d.slotIndex)?.peak ?? d.speed;
    const peakHOf = (d) => peakBySlot.get(d.slotIndex)?.peakH ?? d.hSpeed ?? d.speed;
    const broke = [];

    for (const b of breakables) {
      if (b.broken) continue;
      if (b.kind === 'plank') {
        let occupied = false;
        for (const d of dynamics) {
          if (d.eliminated) continue;
          const dx = Math.abs(d.x - b.cx);
          const dz = Math.abs(d.z - b.cz);
          if (dx > 0.62 || dz > 1.0) continue;
          const impact = peakOf(d) > 4.5 && (d.stunned || d.y > b.topY + 0.9) && dx < 0.6 && dz < 0.9;
          if (impact) { breakRecord(b); broke.push(b); break; }
          if (d.y > b.topY - 0.25 && d.y < b.topY + 1.15 && d.speed < 2.2) occupied = true;
        }
        if (b.broken) continue;
        b.standTime = occupied ? b.standTime + dt : Math.max(0, b.standTime - dt * 2);
        if (b.standTime > 0.55) { breakRecord(b); broke.push(b); }
        continue;
      }
      // railing
      for (const d of dynamics) {
        if (d.eliminated) continue;
        if (peakOf(d) < 4.2) continue;
        if (!(d.stunned || d.y > b.baseY + 0.9)) continue;
        if (d.y < b.baseY - 0.4 || d.y > b.baseY + 1.6) continue;
        const dx = d.x - b.cx;
        const dz = d.z - b.cz;
        if (dx * dx + dz * dz < 0.95 * 0.95) { breakRecord(b); broke.push(b); break; }
      }
    }

    // Fragile pots shatter on hard fighter impacts (not gentle pushes).
    // Triggers: a thrown/punched body (stunned or airborne, peak > 4.2), or
    // any body barrelling in fast horizontally (peakH > 5.9 — above the ~5.7
    // horizontal peak of normal walking; total speed is not used here because
    // walk-bob vertical velocity inflates it). Walking just shoves the pot.
    for (const prop of props) {
      if (prop.kind !== 'pot' || !prop.body || prop.shattered) continue;
      const p = prop.group.position;
      for (const d of dynamics) {
        if (d.eliminated) continue;
        const peak = peakOf(d);
        const hardImpact = peakHOf(d) > 5.9 || (peak > 4.2 && (d.stunned || d.y > p.y + 0.55));
        if (!hardImpact) continue;
        const dx = d.x - p.x;
        const dy = d.y - p.y;
        const dz = d.z - p.z;
        if (dx * dx + dy * dy + dz * dz < 0.95 * 0.95) {
          prop.shattered = true;
          spawnShards(p.clone());
          physicsWorld.removeRigidBody(prop.body);
          prop.body = null;
          prop.group.visible = false;
          break;
        }
      }
    }
    return broke;
  }

  function resetInteractives() {
    for (const b of breakables) {
      b.broken = false;
      b.breakT = 0;
      b.standTime = 0;
      b.group.rotation.set(0, b.yaw || 0, 0);
      b.group.position.set(b.cx, b.origY, b.cz);
      if (physicsWorld) physicsWorld.enableCollider(b.label);
    }
    for (const shard of shards) {
      group.remove(shard.mesh);
      shard.mesh.geometry.dispose();
    }
    shards.length = 0;
    for (const prop of props) {
      if (!prop.body && physicsWorld) createPropBody(prop); // recreate shattered pots
      prop.shattered = false;
      prop.group.visible = true;
      if (!prop.body) continue;
      prop.body.setTranslation({ x: prop.spawn.x, y: prop.spawn.y, z: prop.spawn.z }, true);
      const ry = prop.spawn.rotY || 0;
      prop.body.setRotation({ x: 0, y: Math.sin(ry / 2), z: 0, w: Math.cos(ry / 2) }, true);
      prop.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      prop.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      prop.group.position.set(prop.spawn.x, prop.spawn.y, prop.spawn.z);
      prop.group.rotation.set(0, ry, 0);
      if (prop.links) {
        for (const link of prop.links) {
          if (!link.body) continue;
          link.body.setTranslation({ x: link.rodCenter.x, y: link.rodCenter.y, z: link.rodCenter.z }, true);
          link.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
          link.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
          link.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
          link.group.position.set(link.rodCenter.x, link.rodCenter.y, link.rodCenter.z);
          link.group.rotation.set(0, 0, 0);
        }
      }
    }
  }

  function update(elapsed) {
    const dt = Math.max(0, Math.min(0.05, elapsed - lastElapsed));
    lastElapsed = elapsed;
    for (const prop of props) {
      if (!prop.body) continue;
      const t = prop.body.translation();
      const r = prop.body.rotation();
      prop.group.position.set(t.x, t.y, t.z);
      prop.group.quaternion.set(r.x, r.y, r.z, r.w);
      if (prop.links) {
        for (const link of prop.links) {
          if (!link.body) continue;
          const lt = link.body.translation();
          const lr = link.body.rotation();
          link.group.position.set(lt.x, lt.y, lt.z);
          link.group.quaternion.set(lr.x, lr.y, lr.z, lr.w);
        }
      }
    }
    for (const b of breakables) {
      if (!b.broken || b.breakT >= 1) continue;
      b.breakT = Math.min(1, b.breakT + dt * 1.6);
      const t = b.breakT;
      b.group.rotation.x = t * (Math.PI * 0.52);
      b.group.position.y = b.origY - t * t * 3.2;
    }
    for (let i = shards.length - 1; i >= 0; i--) {
      const s = shards[i];
      s.life -= dt;
      if (s.life <= 0) {
        group.remove(s.mesh);
        s.mesh.geometry.dispose();
        shards.splice(i, 1);
        continue;
      }
      s.vel.y -= 14 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      s.mesh.rotation.x += s.spin.x * dt;
      s.mesh.rotation.y += s.spin.y * dt;
      s.mesh.rotation.z += s.spin.z * dt;
      if (s.life < 0.25) s.mesh.scale.setScalar(Math.max(0.01, s.life / 0.25));
    }
  }

  function dispose() {
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
  }

  return {
    addBox, addStairs, addHazardStrip,
    addBreakableRailing, addBreakablePlank, checkBreakables,
    addCrate, addBarrel, addLooseTank, addFragilePot,
    addHangingSign, addHangingPlatform,
    addACUnit, addWaterTank, addDish, addPlantPot,
    attachPhysics, resetInteractives, update, dispose,
    breakables, props, shards, materials: MAT,
  };
}
