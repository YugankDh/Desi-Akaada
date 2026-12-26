import * as THREE from 'https://esm.sh/three@0.170.0';
import { createArenaKit } from './mapKit.js';

/**
 * Indian Railway Station — arena #3.
 *
 * Same module contract as the other arenas (mapKit) plus
 * { id, spawnPoints, bounds, ambience }. Layout (x[-13,13], z[-10.5,18.5], north = -z):
 *  - Station building north with facade wall, arches, name board, ticket
 *    counters against it. Platform 1 (y=0.9) in front — fighters spawn here.
 *  - Track 1 pit (bed y=-0.9) with a PARKED train (static segments you can
 *    climb onto from the footbridge/plank), escape stairs at both ends.
 *  - Island Platform 2 (y=0.9) with shelter + benches between the tracks.
 *  - Track 2 pit with a MOVING train: a single dynamic body on a timetable
 *    (passes eastbound every ~24 s, ~7 s in the station). It plows through
 *    the pit, can be boarded mid-pass, and clears under the footbridge.
 *    Refuge strips along both faces + escape stairs in the south strip.
 *  - Platform 3 (y=0.9) south: chai stall, food cart, benches, luggage;
 *    open lethal south edge.
 *  - Footbridge (deck y=3.6) crossing both tracks with parapets, piers on
 *    each platform, a station clock, and access towers: stairs up the west
 *    end of Platform 1 and down the east end of Platform 3.
 * Enlarged layout: 6 m-deep Platform 1/3, 5 m island, wide pit walkways
 * beside the parked train, mid-pit + mid-refuge escape stairs, spawns
 * spread the full length of Platform 1 (both ends, quarters, centre).
 * Interactive: breakable railings on platform track edges, a breakable
 * plank shortcut over Track 1, fragile matka pots, swinging station sign,
 * pushable crates/suitcases/barrels, a dynamic vending cart, and the
 * moving train itself. Falls into track pits are survivable (beds have
 * escape stairs); ring-outs are off the south edge, platform ends, and
 * being thrown under/onto trains.
 */
export function createRailwayStationArena() {
  const group = new THREE.Group();
  group.name = 'IndianRailwayStationArena';
  const colliders = [];
  const geometries = [];
  const materials = [];
  const trackGeo = (g) => { geometries.push(g); return g; };
  const trackMat = (m) => { materials.push(m); return m; };
  const makeMat = (color, roughness = 0.88, metalness = 0.04, flatShading = true) =>
    trackMat(new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading }));
  const makeBasicMat = (color) => trackMat(new THREE.MeshBasicMaterial({ color }));

  const kit = createArenaKit({ group, colliders });
  const box = (w, h, d, x, y, z, mat, opts = {}) => kit.addBox(w, h, d, x, y, z, mat, opts);
  const pushCollider = (label, x, y, z, w, h, d) =>
    colliders.push({ type: 'box', label, position: { x, y, z }, size: { x: w, y: h, z: d } });

  const unitSphere = trackGeo(new THREE.SphereGeometry(1, 7, 6));
  const unitOcta = trackGeo(new THREE.OctahedronGeometry(1, 0));
  const unitCyl = trackGeo(new THREE.CylinderGeometry(1, 1, 1, 10));
  const unitBox = trackGeo(new THREE.BoxGeometry(1, 1, 1));

  function addMesh(geo, mat, x, y, z, opts = {}) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (opts.rotation) m.rotation.set(opts.rotation[0], opts.rotation[1], opts.rotation[2]);
    if (opts.scale) m.scale.set(opts.scale[0], opts.scale[1], opts.scale[2]);
    m.castShadow = opts.castShadow ?? true;
    m.receiveShadow = opts.receiveShadow ?? true;
    (opts.parent || group).add(m);
    return m;
  }
  const addBall = (mat, x, y, z, r, opts = {}) =>
    addMesh(unitSphere, mat, x, y, z, { ...opts, scale: [r, r * (opts.sy ?? 1), r] });

  // ---- Palette ---------------------------------------------------------------
  const PLAT_Y = 0.9;      // platform top height
  const BED_Y = -0.9;      // track bed top height
  const TRACK1_Z = -1.1;   // parked train centreline (shifted south: wide walkway + bank on the Platform 1 side)
  const TRACK2_Z = 8.6;    // moving train centreline
  const matBallast = makeMat(0x4a423c, 1.0, 0.0);
  const matEdgeWhite = makeMat(0xf2ede2, 0.9, 0.0);
  const matBuildingRed = makeMat(0xa84a38, 0.94, 0.0);
  const matFacade = makeMat(0xe8d3ac, 0.92, 0.02);
  const matMaroon = makeMat(0x8e2445, 0.88, 0.03);
  const matSignBlue = makeMat(0x1f4e9c, 0.7, 0.1);
  const matCream = makeMat(0xf3e5c3, 0.85, 0.02);
  const matWindowDark = makeMat(0x27324a, 0.35, 0.25);
  const matTrainWindow = makeMat(0xbfd9e8, 0.3, 0.15, false);
  const matTrainBlue = makeMat(0x2456a6, 0.5, 0.25, false);
  const matTrainMaroon = makeMat(0x8e2a4a, 0.5, 0.25, false);
  const matTrainGreen = makeMat(0x1e6b4a, 0.5, 0.25, false);
  const matTrainTeal = makeMat(0x256d8a, 0.5, 0.25, false);
  const matRoofGrey = makeMat(0x9aa0a6, 0.6, 0.3, false);
  const matBlack = kit.materials.tankBlack;
  const matSteel = kit.materials.metalGrey;
  const matGold = makeMat(0xd9a441, 0.45, 0.4, false);
  const matRed = makeMat(0xd93829, 0.7, 0.05);
  const matOrange = makeMat(0xff8c1a, 0.75, 0.05);
  const matTeal = makeMat(0x14919b, 0.8, 0.05);
  const matWhite = makeMat(0xf7f2e7, 0.9, 0.0);
  const lampRed = makeBasicMat(0xff4040);
  const lampGreen = makeBasicMat(0x4dff7a);
  const lampYellow = makeBasicMat(0xffe066);

  // ---- 1. Platforms, track beds, rails ---------------------------------------
  box(26, 1.8, 6.0, 0, 0, -7.5, kit.materials.concrete, { label: 'platform1', castShadow: false });
  box(26, 1.8, 5.0, 0, 0, 3.6, kit.materials.concrete, { label: 'platform2_island', castShadow: false });
  box(26, 1.8, 6.0, 0, 0, 15.5, kit.materials.concrete, { label: 'platform3', castShadow: false });
  // Platform bodies dropping below (station sits high over the street;
  // tops sit 0.08 below the slabs so no faces are coplanar)
  box(25.8, 15, 5.8, 0, -8.48, -7.5, kit.materials.buildingWarm, { castShadow: false, receiveShadow: false });
  box(25.8, 15, 4.8, 0, -8.48, 3.6, kit.materials.buildingPink, { castShadow: false, receiveShadow: false });
  box(25.8, 15, 5.8, 0, -8.48, 15.5, kit.materials.buildingWarm, { castShadow: false, receiveShadow: false });

  // Track beds (pit floors fighters can land in and escape from)
  box(26, 0.25, 5.8, 0, BED_Y - 0.125, TRACK1_Z, matBallast, { label: 'track1_bed', castShadow: false });
  box(26, 0.25, 6.4, 0, BED_Y - 0.125, 9.3, matBallast, { label: 'track2_bed', castShadow: false });

  // White platform-edge lines
  [[-4.68], [1.28], [5.92], [12.68]].forEach(([z]) => {
    box(26, 0.03, 0.3, 0, PLAT_Y + 0.02, z, matEdgeWhite, { castShadow: false });
  });
  // South lethal edge warning strip
  kit.addHazardStrip({ x: 0, z: 18.32, length: 25, alongX: true, y: PLAT_Y + 0.035 });

  function addTrack(zCenter) {
    // Rails run long past the arena ends (visual only beyond the beds)
    [-0.75, 0.75].forEach((zo) => {
      box(60, 0.09, 0.09, 0, BED_Y + 0.12, zCenter + zo, matSteel, { castShadow: false });
    });
    const sleeperGeo = unitBox;
    for (let x = -12.4; x <= 12.41; x += 1.4) {
      addMesh(sleeperGeo, kit.materials.woodDark, x, BED_Y + 0.04, zCenter,
        { scale: [0.42, 0.06, 2.3], castShadow: false });
    }
    // Ballast extensions beyond the playable ends
    [-1, 1].forEach((s) => {
      const wdt = zCenter === TRACK1_Z ? 5.8 : 6.4;
      // Extension tops sit 0.05 below the bed tops (never coplanar, that flickered)
      box(26, 0.2, wdt, s * 24, BED_Y - 0.15, zCenter, matBallast, { castShadow: false, receiveShadow: false });
    });
  }
  addTrack(TRACK1_Z);
  addTrack(TRACK2_Z);

  // Signal gantries far east/west (visual landmarks, beyond the bounds)
  [-17, 17].forEach((gx) => {
    const faceDir = gx < 0 ? 1 : -1;
    [-4.9, 13.1].forEach((pz) => {
      addMesh(unitCyl, matSteel, gx, 1.8, pz, { scale: [0.09, 5.4, 0.09], castShadow: false });
    });
    box(0.25, 0.35, 19, gx, 4.55, 4.1, matSteel, { castShadow: false });
    [TRACK1_Z, TRACK2_Z].forEach((hz2) => {
      box(0.35, 0.95, 0.3, gx, 3.95, hz2, matBlack, { castShadow: false });
      addBall(lampRed, gx + faceDir * 0.2, 4.18, hz2, 0.1, { castShadow: false, receiveShadow: false });
      addBall(lampGreen, gx + faceDir * 0.2, 3.78, hz2, 0.1, { castShadow: false, receiveShadow: false });
    });
  });

  // ---- 2. Station building (north) -------------------------------------------
  box(26, 5.4, 0.5, 0, PLAT_Y + 2.7, -10.75, matFacade, { label: 'station_facade_wall' });
  box(25.8, 7, 3.0, 0, 2.6, -12.3, matBuildingRed, { castShadow: false, receiveShadow: false });
  box(26.4, 0.5, 3.6, 0, 6.32, -12.05, matMaroon, { castShadow: false });
  box(7.0, 1.0, 0.6, 0, 6.55, -10.6, matMaroon, { castShadow: false }); // pediment
  // Name board with abstract lettering bars
  box(15, 1.05, 0.14, 0, 5.35, -10.44, matSignBlue, { castShadow: false });
  box(15, 0.1, 0.16, 0, 5.82, -10.44, matGold, { castShadow: false });
  box(15, 0.1, 0.16, 0, 4.88, -10.44, matGold, { castShadow: false });
  for (let i = 0; i < 19; i++) {
    box(0.3, 0.52, 0.04, -6.12 + i * 0.68, 5.35, -10.35, matCream, { castShadow: false });
  }
  // Arched doorways + upper windows on the facade
  [-8.5, 0, 8.5].forEach((x) => {
    box(1.3, 2.2, 0.1, x, PLAT_Y + 1.1, -10.47, matWindowDark, { castShadow: false });
    addMesh(unitCyl, matWindowDark, x, PLAT_Y + 2.2, -10.47, { rotation: [Math.PI / 2, 0, 0], scale: [0.65, 0.1, 0.65], castShadow: false });
  });
  [-11, -6.6, -2.2, 2.2, 6.6, 11].forEach((x) => {
    box(1.1, 1.3, 0.08, x, 4.15, -10.45, matWindowDark, { castShadow: false });
  });

  // Ticket counters against the facade (west end of Platform 1)
  [-6.6, -4.8].forEach((x, i) => {
    box(1.7, 1.05, 0.8, x, PLAT_Y + 0.525, -9.95, matCream, { label: `ticket_counter_${i}` });
    box(1.85, 0.08, 0.95, x, PLAT_Y + 1.09, -9.95, matMaroon, { castShadow: false });
    box(1.3, 0.85, 0.06, x, PLAT_Y + 1.75, -10.46, matWindowDark, { castShadow: false });
    for (let b = 0; b < 4; b++) {
      box(0.05, 0.85, 0.04, x - 0.45 + b * 0.3, PLAT_Y + 1.75, -10.4, matSteel, { castShadow: false });
    }
    box(1.2, 0.3, 0.08, x, PLAT_Y + 2.35, -10.44, matSignBlue, { castShadow: false });
  });

  // ---- 3. Trains ---------------------------------------------------------------
  // Train profile lowered (blind-spot pass): body top 3.0 -> 2.05 (roof slab
  // top 2.19) so fighters on the Track 1 escape banks beside the parked
  // train stay visible over its roof from the default south camera.
  function buildTrainSegment(parent, cx, len, bodyMat, zc, windowsPerSide) {
    box(len, 1.8, 2.8, cx, 1.15, zc, bodyMat, { parent });
    box(len - 0.15, 0.14, 2.95, cx, 2.12, zc, matRoofGrey, { parent, castShadow: false });
    box(len, 0.35, 2.84, cx, 1.7, zc, matCream, { parent, castShadow: false });
    box(len - 0.3, 0.5, 2.3, cx, 0.0, zc, matBlack, { parent, castShadow: false });
    [-1, 1].forEach((s) => {
      box(1.5, 0.45, 2.1, cx + s * (len / 2 - 0.95), BED_Y + 0.28, zc, matBlack, { parent, castShadow: false });
    });
    [-1, 1].forEach((side) => {
      for (let i = 0; i < windowsPerSide; i++) {
        const wx = cx - len / 2 + (i + 0.5) * (len / windowsPerSide);
        box(0.62, 0.62, 0.08, wx, 1.55, zc + side * 1.42, matTrainWindow, { parent, castShadow: false });
      }
    });
    // Door on the south face near the east end
    box(0.75, 1.45, 0.08, cx + len / 2 - 0.55, 1.15, zc + 1.42, matBlack, { parent, castShadow: false });
  }

  // Parked train on Track 1 (static, climbable roof)
  buildTrainSegment(group, -10.4, 4.4, matTrainBlue, TRACK1_Z, 4);  // loco -12.6..-8.2
  buildTrainSegment(group, -6.5, 3.2, matTrainMaroon, TRACK1_Z, 3); // coach -8.1..-4.9
  buildTrainSegment(group, -3.2, 3.2, matTrainMaroon, TRACK1_Z, 2); // coach -4.8..-1.6
  [['train1_loco', -10.4, 4.4], ['train1_coach1', -6.5, 3.2], ['train1_coach2', -3.2, 3.2]].forEach(([label, cx, len]) => {
    pushCollider(label, cx, 1.15, TRACK1_Z, len, 1.8, 2.8);
  });
  // Loco front (east face) + pantograph
  box(0.06, 0.65, 0.75, -8.18, 1.7, TRACK1_Z - 0.55, matTrainWindow, { castShadow: false });
  box(0.06, 0.65, 0.75, -8.18, 1.7, TRACK1_Z + 0.55, matTrainWindow, { castShadow: false });
  addBall(lampYellow, -8.1, 1.15, TRACK1_Z, 0.15, { castShadow: false, receiveShadow: false });
  [-0.55, 0.55].forEach((rz) => {
    box(0.08, 0.6, 0.08, -11.8, 2.55, TRACK1_Z, matBlack, { rotation: [0, 0, rz], castShadow: false });
  });
  box(1.0, 0.08, 0.35, -11.8, 2.9, TRACK1_Z, matBlack, { castShadow: false });
  // Roof AC boxes on the parked coaches (collidable roof obstacles)
  [[-6.5, 'train1_ac_1'], [-3.2, 'train1_ac_2']].forEach(([x, label]) => {
    box(1.2, 0.38, 1.6, x, 2.38, TRACK1_Z, matRoofGrey, { label });
  });

  // Moving train on Track 2 (custom dynamic body, timetable in update())
  const trainGroup = new THREE.Group();
  trainGroup.name = 'MovingTrain2';
  trainGroup.position.set(-44, 0, TRACK2_Z);
  group.add(trainGroup);
  buildTrainSegment(trainGroup, 8.25, 5.5, matTrainGreen, 0, 3);  // loco (front, east)
  buildTrainSegment(trainGroup, 2.4, 5.2, matTrainTeal, 0, 3);
  buildTrainSegment(trainGroup, -3.4, 5.2, matTrainTeal, 0, 3);
  buildTrainSegment(trainGroup, -8.8, 4.4, matTrainTeal, 0, 2);
  box(0.06, 0.65, 0.75, 11.04, 1.7, -0.55, matTrainWindow, { parent: trainGroup, castShadow: false });
  box(0.06, 0.65, 0.75, 11.04, 1.7, 0.55, matTrainWindow, { parent: trainGroup, castShadow: false });
  addBall(lampYellow, 11.12, 1.15, 0, 0.16, { parent: trainGroup, castShadow: false, receiveShadow: false });
  addBall(lampRed, -11.06, 1.3, 0, 0.12, { parent: trainGroup, castShadow: false, receiveShadow: false });
  let trainBody = null;
  let trainOffset = 0;
  let lastElapsed = 0;
  const TRAIN_PERIOD = 26;
  const TRAIN_TRAVEL = 9.8;
  const TRAIN_SPEED = 88 / TRAIN_TRAVEL;
  const TRAIN_X0 = -44;

  // ---- 4. Track 1 pit: escape stairs + breakable plank shortcut --------------
  // Stepped ballast banks along the Track 1 faces: anyone knocked into the
  // pit can walk straight back up to a platform from anywhere along the face
  // (the previous end-only stairs left bots trapped in the pit for minutes).
  function addBank(cxSeg, len, faceZ, dir, tag) {
    for (let k = 0; k < 5; k++) {
      const topY = PLAT_Y - k * 0.36; // top step flush with the platform top
      const h = topY - BED_Y;
      const zc = faceZ + dir * (k + 0.5) * 0.5;
      box(len, h, 0.5, cxSeg, BED_Y + h / 2, zc, matBallast, { label: `track1_bank_${tag}_${k}` });
    }
  }
  addBank(0, 25.8, -4.5, 1, 'p1');     // Platform 1 face, full length (beside parked train)
  addBank(5.75, 14.3, 1.1, -1, 'isl'); // Island face, east of the parked train
  kit.addBreakablePlank({ cx: 10.3, cz: -1.7, cy: PLAT_Y + 0.05, w: 1.2, d: 5.8 });

  // ---- 5. Track 2 pit refuge stairs (south strip, clear of the moving train) -
  [[-11.6, 'track2_stairs_west'], [-6, 'track2_stairs_westmid'], [0, 'track2_stairs_mid'],
   [6, 'track2_stairs_eastmid'], [11.6, 'track2_stairs_east']].forEach(([x, label]) => {
    kit.addStairs({
      cx: x, cz: 10.8, width: 2.6, steps: 5, rise: 0.36, tread: 0.34,
      yaw: 0, baseY: BED_Y, labelPrefix: label,
    });
  });
  // North-strip end stairs up to the island (bottom steps pass under the
  // moving train: tops -0.54/-0.18 are below its -0.1 physics bottom, and the
  // higher steps sit north of its z[7.55,9.65] swept path)
  [-12.3, 12.3].forEach((x, side) => {
    kit.addStairs({
      cx: x, cz: 7.45, width: 1.4, steps: 5, rise: 0.36, tread: 0.29,
      yaw: Math.PI, baseY: BED_Y, labelPrefix: side === 0 ? 'track2_north_stairs_west' : 'track2_north_stairs_east',
    });
  });

  // ---- 6. Platform furniture ---------------------------------------------------
  function addBench(x, z, baseY, facingNorth, label) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = facingNorth ? Math.PI : 0;
    group.add(g);
    box(1.8, 0.12, 0.5, 0, baseY + 0.52, 0, kit.materials.wood, { parent: g });
    box(1.8, 0.55, 0.1, 0, baseY + 0.87, -0.26, kit.materials.woodDark, { parent: g });
    box(1.5, 0.45, 0.35, 0, baseY + 0.24, 0, matBlack, { parent: g });
    pushCollider(label, x, baseY + 0.29, z, 1.8, 0.58, 0.55);
  }
  // (No shelter roofs by design — open-maps pass: shelter canopies hid
  // fighters standing under them from the default camera. Benches remain.)

  // Platform 1 shelter (east) + bench + swinging station name sign
  addBench(10.6, -9.9, PLAT_Y, false, 'bench_p1_shelter');
  addBench(-2.9, -10.15, PLAT_Y, false, 'bench_p1_west');
  kit.addHangingSign({
    cx: -6.5, cz: -5.3, baseY: PLAT_Y, anchorY: PLAT_Y + 3.1, width: 3.0,
    height: 0.75, chainLen: 0.5, label: 'station_sign',
  });
  box(0.35, 0.75, 6.0, 12.82, PLAT_Y + 0.375, -7.5, kit.materials.concrete, { label: 'p1_end_wall_east' });
  // West end wall south of the tower stairs (stair landing stays open)
  box(0.35, 0.75, 3.8, -12.82, PLAT_Y + 0.375, -6.4, kit.materials.concrete, { label: 'p1_end_wall_west' });

  // Island Platform 2: benches, drinking fountain, end walls (open — the
  // shelter roof + its hanging sign board were removed in the open pass)
  addBench(-6.0, 3.6, PLAT_Y, false, 'bench_island_west');
  addBench(9.0, 3.6, PLAT_Y, true, 'bench_island_shelter');
  addMesh(unitCyl, matSteel, -8.8, PLAT_Y + 0.45, 3.6, { scale: [0.26, 0.9, 0.26] });
  addMesh(unitCyl, matSteel, -8.8, PLAT_Y + 0.95, 3.6, { scale: [0.4, 0.12, 0.4], castShadow: false });
  pushCollider('fountain', -8.8, PLAT_Y + 0.5, 3.6, 0.7, 1.0, 0.7);
  [-12.82, 12.82].forEach((x, i) => {
    box(0.35, 0.75, 5.0, x, PLAT_Y + 0.375, 3.6, kit.materials.concrete, { label: `island_end_wall_${i}` });
  });

  // Platform 3: chai stall, food cart, benches, west end wall
  box(2.4, 1.05, 0.9, -10.5, PLAT_Y + 0.525, 17.2, matTeal, { label: 'chai_counter' });
  // (Chai stall is open-counter now: canopy slab + posts removed in the
  // open-maps pass so the counter area stays visible from above.)
  addMesh(unitCyl, matSteel, -10.9, PLAT_Y + 1.25, 17.2, { scale: [0.27, 0.35, 0.27], castShadow: false });
  addMesh(unitCyl, matWhite, -9.9, PLAT_Y + 1.16, 17.05, { scale: [0.15, 0.3, 0.15], castShadow: false });
  box(0.7, 0.05, 0.5, -10.4, PLAT_Y + 1.1, 17.45, matGold, { castShadow: false });
  [-10.5, -9.8].forEach((x, i) => {
    box(0.45, 0.5, 0.45, x, PLAT_Y + 0.25, 16.2, kit.materials.wood, { label: `chai_stool_${i}` });
  });
  // Static food cart (east Platform 3)
  box(1.5, 0.9, 0.85, 11.0, PLAT_Y + 0.45, 13.6, matMaroon, { label: 'food_cart' });
  [10.5, 11.5].forEach((x) => {
    addMesh(unitCyl, matBlack, x, PLAT_Y + 0.15, 13.15, { rotation: [Math.PI / 2, 0, 0], scale: [0.28, 0.1, 0.28], castShadow: false });
  });
  addMesh(unitCyl, matSteel, 11.0, PLAT_Y + 1.5, 13.6, { scale: [0.04, 1.3, 0.04], castShadow: false });
  addMesh(trackGeo(new THREE.CylinderGeometry(0.12, 0.85, 0.35, 8)), matOrange, 11.0, PLAT_Y + 2.3, 13.6, { castShadow: false });
  [[10.65, matRed], [11.0, matGold], [11.35, matTeal]].forEach(([x, m]) => {
    box(0.3, 0.22, 0.3, x, PLAT_Y + 1.0, 13.6, m, { castShadow: false });
  });
  addBench(-5.0, 18.1, PLAT_Y, true, 'bench_p3_west');
  addBench(3.5, 13.4, PLAT_Y, false, 'bench_p3_east');
  box(0.35, 0.75, 6.0, -12.82, PLAT_Y + 0.375, 15.5, kit.materials.concrete, { label: 'p3_end_wall_west' });
  // East end wall north of the south tower stairs (stair landing stays open)
  box(0.35, 0.75, 2.2, 12.82, PLAT_Y + 0.375, 13.6, kit.materials.concrete, { label: 'p3_end_wall_east' });

  // Breakable railings on track-facing platform edges (gaps left at plank/bridge)
  kit.addBreakableRailing({ cx: 7.5, cz: -4.35, baseY: PLAT_Y, length: 1.35, yaw: 0 });
  kit.addBreakableRailing({ cx: -7.0, cz: 1.28, baseY: PLAT_Y, length: 1.35, yaw: 0 });
  kit.addBreakableRailing({ cx: 7.5, cz: 5.92, baseY: PLAT_Y, length: 1.35, yaw: 0 });
  kit.addBreakableRailing({ cx: -7.0, cz: 12.68, baseY: PLAT_Y, length: 1.35, yaw: 0 });
  kit.addBreakableRailing({ cx: 8.5, cz: 12.68, baseY: PLAT_Y, length: 1.35, yaw: 0 });

  // ---- 7. Footbridge --------------------------------------------------------------
  const DECK_Y = 3.6;
  // Grated deck (blind-spot pass): collider stays a solid slab, but the
  // visual deck is transverse slats with 0.22 m gaps so fighters under the
  // bridge stay visible from the default camera (the solid slab hid the
  // whole x±1.2 strip below it). Thin 0.08 slats let ~30° sightlines
  // through the gaps; every 4th slat is maroon for rhythm.
  pushCollider('footbridge_deck', 0, DECK_Y - 0.125, 4.0, 2.4, 0.25, 29);
  for (let si = 0, sz = -10.24; sz <= 18.3; sz += 0.46, si++) {
    box(2.4, 0.05, 0.12, 0, DECK_Y - 0.025, sz, si % 4 === 0 ? matMaroon : kit.materials.concrete, { castShadow: false });
  }
  [-1.08, 1.08].forEach((sx) => {
    box(0.16, 0.2, 29, sx, DECK_Y - 0.18, 4.0, matSteel, { castShadow: false });
  });
  // Parapets (gaps where the tower connectors land: west z[-10.3,-8.3], east z[14.7,16.5])
  box(0.18, 0.55, 26.8, -1.2, DECK_Y + 0.275, 5.1, kit.materials.concrete, { label: 'bridge_parapet_west' });
  box(0.18, 0.55, 0.3, -1.2, DECK_Y + 0.275, -10.35, kit.materials.concrete, { label: 'bridge_parapet_west_nub' });
  box(0.18, 0.55, 25.2, 1.2, DECK_Y + 0.275, 2.1, kit.materials.concrete, { label: 'bridge_parapet_east' });
  box(0.18, 0.55, 2.0, 1.2, DECK_Y + 0.275, 17.5, kit.materials.concrete, { label: 'bridge_parapet_east_south' });
  box(2.4, 0.55, 0.18, 0, DECK_Y + 0.275, -10.41, kit.materials.concrete, { label: 'bridge_end_north' });
  box(2.4, 0.55, 0.18, 0, DECK_Y + 0.275, 18.41, kit.materials.concrete, { label: 'bridge_end_south' });
  // Piers on each platform (clear of the connector landings)
  // Twin-post piers (blind-spot pass): posts at the deck edges + a slim
  // crossbeam under the deck, instead of full-width slab piers whose faces
  // blocked diagonal sightlines to fighters beside/under the bridge.
  [['p1', -6.2, 0.5], ['island', 3.6, 0.6], ['p3', 17.6, 0.6]].forEach(([tag, pz, pd]) => {
    [-0.95, 0.95].forEach((px, pi) => {
      box(0.4, DECK_Y - PLAT_Y, pd, px, PLAT_Y + (DECK_Y - PLAT_Y) / 2, pz, kit.materials.concrete, { label: `bridge_pier_${tag}_${pi}` });
    });
    box(2.4, 0.22, pd, 0, DECK_Y - 0.36, pz, kit.materials.concrete, { label: `bridge_pier_beam_${tag}` });
  });

  // Access towers: north stairs ascend east on Platform 1 west end
  kit.addStairs({
    cx: -11.4, cz: -9.3, width: 2.0, steps: 9, rise: 0.3, tread: 0.42,
    yaw: Math.PI / 2, baseY: PLAT_Y, labelPrefix: 'bridge_stairs_north',
  });
  pushCollider('bridge_connector_north', -4.36, DECK_Y - 0.125, -9.3, 6.5, 0.25, 2.0);
  for (let sx2 = -7.34; sx2 <= -1.35; sx2 += 0.46) {
    box(0.12, 0.05, 2.0, sx2, DECK_Y - 0.025, -9.3, kit.materials.concrete, { castShadow: false });
  }
  box(0.25, DECK_Y - PLAT_Y, 0.25, -7.2, PLAT_Y + (DECK_Y - PLAT_Y) / 2, -9.3, kit.materials.concrete, { label: 'connector_post_north' });
  // South stairs ascend west on Platform 3 east end
  kit.addStairs({
    cx: 11.4, cz: 15.6, width: 1.8, steps: 9, rise: 0.3, tread: 0.42,
    yaw: -Math.PI / 2, baseY: PLAT_Y, labelPrefix: 'bridge_stairs_south',
  });
  pushCollider('bridge_connector_south', 4.4, DECK_Y - 0.125, 15.6, 6.6, 0.25, 1.8);
  for (let sx3 = 1.36; sx3 <= 7.44; sx3 += 0.46) {
    box(0.12, 0.05, 1.8, sx3, DECK_Y - 0.025, 15.6, kit.materials.concrete, { castShadow: false });
  }
  box(0.25, DECK_Y - PLAT_Y, 0.25, 7.2, PLAT_Y + (DECK_Y - PLAT_Y) / 2, 15.6, kit.materials.concrete, { label: 'connector_post_south' });

  // Station clock over the island (faces north/south), lamp posts on the deck
  addMesh(unitCyl, matBlack, 1.05, DECK_Y + 0.9, 3.6, { scale: [0.05, 1.8, 0.05], castShadow: false });
  box(0.78, 0.78, 0.24, 1.05, DECK_Y + 1.55, 3.6, matBlack, { castShadow: false });
  [-1, 1].forEach((s) => {
    addMesh(unitCyl, matWhite, 1.05, DECK_Y + 1.55, 3.6 + s * 0.13, { rotation: [Math.PI / 2, 0, 0], scale: [0.31, 0.04, 0.31], castShadow: false, receiveShadow: false });
  });
  // Hands on the south face (~10:08)
  [[0.17, -0.9], [0.24, 0.85]].forEach(([len, ang]) => {
    const hand = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.045, len, 0.02)), matBlack);
    hand.position.set(1.05 + Math.sin(ang) * len * 0.38, DECK_Y + 1.55 + Math.cos(ang) * len * 0.38, 3.75);
    hand.rotation.z = -ang;
    group.add(hand);
  });
  [[-1.05, -8], [1.05, 1], [-1.05, 8], [1.05, 17.6]].forEach(([x, z]) => {
    addMesh(unitCyl, matBlack, x, DECK_Y + 0.8, z, { scale: [0.035, 1.6, 0.035], castShadow: false });
    addBall(lampYellow, x, DECK_Y + 1.68, z, 0.1, { castShadow: false, receiveShadow: false });
  });

  // ---- 8. Interactive props ---------------------------------------------------------
  // Wooden luggage crates
  kit.addCrate({ x: -12.2, y: PLAT_Y + 0.36, z: -5.2, size: 0.72, rotY: 0.2 });
  kit.addCrate({ x: 12.2, y: PLAT_Y + 0.36, z: 3.6, size: 0.72, rotY: -0.15 });
  kit.addCrate({ x: -12.2, y: PLAT_Y + 0.36, z: 13.4, size: 0.72, rotY: 0.3 });

  // Suitcases: crate bodies with a coloured shell + straps riding along
  const suitcaseMats = [matRed, matTeal, matTrainBlue, matMaroon, matOrange];
  function addSuitcase(x, z, baseY, rotY, mat) {
    const prop = kit.addCrate({ x, y: baseY + 0.275, z, size: 0.55, rotY });
    const shell = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.59, 0.59, 0.59)), mat);
    shell.castShadow = true;
    prop.group.add(shell);
    [-0.16, 0.16].forEach((zo) => {
      const strap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.6, 0.6, 0.1)), matBlack);
      strap.position.set(0, 0, zo);
      prop.group.add(strap);
    });
    const handle = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.3, 0.08, 0.1)), matBlack);
    handle.position.set(0, 0.33, 0);
    prop.group.add(handle);
    return prop;
  }
  addSuitcase(11.8, -9.7, PLAT_Y, 0.3, suitcaseMats[0]);
  addSuitcase(2.0, -5.4, PLAT_Y, -0.2, suitcaseMats[1]);
  addSuitcase(-4.4, 5.5, PLAT_Y, 0.5, suitcaseMats[2]);
  addSuitcase(-6.4, 16.8, PLAT_Y, 0.15, suitcaseMats[3]);
  addSuitcase(7.8, 17.8, PLAT_Y, -0.35, suitcaseMats[4]);

  // Vending cart (dynamic crate dressed with umbrella + goods) on the island west
  const cart = kit.addCrate({ x: -11.6, y: PLAT_Y + 0.425, z: 4.6, size: 0.85, rotY: 0.1 });
  const cartTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.95, 0.08, 0.95)), matSteel);
  cartTop.position.set(0, 0.47, 0);
  cart.group.add(cartTop);
  const cartPole = new THREE.Mesh(unitCyl, matSteel);
  cartPole.scale.set(0.035, 1.1, 0.035);
  cartPole.position.set(0, 0.95, 0);
  cart.group.add(cartPole);
  const cartUm = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.12, 0.8, 0.32, 8)), matRed);
  cartUm.position.set(0, 1.58, 0);
  cartUm.castShadow = true;
  cart.group.add(cartUm);
  [[-0.22, matOrange], [0.05, matGold], [0.26, matTeal]].forEach(([xo, m]) => {
    const g = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.2, 0.18, 0.2)), m);
    g.position.set(xo, 0.6, xo * 0.5);
    cart.group.add(g);
  });

  // Rollable water barrels
  kit.addBarrel({ x: -12.0, y: PLAT_Y + 0.45, z: 2.0, color: 'red' });
  kit.addBarrel({ x: 12.0, y: PLAT_Y + 0.45, z: 17.6 });

  // Fragile matka water pots
  [[-4.4, -5.6], [4.6, 1.7], [-7.5, 13.6], [6.0, 18.0]].forEach(([x, z]) => {
    kit.addFragilePot({ x, y: PLAT_Y + 0.23, z, radius: 0.27, height: 0.46 });
  });

  // ---- 9. Backdrop skyline + street ---------------------------------------------------
  const skyDefs = [
    { x: -26, y: 0, z: -33, w: 14, h: 19, d: 9, c: 0xc9a17a },
    { x: 0, y: 1.5, z: -35, w: 16, h: 22, d: 9, c: 0xb98a68 },
    { x: 26, y: 0.5, z: -33, w: 13, h: 20, d: 9, c: 0x9db8a4 },
    { x: -36, y: -1, z: 4, w: 10, h: 15, d: 16, c: 0xa48fb0 },
    { x: 36, y: -1, z: 6, w: 10, h: 16, d: 16, c: 0x7d9bb3 },
    { x: -26, y: -4, z: 34, w: 14, h: 10, d: 9, c: 0x8e7a9e },
    { x: 1, y: -4.5, z: 37, w: 16, h: 9, d: 9, c: 0x77618c },
    { x: 27, y: -4, z: 34, w: 13, h: 10, d: 9, c: 0x9a7a72 },
  ];
  skyDefs.forEach((b) => {
    const m = new THREE.Mesh(unitBox, makeMat(b.c, 0.95, 0.0));
    m.position.set(b.x, b.y, b.z);
    m.scale.set(b.w, b.h, b.d);
    group.add(m);
  });
  const street = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(180, 180)), makeMat(0x4a4450, 1.0, 0.0));
  street.rotation.x = -Math.PI / 2;
  street.position.y = -17;
  group.add(street);

  // ---- 10. Moving train driver -----------------------------------------------------------
  function attachDynamicProps(pw) {
    kit.attachPhysics(pw);
    // Physics body extends down into the underframe/bogie zone (visual body
    // bottom is y=0.35) so standing fighters in the pit get struck squarely
    // instead of folding under the train.
    trainBody = pw.createDynamicBox({
      position: { x: TRAIN_X0, y: 0.95, z: TRACK2_Z },
      halfExtents: { x: 11, y: 1.05, z: 1.05 },
      density: 0.6, friction: 0.4, restitution: 0.05,
      linearDamping: 0, angularDamping: 10,
    });
    trainGroup.visible = false;
    trainGroup.position.set(TRAIN_X0, 0, TRACK2_Z);
    trainOffset = lastElapsed;
  }

  function updateTrain(elapsed) {
    if (!trainBody) return;
    const t = (((elapsed - trainOffset) % TRAIN_PERIOD) + TRAIN_PERIOD) % TRAIN_PERIOD;
    if (t < TRAIN_TRAVEL) {
      const x = TRAIN_X0 + TRAIN_SPEED * t;
      trainGroup.visible = true;
      trainBody.setTranslation({ x, y: 0.95, z: TRACK2_Z }, true);
      trainBody.setLinvel({ x: TRAIN_SPEED, y: 0, z: 0 }, true);
      trainBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
      const bt = trainBody.translation();
      trainGroup.position.set(bt.x, 0, bt.z);
    } else if (trainGroup.visible) {
      trainGroup.visible = false;
      trainBody.setTranslation({ x: TRAIN_X0, y: 0.95, z: TRACK2_Z }, true);
      trainBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      trainGroup.position.set(TRAIN_X0, 0, TRACK2_Z);
    }
  }

  function update(elapsed) {
    lastElapsed = elapsed;
    kit.update(elapsed);
    updateTrain(elapsed);
  }

  function resetInteractives() {
    kit.resetInteractives();
    trainOffset = lastElapsed - (TRAIN_PERIOD - 6); // next pass begins ~6 s after reset
    if (trainBody) {
      trainBody.setTranslation({ x: TRAIN_X0, y: 0.95, z: TRACK2_Z }, true);
      trainBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      trainBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
    trainGroup.visible = false;
    trainGroup.position.set(TRAIN_X0, 0, TRACK2_Z);
  }

  function dispose() {
    kit.dispose();
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
  }

  return {
    group,
    colliders,
    update,
    dispose,
    attachDynamicProps,
    updateBreakables: (dynamics, now = 0) => kit.checkBreakables(dynamics, now),
    resetInteractives,
    breakables: kit.breakables,
    props: kit.props,
    shards: kit.shards,
    trainGroup,
    getTrainBody: () => trainBody,
    id: 'railway',
    // Spread the full length of Platform 1 (26 m): west end, west quarter,
    // centre, east quarter, east end — clear of the ticket counters, benches,
    // footbridge stairs/connector and end walls. Assignment shuffles every
    // round; facing = toward the island centre (0,3.6).
    spawnPoints: [
      { x: -11.2, y: PLAT_Y + 0.05, z: -6.3, facing: 0.85 }, // west end
      { x: -5.5, y: PLAT_Y + 0.05, z: -8.6, facing: 0.42 }, // west quarter
      { x: 0.0, y: PLAT_Y + 0.05, z: -8.8, facing: 0 }, // centre
      { x: 6.8, y: PLAT_Y + 0.05, z: -8.8, facing: -0.5 }, // east quarter
      { x: 11.3, y: PLAT_Y + 0.05, z: -6.2, facing: -0.86 }, // east end
    ],
    bounds: { minX: -13.3, maxX: 13.3, minZ: -10.8, maxZ: 18.8, floorY: -0.9 },
    ambience: {
      background: 0x9fc3d9,
      fog: 0xaebfd0,
      fogNear: 38,
      fogFar: 115,
      hemiIntensity: 1.0,
      sunIntensity: 1.55,
      sunColor: 0xfff1d6,
    },
  };
}
