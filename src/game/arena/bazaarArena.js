import * as THREE from 'https://esm.sh/three@0.170.0';
import { createArenaKit } from './mapKit.js';

/**
 * Indian Bazaar — arena #4.
 *
 * Same module contract as the other arenas: returns
 * { group, colliders, update, dispose, attachDynamicProps, updateBreakables,
 *   resetInteractives, breakables, props, shards } plus arena extras consumed
 * by sceneManager/combatSystem: { id, spawnPoints, bounds, ambience }.
 *
 * Layout (north = -z): a dense market cross.
 *  - Four solid shop quadrants (8x8 m each) around a cross of lanes
 *    (vertical x[-2,2], horizontal z[-2,2]) meeting at a center plaza (chowk)
 *    with a climbable fountain. Fighters spawn at the four lane ends plus
 *    the plaza south strip, shuffled per round.
 *  - Open-sky layout by design: NO bridges or roofs over the lanes, no stall
 *    canopies or shop awnings — every fight area is visible from the default
 *    camera without orbiting. The SOUTH pair are deliberately low-rise
 *    shopfronts (roof y=1.5) so the default south camera sees OVER them into
 *    the horizontal lane — at 3 m they hid the whole east/west lane segments
 *    and the plaza edges behind them. Street stairs in the vertical lane
 *    reach each roof directly (north y=3, south y=1.5; roofs connect around
 *    via the lanes), roof stairs climb to the north second storey (y=6),
 *    and balconies (y=1.6) on the NORTH horizontal-lane faces are reached by
 *    short ladder-stairs. Breakable
 *    railings guard roof edges and balcony fronts — thrown fighters drop
 *    into the lanes.
 *  - North quadrants carry a second storey (y=6); roof stairs from the y=3
 *    terraces climb to it through the stairwell notches.
 *  - Street life: open fruit/veg stalls (counters + produce piles, no
 *    canopies) lining both lanes, sack stacks, pushable handcarts (crate
 *    bodies + cart dressing), crates, barrels, fragile matka pots and
 *    one raised hanging signboard in the north lane.
 *  - Perimeter lane-ends and outer roof edges are open lethal ring-outs
 *    (hazard strips); bounds {x±10.4, z±10.4}.
 * All dynamic/breakable behaviour comes from mapKit.
 */
export function createBazaarArena() {
  const group = new THREE.Group();
  group.name = 'IndianBazaarArena';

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
  const MAT = kit.materials;

  // Shared unit geometries (scaled per mesh) to keep geo counts low.
  const unitBox = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const unitSphere = trackGeo(new THREE.SphereGeometry(1, 7, 6));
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

  // ---- Palette ---------------------------------------------------------------
  const matStreet = makeMat(0xb59a78, 0.98, 0.0);
  const matLane = makeMat(0xc7ab84, 0.98, 0.0);
  const matDrain = makeMat(0x6e5c49, 1.0, 0.0);
  const matSaffron = makeMat(0xe8933a, 0.9, 0.02);
  const matPinkBld = makeMat(0xdf9c83, 0.92, 0.02);
  const matTealBld = makeMat(0x7fb3a8, 0.92, 0.02);
  const matMustard = makeMat(0xd9b45b, 0.92, 0.02);
  const matCream = makeMat(0xe9dcc0, 0.92, 0.02);
  const matRoofTile = makeMat(0xa8573c, 0.95, 0.0);
  const matSignA = makeMat(0xc22a63, 0.85, 0.03);
  const matSignB = makeMat(0x14919b, 0.85, 0.03);
  const matSignC = makeMat(0x8e3b2f, 0.85, 0.03);
  const matSignD = makeMat(0x2e7d4f, 0.85, 0.03);
  const signMats = [matSignA, matSignB, matSignC, matSignD];
  const matShutter = makeMat(0x5d6d7e, 0.6, 0.35, false);
  const matWindow = makeMat(0x33455e, 0.35, 0.25);
  const matDoor = makeMat(0x7a4a2b, 0.85, 0.02);
  const matBlack = makeMat(0x23272e, 0.55, 0.2, false);
  const matStone = makeMat(0xb8a888, 0.95, 0.0);
  const matWater = makeBasicMat(0x3fa7c4);
  const matBurlap = makeMat(0xb0925e, 0.98, 0.0);
  const matBurlap2 = makeMat(0x9a7c4c, 0.98, 0.0);
  const canopyMats = [0xc22a63, 0x14919b, 0xe8933a, 0x8e2445, 0x2e7d4f, 0xd9a441].map((c) => makeMat(c, 0.95, 0.0));
  const fruitMats = [0xff8c1a, 0xd93829, 0x57a639, 0xffc61a, 0x8e5aa8, 0xe75480].map((c) => makeMat(c, 0.85, 0.0));
  const bulbMats = [0xffd166, 0xff6b9d, 0x4ecdc4, 0xff9f1c, 0xf1fa8c].map(makeBasicMat);
  const lampYellow = makeBasicMat(0xffd166);

  let labelCounter = 0;
  const lbl = (p) => `${p}_${labelCounter++}`;

  // ---- 1. Ground: market floor, lane tinting, body below -----------------------
  box(20, 0.6, 20, 0, -0.3, 0, matStreet, { label: 'bazaar_ground', castShadow: false });
  box(20, 16, 20, 0, -8.6, 0, matStreet, { castShadow: false, receiveShadow: false });
  // Lane tint strips (visual). Stacked tops are stepped >=0.02 apart
  // (laneV 0.02 / laneH 0.04 / drainV 0.045 / drainH 0.06 / medallion
  // 0.08 / 0.10) so overlapping layers never sit coplanar and shimmer
  // at grazing angles / distance.
  box(4.2, 0.04, 20, 0, 0.0, 0, matLane, { castShadow: false });
  box(20, 0.04, 4.2, 0, 0.02, 0, matLane, { castShadow: false });
  // Center drain channels
  box(0.5, 0.05, 20, 0, 0.025, 0, matDrain, { castShadow: false });
  box(20, 0.05, 0.5, 0, 0.035, 0, matDrain, { castShadow: false });
  // Plaza medallion ring (discs embed into the layers below)
  addMesh(unitCyl, matRoofTile, 0, 0.055, 0, { scale: [2.6, 0.05, 2.6], castShadow: false });
  addMesh(unitCyl, matLane, 0, 0.075, 0, { scale: [2.1, 0.05, 2.1], castShadow: false });
  // Hazard strips across the four lane ends (open lethal exits)
  kit.addHazardStrip({ x: -9.55, z: 0, length: 3.6, alongX: false, y: 0.06 });
  kit.addHazardStrip({ x: 9.55, z: 0, length: 3.6, alongX: false, y: 0.06 });
  kit.addHazardStrip({ x: 0, z: -9.55, length: 3.6, alongX: true, y: 0.06 });
  kit.addHazardStrip({ x: 0, z: 9.55, length: 3.6, alongX: true, y: 0.06 });

  // ---- 2. Shop quadrants (solid buildings, roof y=3) + north second storey -----
  const ROOF_Y = 3.0;
  const LOW_Y = 1.5; // south shopfront roof height (sightlines over the south blocks)
  const UPPER_Y = 6.0;
  const quadrants = [
    { id: 'NW', cx: -6, cz: -6, mat: matSaffron, upper: true, top: ROOF_Y },
    { id: 'NE', cx: 6, cz: -6, mat: matPinkBld, upper: true, top: ROOF_Y },
    { id: 'SW', cx: -6, cz: 6, mat: matTealBld, upper: false, top: LOW_Y },
    { id: 'SE', cx: 6, cz: 6, mat: matMustard, upper: false, top: LOW_Y },
  ];
  quadrants.forEach((q) => {
    box(8, q.top, 8, q.cx, q.top / 2, q.cz, q.mat, { label: lbl(`building_${q.id}`) });
    // Cornice rim + roof deck tint (visual). Cornice top sits 0.04 BELOW
    // the building top (ROOF_Y) so the two top faces are never coplanar
    // across the 8x8 m overlap (that ring flickered around every roof).
    box(8.3, 0.22, 8.3, q.cx, q.top - 0.15, q.cz, MAT.terracotta, { castShadow: false });
    box(7.7, 0.05, 7.7, q.cx, q.top + 0.005, q.cz, matRoofTile, { castShadow: false });
    if (q.upper) {
      const uz = -8; // upper block z[-10,-6], built as two segments with a
      // stairwell notch over the y3->y6 stair (gap x = cx∓1.5..cx∓0.7 side)
      const gapC = q.cx + (q.cx < 0 ? 1.5 : -1.5); // stairwell centre x (-4.5 / 4.5)
      const segs = q.cx < 0
        ? [{ from: -10, to: gapC - 0.8 }, { from: gapC + 0.8, to: -2 }]
        : [{ from: 2, to: gapC - 0.8 }, { from: gapC + 0.8, to: 10 }];
      segs.forEach((s) => {
        const w = s.to - s.from;
        const c = (s.from + s.to) / 2;
        box(w, UPPER_Y - ROOF_Y, 4, c, ROOF_Y + (UPPER_Y - ROOF_Y) / 2, uz, q.mat, { label: lbl(`upper_${q.id}`) });
        box(w + 0.3, 0.22, 4.3, c, UPPER_Y - 0.15, uz, MAT.terracotta, { castShadow: false });
        box(w - 0.3, 0.05, 3.7, c, UPPER_Y + 0.005, uz, matRoofTile, { castShadow: false });
      });
    }
  });

  // Shop facades on both lane faces of each quadrant: shutters, signboard band
  // with painted lettering, awning (vertical-lane faces only — balcony faces
  // stay clear), upper windows and balcony doors where balconies sit.
  let signCounter = 0;
  function facade(cx, cz, len, nx, nz, opts = {}) {
    const alongX = nz !== 0; // face runs along x when the normal is ±z
    const signMat = signMats[signCounter++ % signMats.length];
    const low = !!opts.low; // south low-rise shops: trim sits lower, no window row
    const signY = low ? 1.26 : 1.86;
    const shH = low ? 1.08 : 1.56;
    const place = (along, y, out, wAlong, h, thick, mat, o = {}) => {
      const [x, , z] = alongX ? [cx + along, y, cz + nz * out] : [cx + nx * out, y, cz + along];
      return box(alongX ? wAlong : thick, h, alongX ? thick : wAlong, x, y, z, mat, o);
    };
    // Signboard band (proud of the wall) + lettering bars
    // (All facade trim backs embed ~0.02 into the wall / host face instead
    // of sitting flush coplanar with it.)
    place(0, signY, 0.08, len - 0.7, 0.48, 0.2, signMat, { castShadow: false });
    for (let i = -1; i <= 1; i++) {
      place(i * (len / 3.4), signY, 0.19, 0.5, i % 2 ? 0.2 : 0.28, 0.04, matCream, { castShadow: false });
    }
    // Shop shutters / doors at ground level
    const nShop = Math.max(2, Math.round(len / 2.6));
    for (let i = 0; i < nShop; i++) {
      const along = -len / 2 + (i + 0.5) * (len / nShop);
      if (opts.balconySkip && Math.abs(along - opts.balconySkip) < 1.6) continue;
      place(along, shH / 2, 0.04, 1.35, shH, 0.12, i % 2 ? matShutter : matDoor, { castShadow: false });
      place(along, shH + 0.06, 0.06, 1.5, 0.12, 0.16, MAT.woodDark, { castShadow: false });
    }
    // Upper windows row (skipped on low south shops — would float over the roof)
    const nWin = Math.max(3, Math.round(len / 1.9));
    for (let i = 0; !low && i < nWin; i++) {
      const along = -len / 2 + (i + 0.5) * (len / nWin);
      if (opts.balconySkip && Math.abs(along - opts.balconySkip) < 1.5) continue;
      // Skip the window that would land on the balcony door (they intersected).
      if (opts.balconyDoor && Math.abs(along - opts.balconyDoor) < 1.5) continue;
      place(along, 2.6, 0.03, 0.85, 0.55, 0.1, matWindow, { castShadow: false });
    }
    // Balcony door on horizontal-lane faces (behind the y=1.6 balcony slab)
    if (opts.balconyDoor) {
      place(opts.balconyDoor, 2.18, 0.05, 1.1, 1.15, 0.12, matDoor, { castShadow: false });
    }
  }
  // Vertical-lane faces (x = ±2). No awnings: shopfronts stay open to the sky
  // so fighters at the lane edges are never under a slab.
  facade(-2, -6, 8, 1, 0);
  facade(2, -6, 8, -1, 0);
  facade(-2, 6, 8, 1, 0, { low: true });
  facade(2, 6, 8, -1, 0, { low: true });
  // Horizontal-lane faces (z = ±2) with balconies (balcony centres at |x|=4.7)
  facade(-6, -2, 8, 0, 1, { balconyDoor: 1.3 });
  facade(6, -2, 8, 0, 1, { balconyDoor: -1.3 });
  facade(-6, 2, 8, 0, -1, { low: true });
  facade(6, 2, 8, 0, -1, { low: true });
  // Upper-storey windows on the terrace-facing (south) side of the north blocks.
  // The i=-2 window is replaced by the door (they previously occupied the same
  // volume with coplanar faces), and windows falling in the stairwell notch
  // are skipped (they floated in open air over the upper stairs).
  [-6, 6].forEach((cx) => {
    const gapC = cx < 0 ? -4.5 : 4.5; // stairwell notch centre x
    for (let i = -2; i <= 2; i++) {
      const wx = cx + i * 1.55;
      if (i === -2) continue; // door takes this slot
      if (Math.abs(wx - gapC) < 0.85) continue; // inside the stairwell notch
      box(0.85, 0.8, 0.1, wx, ROOF_Y + 1.7, -5.97, matWindow, { castShadow: false });
    }
    box(0.85, 0.8, 0.1, cx - 3.2, ROOF_Y + 1.7, -5.97, matDoor, { castShadow: false });
  });

  // ---- 3. Roof-edge barriers: solid parapets + breakable railings with gaps ----
  function addBarrierRun(axis, fixed, from, to, baseY, gaps = [], opts = {}) {
    // opts.low: single low curb (0.25 m) along the whole run — used on the
    // SW/SE north edges so fighters in the lane along the south shops stay
    // visible over it (0.55 m parapets / 1.05 m railings shadowed them).
    // Subtract gaps, then fill each remaining interval with breakable railings
    // (1.35 m modules) and a solid parapet chunk for short remainders.
    const intervals = [];
    let cursor = from;
    const sorted = [...gaps].sort((a, b) => a[0] - b[0]);
    for (const [g0, g1] of sorted) {
      if (g0 > cursor) intervals.push([cursor, Math.min(g0, to)]);
      cursor = Math.max(cursor, g1);
      if (cursor >= to) break;
    }
    if (cursor < to) intervals.push([cursor, to]);
    for (const [a, b] of intervals) {
      if (opts.low) {
        const segLen = b - a;
        if (axis === 'x') box(segLen, 0.25, 0.18, a + segLen / 2, baseY + 0.125, fixed, MAT.concrete, { label: lbl('parapet') });
        else box(0.18, 0.25, segLen, fixed, baseY + 0.125, a + segLen / 2, MAT.concrete, { label: lbl('parapet') });
        continue;
      }
      let c = a;
      let moduleIdx = 0;
      while (b - c > 0.25) {
        const remaining = b - c;
        // Alternate breakable railing modules with solid parapet modules:
        // keeps the drop-through chaos while halving railing mesh count.
        if (remaining < 1.15 || moduleIdx % 2 === 1) {
          const segLen = Math.min(remaining, moduleIdx % 2 === 1 && remaining >= 1.15 ? 1.35 : remaining);
          if (axis === 'x') box(segLen, 0.55, 0.18, c + segLen / 2, baseY + 0.275, fixed, MAT.concrete, { label: lbl('parapet') });
          else box(0.18, 0.55, segLen, fixed, baseY + 0.275, c + segLen / 2, MAT.concrete, { label: lbl('parapet') });
          c += segLen;
        } else {
          const centre = c + 0.675;
          kit.addBreakableRailing({ cx: axis === 'x' ? centre : fixed, cz: axis === 'x' ? fixed : centre, baseY, length: 1.35, yaw: axis === 'x' ? 0 : Math.PI / 2 });
          c += 1.35;
        }
        moduleIdx++;
      }
    }
  }
  const R = ROOF_Y;
  const S = LOW_Y; // south low-rise roof base height
  // Lane-facing terrace/roof edges (gaps at stair tops + open ex-bridge landings)
  addBarrierRun('z', -2.06, -6, -2, R, [[-4.9, -3.1], [-3.0, -2.0]]);   // NW east (terrace)
  addBarrierRun('z', 2.06, -6, -2, R, [[-4.9, -3.1], [-3.0, -2.0]]);    // NE west (terrace)
  addBarrierRun('z', -2.06, 2, 10, S, [[4.1, 5.5], [6.2, 7.0], [7.3, 9.1]]); // SW east (gap at low-stair top)
  addBarrierRun('z', 2.06, 2, 10, S, [[4.1, 5.5], [6.2, 7.0], [7.3, 9.1]]);  // SE west
  addBarrierRun('x', -2.06, -10, -2, R, [[-9.1, -7.3]]);                // NW south
  addBarrierRun('x', -2.06, 2, 10, R, [[7.3, 9.1]]);                    // NE south
  addBarrierRun('x', 2.06, -10, -2, S, [[-10, -7.2]], { low: true });      // SW north (low curb, open NW corner)
  addBarrierRun('x', 2.06, 2, 10, S, [[7.2, 10]], { low: true });        // SE north (low curb, open NE corner)
  // Outer perimeter roof edges: mostly solid, one gap each + hazard strips
  addBarrierRun('z', -10.06, -10, -2, R, [[-6.5, -5.0]]);
  addBarrierRun('x', -10.06, -10, -2, R, [[-7.0, -5.5]]);
  addBarrierRun('z', 10.06, -10, -2, R, [[-6.5, -5.0]]);
  addBarrierRun('x', -10.06, 2, 10, S, [[5.5, 7.0]]);
  addBarrierRun('z', -10.06, 2, 10, S, [[5.0, 6.5]]);
  addBarrierRun('x', 10.06, -10, -2, R, [[-6.5, -5.0]]);
  addBarrierRun('z', 10.06, 2, 10, S, [[5.0, 6.5]]);
  addBarrierRun('x', 10.06, 2, 10, S, [[5.5, 7.0]]);
  // Upper storey (y=6) edges: gaps at roof-stair arrivals + open ex-bridge landings
  addBarrierRun('x', -6.06, -10, -2, UPPER_Y, [[-5.2, -3.8]]);          // NW-upper south
  addBarrierRun('x', -6.06, 2, 10, UPPER_Y, [[3.8, 5.2]]);              // NE-upper south
  addBarrierRun('z', -2.06, -10, -6, UPPER_Y, [[-8.9, -7.1]]);          // NW-upper east
  addBarrierRun('z', 2.06, -10, -6, UPPER_Y, [[-8.9, -7.1]]);           // NE-upper west
  addBarrierRun('z', -10.06, -10, -6, UPPER_Y, []);
  addBarrierRun('z', 10.06, -10, -6, UPPER_Y, []);
  addBarrierRun('x', -10.06, -10, -2, UPPER_Y, []);
  addBarrierRun('x', -10.06, 2, 10, UPPER_Y, []);
  // Hazard strips on the outer roof edges (visual only, just inside the edge)
  kit.addHazardStrip({ x: -9.72, z: -6, length: 7.4, alongX: false, y: R + 0.05 });
  kit.addHazardStrip({ x: -6, z: -9.72, length: 7.4, alongX: true, y: R + 0.05 });
  kit.addHazardStrip({ x: 9.72, z: -6, length: 7.4, alongX: false, y: R + 0.05 });
  kit.addHazardStrip({ x: 6, z: -9.72, length: 7.4, alongX: true, y: R + 0.05 });
  kit.addHazardStrip({ x: -9.72, z: 6, length: 7.4, alongX: false, y: S + 0.05 });
  kit.addHazardStrip({ x: -6, z: 9.72, length: 7.4, alongX: true, y: S + 0.05 });
  kit.addHazardStrip({ x: 9.72, z: 6, length: 7.4, alongX: false, y: S + 0.05 });
  kit.addHazardStrip({ x: 6, z: 9.72, length: 7.4, alongX: true, y: S + 0.05 });

  // ---- 4. Staircases ---------------------------------------------------------
  // Street -> y=3 roofs: hug the vertical-lane faces, bottoms in the plaza,
  // tops land beside the roof edge (barrier gaps left there above).
  // Street -> y=3 roofs: hug the vertical-lane faces. North pair ascend
  // northward with bottoms at the plaza (cz=1.7); south pair ascend southward
  // with bottoms at cz=2.6 — the flights never overlap (a shared pocket at
  // z[1.7,2.6] is the entry to both), and the tops land beside the roof edges
  // (barrier gaps left there above).
  kit.addStairs({ cx: -1.45, cz: 1.7, width: 1.1, steps: 10, rise: 0.3, tread: 0.42, yaw: Math.PI, baseY: 0, labelPrefix: 'roof_stairs_NW' });
  kit.addStairs({ cx: 1.45, cz: 1.7, width: 1.1, steps: 10, rise: 0.3, tread: 0.42, yaw: Math.PI, baseY: 0, labelPrefix: 'roof_stairs_NE' });
  // (South pair use shallower 0.25 rises — at 0.3 the walk cycle stride-locks
  // onto a riser corner mid-flight and wedges; eased rises climb reliably.)
  // (cx moved in from ∓1.55 so the flights sit flush against the lane faces
  // instead of embedding 0.25 into the buildings — their top steps were
  // coplanar with the building tops over the overlap strip.)
  // (6 steps now — they land on the 1.5 m south roofs, top step z~4.7.)
  kit.addStairs({ cx: -1.3, cz: 2.6, width: 1.4, steps: 6, rise: 0.25, tread: 0.35, yaw: 0, baseY: 0, labelPrefix: 'roof_stairs_SW' });
  kit.addStairs({ cx: 1.3, cz: 2.6, width: 1.4, steps: 6, rise: 0.25, tread: 0.35, yaw: 0, baseY: 0, labelPrefix: 'roof_stairs_SE' });
  // y=3 terraces -> y=6 upper roofs (north pair): ascend north through the
  // stairwell notch in the upper block (bottom front at cz=-3.0 leaves a
  // roomy entry ledge between the stair and the terrace south barrier).
  kit.addStairs({ cx: -4.5, cz: -3.0, width: 1.4, steps: 10, rise: 0.3, tread: 0.42, yaw: Math.PI, baseY: R, labelPrefix: 'upper_stairs_NW' });
  kit.addStairs({ cx: 4.5, cz: -3.0, width: 1.4, steps: 10, rise: 0.3, tread: 0.42, yaw: Math.PI, baseY: R, labelPrefix: 'upper_stairs_NE' });

  // Wooden ladder-stair rails (visual): steep flight up to the NE balcony
  function addLadderRails(cxMid, cz, angleZ, side) {
    [-0.5, 0.5].forEach((dz) => {
      addMesh(unitBox, MAT.woodDark, cxMid, 1.42, cz + dz * side, { rotation: [0, 0, angleZ], scale: [2.35, 0.07, 0.09], castShadow: false });
    });
  }

  // ---- 5. Balconies (y=1.6) on the horizontal-lane faces ----------------------
  const BALCONY_Y = 1.6;
  function addBalcony({ cx, cz, frontZ, stairSide, ladder }) {
    // Slab + brackets + solid side parapet opposite the stair arrival
    box(2.2, 0.18, 1.1, cx, BALCONY_Y - 0.09, cz, MAT.terracotta, { label: lbl('balcony') });
    box(2.3, 0.1, 1.2, cx, BALCONY_Y - 0.23, cz, MAT.woodDark, { castShadow: false });
    [-0.85, 0.85].forEach((dx) => {
      box(0.12, 0.55, 0.12, cx + dx, BALCONY_Y - 0.45, frontZ > cz ? cz + 0.42 : cz - 0.42, MAT.woodDark, { castShadow: false });
    });
    const sideX = cx - stairSide * 1.03;
    box(0.14, 0.55, 1.1, sideX, BALCONY_Y + 0.275, cz, MAT.concrete, { label: lbl('balcony_side') });
    // Breakable front railings (two segments)
    [-0.55, 0.55].forEach((dx) => {
      kit.addBreakableRailing({ cx: cx + dx, cz: frontZ, baseY: BALCONY_Y, length: 1.35, yaw: 0 });
    });
    // Clutter: plant pot, fragile matka, throwable crate
    kit.addPlantPot({ x: cx - stairSide * 0.8, z: cz, baseY: BALCONY_Y, scale: 0.9 });
    kit.addFragilePot({ x: cx + stairSide * 0.75, y: BALCONY_Y + 0.23, z: cz + (frontZ > cz ? -0.15 : 0.15), radius: 0.25, height: 0.46 });
    kit.addCrate({ x: cx - stairSide * 0.25, y: BALCONY_Y + 0.3, z: cz, size: 0.6, rotY: 0.2 });
  }
  // NW balcony (south face of NW shop): regular stair ascending east along the face
  addBalcony({ cx: -4.7, cz: -1.45, frontZ: -0.98, stairSide: -1, ladder: false });
  // NW balcony flight uses the same steep ladder tread as NE (the
  // 0.3 m tread regular flights stride-locked the walk cycle at step 3).
  kit.addStairs({ cx: -7.4, cz: -1.35, width: 1.2, steps: 8, rise: 0.2025, tread: 0.2, yaw: Math.PI / 2, baseY: 0, labelPrefix: 'balcony_stairs_NW' });
  // NE balcony: steep ladder-stair ascending west
  addBalcony({ cx: 4.7, cz: -1.45, frontZ: -0.98, stairSide: 1, ladder: true });
  kit.addStairs({ cx: 7.36, cz: -1.35, width: 1.2, steps: 8, rise: 0.2025, tread: 0.195, yaw: -Math.PI / 2, baseY: 0, labelPrefix: 'balcony_ladder_NE' });
  addLadderRails(6.58, -1.35, -0.805, 1);
  // (No SW/SE balconies by design: south shops are low-rise for sightlines
  // over them, so there is no tall wall above the lane to balcony from.)

  // ---- 6. (No bridges by design) -------------------------------------------------
  // Earlier revisions bridged every lane at y=3 (and the north lane at y=6).
  // Those decks put fight areas UNDER pathways — the lanes, stalls and stair
  // tops below them were hidden from the default camera and forced constant
  // orbiting. Roofs now connect only via the ground lanes + per-quadrant
  // stairs, and every square metre of lane/plaza/roof is open to the sky.
  // The barrier gaps left at the old bridge landings remain as open edges.

  // ---- 7. Rooftop clutter -------------------------------------------------------
  kit.addWaterTank({ x: -8.9, z: -4.9, baseY: R, label: 'tank_NW' });
  kit.addWaterTank({ x: -8.9, z: 8.9, baseY: S, label: 'tank_SW' });
  kit.addACUnit({ x: -6.9, z: -5.4, baseY: R, yaw: 0, label: 'ac_NW' });
  kit.addACUnit({ x: 6.9, z: -5.4, baseY: R, yaw: 0, label: 'ac_NE' });
  kit.addACUnit({ x: 8.6, z: 5.4, baseY: S, yaw: Math.PI / 2, label: 'ac_SE' });
  kit.addDish({ x: 8.9, z: -5.0, baseY: R, yaw: 0.4, label: 'dish_NE' });
  kit.addDish({ x: -3.4, z: 9.0, baseY: S, yaw: -0.3, label: 'dish_SW' });
  kit.addDish({ x: -8.8, z: -8.8, baseY: UPPER_Y, yaw: 0.2, label: 'dish_NWupper' });
  // Loose heavy tank on the SE roof (rolling wall), crates + pots scattered
  kit.addLooseTank({ x: 5.4, y: S + 0.75, z: 8.8 });
  [[-8.6, -2.8, R], [8.7, -3.0, R], [-3.2, 8.8, S], [3.4, 3.2, S]].forEach(([x, z, by]) => {
    kit.addCrate({ x, y: by + 0.36, z, size: 0.72, rotY: x * 0.13 });
  });
  [[-3.0, -5.2, R], [3.0, -5.2, R], [-8.9, 5.0, S], [8.8, 8.9, S]].forEach(([x, z, by]) => {
    kit.addFragilePot({ x, y: by + 0.23, z, radius: 0.26, height: 0.46 });
  });
  kit.addPlantPot({ x: -2.7, z: -5.5, baseY: R, scale: 1.1 });
  kit.addPlantPot({ x: 2.7, z: 9.3, baseY: S, scale: 1.1 });
  kit.addPlantPot({ x: -9.3, z: -8.7, baseY: UPPER_Y, scale: 1.2 });
  // ---- 8. Market stalls ---------------------------------------------------------
  function addFruitPile(x, y, z, mat) {
    box(0.55, 0.09, 0.5, x, y + 0.035, z, MAT.woodDark, { castShadow: false });
    [[-0.14, -0.11], [0.14, -0.11], [-0.14, 0.11], [0.14, 0.11]].forEach(([dx, dz]) => {
      addBall(mat, x + dx, y + 0.17, z + dz, 0.105, { castShadow: false });
    });
    addBall(mat, x, y + 0.33, z, 0.105, { castShadow: false });
  }
  function addStall(cx, cz, along, frontSign, len = 2.2) {
    const fruit = fruitMats[Math.floor(Math.random() * fruitMats.length)];
    const isX = along === 'x';
    // Counter (climbable), open to the sky — no canopy/posts over the stall,
    // so fighters on and around the counter stay visible from above.
    box(isX ? len : 0.85, 0.9, isX ? 0.85 : len, cx, 0.45, cz, MAT.wood, { label: lbl('stall_counter') });
    // Goods piles on the counter
    [-0.55, 0.55].forEach((off) => {
      if (isX) addFruitPile(cx + off * len * 0.62, 0.9, cz, fruit);
      else addFruitPile(cx, 0.9, cz + off * len * 0.62, fruit);
    });
    // Sack stack at the stall's lane-facing front corner (clear of stairs/signs;
    // offsets tuned so sacks clear the SW/SE stair tops)
    const sackX = isX ? cx - Math.sign(cx) * (len / 2 + 0.45) : cx + frontSign * 0.95;
    const sackZ = isX ? cz + frontSign * 0.95 : cz - Math.sign(cz) * (len / 2 + 0.15);
    box(0.6, 0.55, 0.6, sackX, 0.275, sackZ, matBurlap, { label: lbl('sack') });
    box(0.5, 0.45, 0.5, sackX + 0.04, 0.775, sackZ - 0.03, matBurlap2, { label: lbl('sack') });
  }
  // Vertical-lane stalls against both faces (clear of plaza stairs z∈[-2.6,2.6]
  // and of the SW/SE roof-stair flights z∈[2.6,6.8] on the south faces)
  // Stall centres sit at |x|=1.35 so counter backs (1.775) clear the facade
  // shutters (fronts at 1.90) instead of intersecting them.
  [-8.4, -5.2].forEach((z) => {
    addStall(1.35, z, 'z', -1);
    addStall(-1.35, z, 'z', 1);
  });
  [8.4].forEach((z) => {
    addStall(1.35, z, 'z', -1);
    addStall(-1.35, z, 'z', 1);
  });
  // Horizontal-lane end stalls. Only the ladder-side pair: the other two
  // corners' stalls would block the regular balcony-stair entries (their
  // bottoms sit at |x|=8.2, right where those counters would stand).
  // (moved out to |x|=9.35 / cz∓1.45 so the counters clear both the E/W
  // bridge piers at x±8.2 and the facade shutters behind them)
  addStall(9.35, -1.45, 'x', 1, 1.7);
  addStall(-9.35, 1.45, 'x', -1, 1.7);

  // ---- 9. Center plaza fountain ---------------------------------------------------
  const fountain = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.15, 1.3, 0.55, 8)), matStone);
  fountain.position.set(0, 0.275, 0);
  fountain.castShadow = true;
  fountain.receiveShadow = true;
  group.add(fountain);
  pushCollider('fountain_base', 0, 0.275, 0, 2.0, 0.55, 2.0);
  const water = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.98, 0.98, 0.06, 8)), matWater);
  water.position.set(0, 0.54, 0); // top 0.57: 0.02 above the rim face (was coplanar at 0.55)
  group.add(water);
  addMesh(unitCyl, matStone, 0, 0.8, 0, { scale: [0.16, 0.6, 0.16] });
  pushCollider('fountain_post', 0, 0.8, 0, 0.32, 0.6, 0.32);
  addBall(matRoofTile, 0, 1.22, 0, 0.2);
  // Spice sacks + pots around the plaza edges (spots clear of every stair
  // flight footprint — the old NE/SW sack and E/W pot spots sat inside the
  // NW/NE flights and were half-buried in the step boxes)
  [[1.6, -3.1], [-1.6, -3.1]].forEach(([x, z]) => {
    box(0.6, 0.55, 0.6, x, 0.275, z, matBurlap, { label: lbl('plaza_sack') });
    box(0.5, 0.45, 0.5, x, 0.775, z, matBurlap2, { label: lbl('plaza_sack') });
  });
  [[1.55, 2.05], [-1.55, 2.05], [0, 4.6], [0, -4.6]].forEach(([x, z]) => {
    kit.addFragilePot({ x, y: 0.23, z, radius: 0.26, height: 0.46 });
  });

  // ---- 10. Handcarts (crate bodies dressed as market carts) + street props --------
  function addHandcart(x, z, rotY, goodsMat) {
    const cart = kit.addCrate({ x, y: 0.45, z, size: 0.8, rotY });
    const g = cart.group;
    // Bed rim + side boards
    addMesh(unitBox, MAT.woodDark, 0, 0.44, 0, { parent: g, scale: [0.92, 0.07, 0.92] });
    [-1, 1].forEach((s) => {
      addMesh(unitBox, MAT.wood, 0, 0.56, s * 0.44, { parent: g, scale: [0.92, 0.24, 0.05] });
      addMesh(unitBox, MAT.wood, s * 0.44, 0.56, 0, { parent: g, scale: [0.05, 0.24, 0.92] });
      // Wheels (visual, flush with the body bottom so they never clip ground)
      const wheel = addMesh(unitCyl, matBlack, s * 0.47, -0.08, 0.1, { parent: g, rotation: [0, 0, Math.PI / 2], scale: [0.32, 0.07, 0.32] });
      void wheel;
      addMesh(unitCyl, MAT.wood, s * 0.47, -0.08, 0.1, { parent: g, rotation: [0, 0, Math.PI / 2], scale: [0.1, 0.08, 0.1] });
      // Pull handles at the front
      addMesh(unitBox, MAT.woodDark, s * 0.3, 0.18, 0.62, { parent: g, rotation: [0.5, 0, 0], scale: [0.06, 0.06, 0.7] });
    });
    // Goods pile on top
    [[-0.18, -0.14], [0.16, -0.16], [-0.15, 0.16], [0.18, 0.14], [0, 0]].forEach(([dx, dz], i) => {
      addBall(goodsMat, dx, 0.58 + (i === 4 ? 0.16 : 0), dz, 0.13, { parent: g });
    });
    return cart;
  }
  // Lane-centre carts at both ends (clear of stall counters, so they can
  // actually be shoved along the lane)
  addHandcart(0, -8.9, 0.25, fruitMats[0], false);
  addHandcart(0, 8.9, -0.2, fruitMats[1], false);
  addHandcart(3.2, -1.3, 1.1, fruitMats[2]);
  addHandcart(-3.2, 1.3, 0.7, fruitMats[3]);
  // More throwable/pushable street props
  [[1.2, -3.4], [0.55, 3.3], [9.3, -0.9], [-9.3, 0.9], [0, -3.3]].forEach(([x, z], i) => {
    kit.addCrate({ x, y: 0.36, z, size: 0.72, rotY: i * 0.4 });
  });
  [[0.75, -8.8, 'blue'], [-0.75, 8.8, 'red']].forEach(([x, z, c]) => {
    kit.addBarrel({ x, y: 0.45, z, color: c });
  });
  [[9.4, 0.6], [-9.4, -0.6]].forEach(([x, z]) => {
    kit.addFragilePot({ x, y: 0.23, z, radius: 0.26, height: 0.46 });
  });

  // ---- 11. Hanging signs ------------------------------------------------------------
  // NOTE: boards are raised (bottom ~2.9) and narrowed to 1.3 so the
  // sightlines of fighters far down each lane pass UNDER them — at the old
  // height the north board hid the lane centre + stall counters behind it.
  // (Width 1.3 also keeps boards clear of counters/flights they pinned on.)
  kit.addHangingSign({ cx: 0, cz: -6.8, anchorY: 4.1, width: 1.3, height: 0.8, chainLen: 0.4, label: 'sign_north_lane' });
  // (No south-lane sign: unlike the north board, raised boards still
  // intersect the steep sightlines to fighters just north of it.)
  // (No plaza sign: its board/posts sit in the spawn sightline / stair pocket.)

  // (Lantern strings removed in the open-maps pass: overhead lines/bulbs
  // crossed every lane and cluttered the sightline from the default camera.)

  // ---- 12. Backdrop skyline + street far below ---------------------------------------
  const skyMats = [0xc9a17a, 0xb98a68, 0x9db8a4, 0xa48fb0, 0x7d9bb3].map((c) => makeMat(c, 0.95, 0.0));
  // (Bottoms extended to y=-17.5 so the blocks meet the far street plane
  // instead of floating above it; tops unchanged.)
  const skyDefs = [
    { x: -24, y: -5, z: -28, w: 13, h: 25, d: 9 }, { x: 2, y: -3.75, z: -30, w: 15, h: 27.5, d: 9 },
    { x: 25, y: -5.25, z: -27, w: 12, h: 24.5, d: 9 }, { x: -31, y: -6.25, z: 2, w: 9, h: 22.5, d: 15 },
    { x: 31, y: -6, z: 3, w: 9, h: 23, d: 15 }, { x: -24, y: -8.25, z: 28, w: 13, h: 18.5, d: 9 },
    { x: 3, y: -9, z: 30, w: 15, h: 17, d: 9 }, { x: 25, y: -8.25, z: 27, w: 12, h: 18.5, d: 9 },
  ];
  skyDefs.forEach((b, i) => {
    const m = new THREE.Mesh(unitBox, skyMats[i % skyMats.length]);
    m.position.set(b.x, b.y, b.z);
    m.scale.set(b.w, b.h, b.d);
    group.add(m);
  });
  const farStreet = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(190, 190)), makeMat(0x54493e, 1.0, 0.0));
  farStreet.rotation.x = -Math.PI / 2;
  farStreet.position.y = -16.6;
  group.add(farStreet);

  // ---- Module contract ---------------------------------------------------------------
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
    id: 'bazaar',
    // Spread to the four lane ends plus the plaza south strip: lane centres
    // at |6.1| stay clear of the end handcarts/barrels, stall counters
    // (faces at x±0.92 / z±0.92 in the lanes) and sack stacks, and the plaza
    // point sits between the stair flights (x±[0.6,2]) south of the fountain
    // collider (x±1, z±1). Assignment shuffles every round; facing = centre.
    spawnPoints: [
      { x: 0.0, y: 0.05, z: -6.1, facing: 0 }, // north lane end
      { x: 0.0, y: 0.05, z: 6.1, facing: Math.PI }, // south lane end
      { x: -6.1, y: 0.05, z: 0.0, facing: Math.PI / 2 }, // west lane end
      { x: 6.1, y: 0.05, z: 0.0, facing: -Math.PI / 2 }, // east lane end
      { x: 0.0, y: 0.05, z: 1.7, facing: Math.PI }, // plaza south strip
    ],
    bounds: { minX: -10.4, maxX: 10.4, minZ: -10.4, maxZ: 10.4, floorY: 0 },
    ambience: {
      background: 0xe8b07d,
      fog: 0xe8b07d,
      fogNear: 40,
      fogFar: 115,
      hemiIntensity: 1.0,
      sunIntensity: 1.5,
      sunColor: 0xffd9a8,
    },
  };
}
