import * as THREE from 'https://esm.sh/three@0.170.0';
import { createArenaKit } from './mapKit.js';

/**
 * Indian Wedding Venue — arena #2.
 *
 * Same module contract as rooftopArena.js (see mapKit.js): returns
 * { group, colliders, update, dispose, attachDynamicProps, updateBreakables,
 *   resetInteractives, breakables, props, shards } plus arena extras consumed
 * by sceneManager/combatSystem: { id, spawnPoints, bounds, ambience }.
 *
 * Layout (north = -z, mandap at the back like a real wedding stage):
 *  - Lawn x[-7,7] z[-6,6] (y=0) with dance floor, dining clusters, entrance
 *    aisle + swinging sign, jhula swing platform. Open lethal edges on all
 *    sides (partial hedges only).
 *  - Raised north terrace (y=1.2, z[-9.5,-6]) holding the mandap: dais,
 *    four pillars (open frame, no canopy roof), drapes, couple sofa. Center stairs up;
 *    breakable railings guard the south edge (thrown fighters drop to lawn).
 *  - West buffet terrace and east DJ terrace (y=0.9) with their own stairs,
 *    counters/speaker stacks; corner decks link them to the north terrace.
 * Interactive: pushable flower crates, rollable barrels, fragile flower
 * vases (shatter), breakable railings, jhula pendulum.
 * All dynamic/breakable behaviour comes from mapKit — fighters spawn at the
 * four venue corners (north-terrace NW/NE + south-lawn SW/SE) and the
 * dance-floor centre, shuffled per round, converging outward; ring-outs off
 * every edge.
 */
export function createWeddingArena() {
  const group = new THREE.Group();
  group.name = 'IndianWeddingVenueArena';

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

  // Shared unit geometries (scaled per mesh) to keep mesh/geo counts low.
  const unitSphere = trackGeo(new THREE.SphereGeometry(1, 7, 6));
  const unitOcta = trackGeo(new THREE.OctahedronGeometry(1, 0));
  const unitCyl = trackGeo(new THREE.CylinderGeometry(1, 1, 1, 10));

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

  // ---- Palette -------------------------------------------------------------
  const matMarble = makeMat(0xf1e3c8, 0.9, 0.02);
  const matMarblePink = makeMat(0xefc4b8, 0.9, 0.02);
  const matLawnA = makeMat(0x3f8f52, 0.95, 0.0);
  const matLawnB = makeMat(0x348047, 0.95, 0.0);
  const matMagenta = makeMat(0xc22a63, 0.85, 0.03);
  const matRani = makeMat(0xd6336c, 0.85, 0.03);
  const matMaroon = makeMat(0x8e2445, 0.88, 0.03);
  const matRedCarpet = makeMat(0xa81e3c, 0.95, 0.0);
  const matGold = makeMat(0xd9a441, 0.45, 0.4, false);
  const matGoldDark = makeMat(0xa8742a, 0.55, 0.3, false);
  const matMarigold = makeMat(0xff8c1a, 0.9, 0.0);
  const matYellowFlower = makeMat(0xffc61a, 0.9, 0.0);
  const matIvoryDrape = makeMat(0xf7ead7, 0.95, 0.0);
  const matPurple = makeMat(0x6c3fa0, 0.85, 0.03);
  const matTeal = makeMat(0x14919b, 0.8, 0.05);
  const matHedge = makeMat(0x2f7d3a, 0.95, 0.0);
  const matHedgeTop = makeMat(0x46a653, 0.95, 0.0);
  const matBlack = makeMat(0x23272e, 0.55, 0.2, false);
  const matSteel = makeMat(0xb9c4cc, 0.4, 0.45, false);
  const matWindowDark = makeMat(0x2b3550, 0.35, 0.25);
  const matRope = makeMat(0x6e543f, 0.9, 0.0);
  const foodMats = [0xff8c1a, 0xd93829, 0x57a639, 0xffc61a, 0x8e5aa8].map((c) => makeMat(c, 0.9, 0.0));
  const bulbMats = [0xffd166, 0xff6b9d, 0x4ecdc4, 0xff9f1c].map(makeBasicMat);

  // ---- 1. Main lawn ---------------------------------------------------------
  box(14, 1.2, 12, 0, -0.6, 0, matMarblePink, { label: 'wedding_lawn', castShadow: false });
  // Venue body dropping below the lawn (palace terrace feel) + cornice + windows
  box(13.8, 16, 11.8, 0, -9.2, 0, matMarblePink, { castShadow: false, receiveShadow: false });
  box(14.6, 0.32, 12.6, 0, -1.35, 0, matMagenta, { castShadow: false, receiveShadow: false });
  const winGeo = trackGeo(new THREE.BoxGeometry(1.3, 1.7, 0.14));
  [-3.4, -7.4].forEach((wy) => {
    for (let i = -2; i <= 2; i++) {
      addMesh(winGeo, matWindowDark, i * 2.6, wy, 5.95, { castShadow: false, receiveShadow: false });
    }
  });

  // Mowing-stripe lawn tiles (visual only, flush)
  const tileGeo = trackGeo(new THREE.BoxGeometry(1.66, 0.02, 1.66));
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 8; c++) {
      const tile = new THREE.Mesh(tileGeo, (r + c) % 2 === 0 ? matLawnA : matLawnB);
      tile.position.set(-6.125 + c * 1.75, 0.011, -5.125 + r * 1.75);
      tile.receiveShadow = true;
      group.add(tile);
    }
  }

  // ---- 2. Perimeter: partial hedges + open lethal gaps ----------------------
  function addHedge(x, z, len, alongX, label) {
    box(alongX ? len : 0.5, 0.72, alongX ? 0.5 : len, x, 0.36, z, matHedge, { label, name: label });
    box(alongX ? len + 0.08 : 0.6, 0.14, alongX ? 0.6 : len + 0.08, x, 0.79, z, matHedgeTop, { castShadow: false });
  }
  addHedge(-6.75, 2.9, 3.0, false, 'hedge_west');
  addHedge(6.75, 2.9, 3.0, false, 'hedge_east');
  addHedge(-5.8, 5.75, 2.4, true, 'hedge_south_west');
  addHedge(5.8, 5.75, 2.4, true, 'hedge_south_east');

  // Marigold hazard strips on the open (lethal) edges
  const hz = (x, z, len, alongX, y = 0.04) => kit.addHazardStrip({ x, z, length: len, alongX, y });
  hz(-2.9, 5.82, 3.2, true); // south aisle throw-off
  hz(2.9, 5.82, 3.2, true);
  hz(-6.82, 1.1, 0.9, false); // west gap south of buffet terrace
  hz(6.82, 1.1, 0.9, false);
  hz(-6.82, 5.1, 1.3, false); // west edge south of hedge
  hz(6.82, 5.1, 1.3, false);
  hz(-6.82, -5.6, 0.8, false); // NW lawn corner by north terrace
  hz(6.82, -5.6, 0.8, false);

  // ---- 3. North terrace + mandap -------------------------------------------
  const TERRACE_Y = 1.2;
  box(14, 1.2, 3.5, 0, TERRACE_Y / 2, -7.75, matMarble, { label: 'north_terrace', castShadow: false });
  box(14, 0.45, 0.1, 0, 0.85, -5.97, matMagenta, { castShadow: false }); // magenta face trim
  hz(0, -9.32, 13, true, TERRACE_Y + 0.04); // north edge behind mandap: lethal
  hz(-6.82, -7.75, 3.2, false, TERRACE_Y + 0.04);
  hz(6.82, -7.75, 3.2, false, TERRACE_Y + 0.04);

  // Center stairs lawn -> terrace
  kit.addStairs({
    cx: 0, cz: -4.55, width: 2.4, steps: 4, rise: 0.3, tread: 0.42,
    yaw: Math.PI, baseY: 0, labelPrefix: 'terrace_stairs',
  });
  kit.addPlantPot({ x: -1.75, z: -4.35, baseY: 0, scale: 1.15 });
  kit.addPlantPot({ x: 1.75, z: -4.35, baseY: 0, scale: 1.15 });

  // Breakable railings along the terrace south edge (drop to lawn when broken)
  [-4.35, -3.0, -1.65, 1.65, 3.0, 4.35].forEach((x) =>
    kit.addBreakableRailing({ cx: x, cz: -6.18, baseY: TERRACE_Y, length: 1.35, yaw: 0 }));

  // Corner connector decks: north terrace <-> side terraces (flower decks)
  [-5.9, 5.9].forEach((cx) => {
    box(1.8, 0.18, 1.1, cx, 1.02, -5.6, kit.materials.wood, { label: cx < 0 ? 'connector_west' : 'connector_east' });
    box(1.9, 0.07, 0.14, cx, 1.14, -6.08, matRani, { castShadow: false });
    box(1.9, 0.07, 0.14, cx, 1.14, -5.12, matRani, { castShadow: false });
  });

  // Carpet runner up the terrace to the dais
  box(2.4, 0.03, 2.6, 0, TERRACE_Y + 0.015, -7.6, matRedCarpet, { castShadow: false });

  // Mandap dais (terrace +0.3) with one entry step on the south face
  const DAIS_Y = TERRACE_Y + 0.3;
  box(7.6, 0.3, 2.3, 0, TERRACE_Y + 0.15, -8.15, matMaroon, { label: 'mandap_dais', castShadow: false });
  box(2.4, 0.3, 0.45, 0, TERRACE_Y + 0.15, -6.78, matMarble, { label: 'dais_step' });
  box(7.2, 0.03, 1.9, 0, DAIS_Y + 0.015, -8.15, matRedCarpet, { castShadow: false });
  box(7.2, 0.035, 0.16, 0, DAIS_Y + 0.018, -7.28, matGold, { castShadow: false });

  // Four mandap pillars (shaft visual inside a square collider)
  const pillarTop = DAIS_Y + 3.7;
  [[-3.4, -8.95], [3.4, -8.95], [-3.4, -7.35], [3.4, -7.35]].forEach(([px, pz], i) => {
    box(0.58, 0.26, 0.58, px, DAIS_Y + 0.13, pz, matGoldDark, { label: `mandap_pillar_base_${i}` });
    addMesh(unitCyl, matMagenta, px, DAIS_Y + 0.26 + 1.6, pz, { scale: [0.17, 3.2, 0.17] });
    [0.7, 1.7, 2.7].forEach((yo) => {
      const band = addMesh(trackGeo(new THREE.TorusGeometry(0.185, 0.045, 6, 12)), matGold, px, DAIS_Y + 0.26 + yo, pz, { castShadow: false });
      band.rotation.x = Math.PI / 2;
    });
    box(0.56, 0.24, 0.56, px, pillarTop - 0.12, pz, matGold, { label: `mandap_pillar_cap_${i}` });
    pushCollider(`mandap_pillar_${i}`, px, DAIS_Y + 1.85, pz, 0.5, 3.7, 0.5);
  });

  // Backdrop panel REMOVED (blind-spot pass): the solid 2.7 m backdrop hid
  // the whole back strip of the dais/terrace from the default camera. The
  // valance header beam between the back pillars remains (fighters pass
  // under it); side drapes below stay. The sofa back is low cover only.
  box(6.8, 0.4, 0.16, 0, DAIS_Y + 2.85, -8.95, matMagenta, { castShadow: false });
  [-3.55, 3.55].forEach((x, i) => {
    box(0.12, 2.3, 1.6, x, DAIS_Y + 1.15, -8.15, matMagenta, { label: `mandap_drape_${i}` });
  });

  // Couple sofa + side tables on the dais
  box(2.2, 0.5, 0.75, 0, DAIS_Y + 0.25, -8.55, matPurple, { label: 'couple_sofa' });
  box(2.2, 1.0, 0.22, 0, DAIS_Y + 0.95, -8.82, matPurple, { label: 'couple_sofa_back' });
  box(2.0, 0.14, 0.6, 0, DAIS_Y + 0.57, -8.52, matRani, { castShadow: false });
  [-1.9, 1.9].forEach((x, i) => {
    box(0.85, 0.18, 0.55, x, DAIS_Y + 0.75, -8.55, matGold, { castShadow: false });
    box(0.5, 0.55, 0.5, x, DAIS_Y + 0.275, -8.5, matMaroon, { label: `dais_side_table_${i}` });
    addBall(i === 0 ? matRani : matMarigold, x, DAIS_Y + 0.68, -8.5, 0.17);
  });
  kit.addPlantPot({ x: -3.0, z: -7.35, baseY: DAIS_Y, scale: 1.2 });
  kit.addPlantPot({ x: 3.0, z: -7.35, baseY: DAIS_Y, scale: 1.2 });

  // (No canopy roof over the mandap by design — open-maps pass: the tiered
  // canopy slabs/valance hid the dais and couple sofa from the default
  // camera. Pillars, caps and the marigold swag remain as an open frame.)

  // Marigold swag between the front pillars
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const x = -3.4 + t * 6.8;
    const y = DAIS_Y + 3.35 - Math.sin(t * Math.PI) * 0.42;
    addBall(i % 2 === 0 ? matMarigold : matYellowFlower, x, y, -7.35, 0.1, { castShadow: false });
  }

  // Gift crates on the north terrace (dynamic, see props below via kit.addCrate)
  kit.addCrate({ x: -6.0, y: TERRACE_Y + 0.36, z: -8.7, size: 0.72, rotY: 0.25 });
  kit.addCrate({ x: -5.05, y: TERRACE_Y + 0.225, z: -8.75, size: 0.45, rotY: -0.15 });

  // ---- 4. Buffet terrace (west) --------------------------------------------
  const SIDE_Y = 0.9;
  box(2.2, SIDE_Y, 6.0, -5.9, SIDE_Y / 2, -2.2, matMarble, { label: 'buffet_terrace', castShadow: false });
  box(0.08, 0.4, 6.0, -4.77, 0.62, -2.2, matTeal, { castShadow: false });
  kit.addStairs({
    cx: -3.55, cz: -3.2, width: 2.2, steps: 3, rise: 0.3, tread: 0.42,
    yaw: -Math.PI / 2, baseY: 0, labelPrefix: 'buffet_stairs',
  });
  hz(-6.82, -2.2, 5.6, false, SIDE_Y + 0.04); // terrace west edge: lethal
  kit.addBreakableRailing({ cx: -6.2, cz: 0.62, baseY: SIDE_Y, length: 1.5, yaw: 0 });

  function addBuffetCounter(x, z, len, label) {
    box(0.95, 0.95, len, x, SIDE_Y + 0.475, z, matTeal, { label });
    box(1.08, 0.07, len + 0.1, x, SIDE_Y + 0.985, z, matGold, { castShadow: false });
    const trays = Math.floor(len / 0.65);
    for (let i = 0; i < trays; i++) {
      const tz = z - len / 2 + 0.45 + i * 0.65;
      box(0.62, 0.06, 0.5, x, SIDE_Y + 1.05, tz, matSteel, { castShadow: false });
      [-0.16, 0.02, 0.2].forEach((xo, j) => {
        addBall(foodMats[(i * 2 + j) % foodMats.length], x + xo, SIDE_Y + 1.13, tz, 0.1, { sy: 0.55, castShadow: false });
      });
    }
  }
  addBuffetCounter(-6.15, -3.9, 2.6, 'buffet_counter_north');
  addBuffetCounter(-6.15, -0.7, 2.6, 'buffet_counter_south');
  kit.addCrate({ x: -5.35, y: SIDE_Y + 0.36, z: -4.7, size: 0.72, rotY: 0.2 });
  kit.addPlantPot({ x: -6.55, z: -4.95, baseY: SIDE_Y, scale: 1.0 });

  // ---- 5. DJ terrace (east) -------------------------------------------------
  box(2.2, SIDE_Y, 6.0, 5.9, SIDE_Y / 2, -2.2, matMarblePink, { label: 'dj_terrace', castShadow: false });
  box(0.08, 0.4, 6.0, 4.77, 0.62, -2.2, matPurple, { castShadow: false });
  kit.addStairs({
    cx: 3.55, cz: -3.2, width: 2.2, steps: 3, rise: 0.3, tread: 0.42,
    yaw: Math.PI / 2, baseY: 0, labelPrefix: 'dj_stairs',
  });
  hz(6.82, -2.2, 5.6, false, SIDE_Y + 0.04);
  kit.addBreakableRailing({ cx: 6.2, cz: 0.62, baseY: SIDE_Y, length: 1.5, yaw: 0 });

  // DJ desk + turntables
  box(0.9, 1.0, 2.4, 6.3, SIDE_Y + 0.5, -3.2, matPurple, { label: 'dj_desk' });
  box(0.06, 0.5, 2.0, 5.83, SIDE_Y + 0.55, -3.2, matRani, { castShadow: false });
  [-3.85, -2.55].forEach((z) => {
    addMesh(unitCyl, matBlack, 6.3, SIDE_Y + 1.03, z, { scale: [0.32, 0.06, 0.32], castShadow: false });
    addBall(matGold, 6.3, SIDE_Y + 1.08, z, 0.05, { castShadow: false });
  });
  // Speaker stacks at the terrace corners (woofers face the dance floor, west)
  [[6.45, -4.85, 'speaker_north'], [6.45, 0.35, 'speaker_south']].forEach(([x, z, label]) => {
    box(0.85, 1.7, 0.85, x, SIDE_Y + 0.85, z, matBlack, { label });
    addMesh(unitCyl, matSteel, x - 0.46, SIDE_Y + 0.55, z, { rotation: [0, 0, Math.PI / 2], scale: [0.32, 0.08, 0.32], castShadow: false });
    addMesh(unitCyl, matSteel, x - 0.46, SIDE_Y + 1.2, z, { rotation: [0, 0, Math.PI / 2], scale: [0.19, 0.08, 0.19], castShadow: false });
  });
  // DJ light bar (visual poles; desk/speakers provide the collision)
  [-4.6, -1.8].forEach((z) => {
    addMesh(unitCyl, matBlack, 6.55, SIDE_Y + 1.3, z, { scale: [0.05, 2.6, 0.05], castShadow: false });
  });
  box(0.12, 0.12, 3.0, 6.55, SIDE_Y + 2.65, -3.2, matBlack, { castShadow: false });
  for (let i = 0; i < 6; i++) {
    addMesh(unitOcta, bulbMats[i % bulbMats.length], 6.55, SIDE_Y + 2.48, -4.35 + i * 0.46,
      { scale: [0.1, 0.13, 0.1], castShadow: false, receiveShadow: false });
  }

  // ---- 6. Dance floor --------------------------------------------------------
  const dfGeo = trackGeo(new THREE.BoxGeometry(0.86, 0.03, 0.86));
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 6; c++) {
      const t = new THREE.Mesh(dfGeo, (r + c) % 2 === 0 ? matRani : matTeal);
      t.position.set(-2.25 + c * 0.9, 0.03, -1.35 + r * 0.9);
      t.receiveShadow = true;
      group.add(t);
    }
  }
  // Gold border + rangoli rings at the centre
  box(5.6, 0.045, 0.18, 0, 0.035, -1.89, matGold, { castShadow: false });
  box(5.6, 0.045, 0.18, 0, 0.035, 3.69, matGold, { castShadow: false });
  box(0.18, 0.045, 5.6, -2.79, 0.035, 0.9, matGold, { castShadow: false });
  box(0.18, 0.045, 5.6, 2.79, 0.035, 0.9, matGold, { castShadow: false });
  [[1.02, 1.18, matRani], [0.55, 0.68, matGold]].forEach(([r0, r1, m]) => {
    const ring = new THREE.Mesh(trackGeo(new THREE.RingGeometry(r0, r1, 28)), m);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(0, 0.052, 0.9);
    ring.receiveShadow = true;
    group.add(ring);
  });
  // Dance-floor speaker stacks flanking the north corners
  [-3.3, 3.3].forEach((x, i) => {
    box(0.7, 1.3, 0.7, x, 0.65, -1.5, matBlack, { label: `dance_speaker_${i}` });
    addMesh(unitCyl, matSteel, x, 0.85, -1.12, { rotation: [Math.PI / 2, 0, 0], scale: [0.24, 0.08, 0.24], castShadow: false });
  });
  // Balloon bunches on sticks at the dance-floor corners
  function addBalloonBunch(x, z) {
    addMesh(unitCyl, matGoldDark, x, 1.1, z, { scale: [0.035, 2.2, 0.035], castShadow: false });
    [[-0.16, 2.35, 0.05], [0.15, 2.5, -0.08], [0.0, 2.68, 0.1]].forEach(([xo, y, zo], i) => {
      addBall([matRani, matGold, matTeal][i], x + xo, y, z + zo, 0.23, { castShadow: false });
    });
  }
  addBalloonBunch(-2.95, -1.95);
  addBalloonBunch(2.95, -1.95);
  addBalloonBunch(-2.95, 3.75);
  addBalloonBunch(2.95, 3.75);

  // ---- 7. Dining clusters + entrance aisle ----------------------------------
  function addChair(wx, wz, rotY, label) {
    const g = new THREE.Group();
    g.position.set(wx, 0, wz);
    g.rotation.y = rotY;
    group.add(g);
    box(0.52, 0.09, 0.5, 0, 0.52, 0, matRani, { parent: g });
    box(0.52, 0.62, 0.09, 0, 0.85, -0.24, matMaroon, { parent: g });
    box(0.4, 0.48, 0.38, 0, 0.24, 0, kit.materials.woodDark, { parent: g });
    pushCollider(label, wx, 0.52, wz, 0.55, 1.05, 0.55);
  }
  function addDiningTable(x, z, label) {
    addMesh(unitCyl, matIvoryDrape, x, 0.8, z, { scale: [0.85, 0.08, 0.85] });
    const rim = addMesh(trackGeo(new THREE.TorusGeometry(0.85, 0.035, 6, 20)), matGold, x, 0.8, z, { castShadow: false });
    rim.rotation.x = Math.PI / 2;
    addMesh(unitCyl, matGoldDark, x, 0.39, z, { scale: [0.1, 0.78, 0.1] });
    pushCollider(label, x, 0.4, z, 1.5, 0.8, 1.5);
    // Plates + centrepiece
    [[0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]].forEach(([xo, zo], i) => {
      addMesh(unitCyl, matIvoryDrape, x + xo, 0.86, z + zo, { scale: [0.16, 0.035, 0.16], castShadow: false, receiveShadow: false });
      addBall(foodMats[i % foodMats.length], x + xo, 0.9, z + zo, 0.09, { sy: 0.6, castShadow: false });
    });
    addBall(matRani, x, 1.02, z, 0.16, { castShadow: false });
    addBall(matMarigold, x + 0.14, 0.96, z + 0.08, 0.11, { castShadow: false });
    addBall(matYellowFlower, x - 0.13, 0.97, z - 0.09, 0.11, { castShadow: false });
    addChair(x, z - 1.05, 0, `${label}_chair_n`);
    addChair(x, z + 1.05, Math.PI, `${label}_chair_s`);
    addChair(x - 1.05, z, Math.PI / 2, `${label}_chair_w`);
    addChair(x + 1.05, z, -Math.PI / 2, `${label}_chair_e`);
  }
  addDiningTable(-4.7, 4.1, 'dining_table_west');
  addDiningTable(4.7, 4.1, 'dining_table_east');

  // Red-carpet entrance aisle + open gateway frame (no board — see below)
  box(2.0, 0.03, 2.7, 0, 0.045, 4.65, matRedCarpet, { castShadow: false });
  // Gateway frame only (blind-spot pass): a board across the aisle hid a
  // band of fighters behind it at EVERY height tried (sightline rays sweep
  // through the board's y-band at some distance north of it), and a raised
  // board is unreachable for swinging anyway. Posts + bar + finials remain;
  // fighters pass under the bar fully visible. The jhula is the swing toy.
  [-1.6, 1.6].forEach((x, i) => {
    box(0.13, 3.3, 0.13, x, 1.65, 5.55, kit.materials.woodDark, { label: `entrance_post_${i}` });
    addBall(matGold, x, 3.44, 5.55, 0.14, { castShadow: false });
  });
  box(3.35, 0.13, 0.13, 0, 3.37, 5.55, kit.materials.woodDark, { label: 'entrance_bar' });
  addBalloonBunch(-1.85, 5.55);
  addBalloonBunch(1.85, 5.55);

  // ---- 8. Jhula swing platform (west lawn) ----------------------------------
  [-6.5, -3.9].forEach((x, i) => {
    box(0.18, 3.1, 0.18, x, 1.55, 1.9, matGoldDark, { label: `jhula_post_${i}` });
    addBall([matRani, matTeal][i], x, 3.25, 1.9, 0.15, { castShadow: false });
  });
  box(2.9, 0.16, 0.16, -5.2, 3.18, 1.9, kit.materials.woodDark, { label: 'jhula_bar' });
  const jhula = kit.addHangingPlatform({
    cx: -5.2, cz: 1.9, anchorY: 3.1, chainLen: 1.9, width: 2.2, depth: 1.4, label: 'jhula_swing',
  });
  // Swing bench back + cushions ride along with the platform group
  const benchBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.1, 0.65, 0.08)), matRani);
  benchBack.position.set(0, 0.38, -0.44);
  benchBack.castShadow = true;
  jhula.group.add(benchBack);
  [-0.3, 0.3].forEach((x) => {
    const cushion = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.12, 0.4)), matGold);
    cushion.position.set(x, 0.1, -0.15);
    jhula.group.add(cushion);
  });

  // ---- 9. Rollable barrels, crates, fragile flower vases --------------------
  kit.addBarrel({ x: 4.15, y: 0.45, z: 0.7, color: 'red' });   // by the DJ terrace
  kit.addBarrel({ x: -4.15, y: 0.45, z: 0.7 });                // by the buffet side
  kit.addCrate({ x: 5.9, y: 0.36, z: 2.3, size: 0.72, rotY: -0.2 });
  kit.addCrate({ x: 6.05, y: 0.3, z: 5.05, size: 0.6, rotY: 0.3 });

  function addFlowerVase(x, z) {
    const prop = kit.addFragilePot({ x, y: 0.23, z, radius: 0.26, height: 0.46 });
    // Blossom cluster rides with the pot body (syncs/hides with it)
    addBall(matRani, 0, 0.38, 0, 0.15, { parent: prop.group, castShadow: false });
    addBall(matMarigold, 0.13, 0.32, 0.09, 0.11, { parent: prop.group, castShadow: false });
    addBall(matYellowFlower, -0.12, 0.33, -0.08, 0.11, { parent: prop.group, castShadow: false });
    return prop;
  }
  addFlowerVase(-3.15, 2.2);
  addFlowerVase(3.15, 2.2);
  addFlowerVase(-1.85, -4.3);
  addFlowerVase(1.85, -4.3);

  // Extra static plant pots accents
  kit.addPlantPot({ x: -6.5, z: 5.35, baseY: 0, scale: 1.1 });
  kit.addPlantPot({ x: 6.5, z: 5.35, baseY: 0, scale: 1.1 });
  kit.addPlantPot({ x: -6.55, z: -5.55, baseY: 0, scale: 0.95 });
  kit.addPlantPot({ x: 6.55, z: -5.55, baseY: 0, scale: 0.95 });

  // ---- 10. String lights overhead -------------------------------------------
  const poleTops = [];
  [[-6.4, -5.4], [6.4, -5.4], [-6.4, 5.4], [6.4, 5.4]].forEach(([x, z]) => {
    addMesh(unitCyl, matGoldDark, x, 2.3, z, { scale: [0.05, 4.6, 0.05], castShadow: false });
    poleTops.push(new THREE.Vector3(x, 4.55, z));
  });
  function addLightString(a, b, sag, count) {
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      pts.push(new THREE.Vector3(
        THREE.MathUtils.lerp(a.x, b.x, t),
        THREE.MathUtils.lerp(a.y, b.y, t) - Math.sin(t * Math.PI) * sag,
        THREE.MathUtils.lerp(a.z, b.z, t)));
    }
    const rope = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 20, 0.016, 5, false)), matRope);
    rope.castShadow = false;
    group.add(rope);
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      addMesh(unitOcta, bulbMats[i % bulbMats.length],
        THREE.MathUtils.lerp(a.x, b.x, t),
        THREE.MathUtils.lerp(a.y, b.y, t) - Math.sin(t * Math.PI) * sag - 0.1,
        THREE.MathUtils.lerp(a.z, b.z, t),
        { scale: [0.085, 0.11, 0.085], castShadow: false, receiveShadow: false });
    }
  }
  addLightString(poleTops[0], poleTops[1], 0.55, 11); // across the north front
  addLightString(poleTops[2], poleTops[3], 0.55, 11); // across the south entrance
  addLightString(poleTops[0], poleTops[2], 0.5, 9);
  addLightString(poleTops[1], poleTops[3], 0.5, 9);

  // ---- 11. Backdrop: palace facade + skyline ---------------------------------
  const backdrop = new THREE.Group();
  backdrop.name = 'PalaceBackdrop';
  group.add(backdrop);
  const palaceMat = makeMat(0xe6b98d, 0.94, 0.0);
  const palaceTrim = makeMat(0xc22a63, 0.9, 0.0);
  const palace = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(30, 13, 2)), palaceMat);
  palace.position.set(0, 1.2, -16.5);
  backdrop.add(palace);
  const palaceTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(30.6, 0.7, 2.4)), palaceTrim);
  palaceTop.position.set(0, 7.9, -16.5);
  backdrop.add(palaceTop);
  const dome = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(3.1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2)), matGold);
  dome.position.set(0, 8.2, -16.5);
  dome.scale.y = 0.85;
  backdrop.add(dome);
  const finial = new THREE.Mesh(unitSphere, matGold);
  finial.position.set(0, 11.1, -16.5);
  finial.scale.setScalar(0.42);
  backdrop.add(finial);
  const archGeo = trackGeo(new THREE.BoxGeometry(1.25, 2.3, 0.14));
  [4.6, 1.2].forEach((wy) => {
    for (let i = -3; i <= 3; i++) {
      if (i === 0 && wy > 3) continue; // dome sits centre-top
      const w = new THREE.Mesh(archGeo, matWindowDark);
      w.position.set(i * 4.1, wy, -15.42);
      backdrop.add(w);
    }
  });
  // Side + south skyline silhouettes (very low-poly, shared geo)
  const skyGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const skyDefs = [
    { x: -19, y: -1, z: -8, w: 8, h: 11, d: 12, c: 0x9a6aa8 },
    { x: 19, y: -0.5, z: -9, w: 8, h: 12, d: 12, c: 0x4f8a94 },
    { x: -18, y: -3.5, z: 9, w: 9, h: 7, d: 10, c: 0x7a5a8e },
    { x: 17, y: -3, z: 12, w: 9, h: 8, d: 10, c: 0x8e6a72 },
    { x: -6, y: -4.5, z: 21, w: 11, h: 5.5, d: 8, c: 0x5f4a75 },
    { x: 8, y: -4, z: 22, w: 10, h: 6.5, d: 8, c: 0x6a5278 },
  ];
  skyDefs.forEach((b) => {
    const m = new THREE.Mesh(skyGeo, makeMat(b.c, 0.95, 0.0));
    m.position.set(b.x, b.y, b.z);
    m.scale.set(b.w, b.h, b.d);
    backdrop.add(m);
  });
  // Ground far below (the venue terrace is high above the street)
  const street = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(180, 180)), makeMat(0x352b40, 1.0, 0.0));
  street.rotation.x = -Math.PI / 2;
  street.position.y = -17.5;
  group.add(street);

  function update(elapsed) {
    kit.update(elapsed);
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
    attachDynamicProps: (pw) => kit.attachPhysics(pw),
    updateBreakables: (dynamics, now = 0) => kit.checkBreakables(dynamics, now),
    resetInteractives: () => kit.resetInteractives(),
    breakables: kit.breakables,
    props: kit.props,
    shards: kit.shards,
    // Arena extras (sceneManager / combatSystem options; rooftop leaves these
    // undefined and falls back to ARENA_CONFIG defaults).
    id: 'wedding',
    // Spread over the whole venue: NW/NE corners of the north terrace, the
    // two south-lawn corners (clear of the dining clusters), and the
    // dance-floor centre. Assignment shuffles every round (sceneManager /
    // combatSystem), facing = toward the venue centre (0,-1).
    spawnPoints: [
      { x: -5.6, y: 1.25, z: -6.9, facing: 0.76 }, // NW north-terrace corner
      { x: 5.6, y: 1.25, z: -6.9, facing: -0.76 }, // NE north-terrace corner
      { x: -3.2, y: 0.05, z: 5.2, facing: 2.67 }, // SW lawn corner
      { x: 3.2, y: 0.05, z: 5.2, facing: -2.67 }, // SE lawn corner
      { x: 0.0, y: 0.05, z: 0.9, facing: Math.PI }, // dance-floor centre
    ],
    bounds: { minX: -7.3, maxX: 7.3, minZ: -9.8, maxZ: 6.3, floorY: 0 },
    ambience: {
      background: 0x35264d,
      fog: 0x35264d,
      fogNear: 32,
      fogFar: 98,
      hemiIntensity: 0.85,
      sunIntensity: 1.35,
      sunColor: 0xffd9a8,
    },
  };
}
