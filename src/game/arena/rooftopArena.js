import * as THREE from 'https://esm.sh/three@0.170.0';
import { ARENA_CONFIG } from '../config.js';
import { createArenaKit } from './mapKit.js';

/**
 * Builds a low-poly, colorful Indian mohalla rooftop arena.
 * Returns { group, colliders, update(elapsedTime), dispose() }.
 * Collider descriptors use the exact same coordinates/sizes as the visual geometry
 * so Phase 2 Rapier physics can attach static bodies with zero drift.
 */
export function createRooftopArena() {
  const group = new THREE.Group();
  group.name = 'MohallaRooftopArena';

  const colliders = [];
  const swayingClothes = [];
  const geometries = [];
  const materials = [];

  const trackGeo = (g) => {
    geometries.push(g);
    return g;
  };
  const trackMat = (m) => {
    materials.push(m);
    return m;
  };

  const makeMat = (color, roughness = 0.88, metalness = 0.04, flatShading = true) =>
    trackMat(new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading }));

  const addBox = (parent, w, h, d, x, y, z, mat, opts = {}) => {
    const mesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = opts.castShadow ?? true;
    mesh.receiveShadow = opts.receiveShadow ?? true;
    if (opts.rotation) {
      mesh.rotation.set(opts.rotation[0], opts.rotation[1], opts.rotation[2]);
    }
    if (opts.name) mesh.name = opts.name;
    parent.add(mesh);
    if (opts.collider) {
      colliders.push({
        type: 'box',
        label: opts.name || 'arena_box',
        position: { x, y, z },
        size: { x: w, y: h, z: d },
      });
    }
    return mesh;
  };

  const { width, depth, deckThickness, parapetHeight, parapetThickness } = ARENA_CONFIG;
  const halfW = width / 2;
  const halfD = depth / 2;

  // Shared palette materials
  const matConcrete = makeMat(0xd6c7b2, 0.92, 0.02);
  const matTileLight = makeMat(0xcfbda6, 0.9, 0.02);
  const matTileDark = makeMat(0xc3ae94, 0.92, 0.02);
  const matBuildingWall = makeMat(0xefc28b, 0.92, 0.02);
  const matTrimRed = makeMat(0xc84b31, 0.82, 0.04);
  const matParapet = makeMat(0xe7d6c1, 0.88, 0.02);
  const matParapetCap = makeMat(0xc75c3c, 0.78, 0.05);
  const matHazardYellow = makeMat(0xf4b41a, 0.65, 0.05);
  const matHazardRed = makeMat(0xd93829, 0.65, 0.05);
  const matTankBlack = makeMat(0x23272e, 0.45, 0.18, false);
  const matTankPipe = makeMat(0xd9e1e6, 0.4, 0.12);
  const matPoleMetal = makeMat(0x4b5563, 0.5, 0.45);
  const matDishWhite = makeMat(0xeef2f5, 0.42, 0.15, false);
  const matWindowDark = makeMat(0x2d3a4b, 0.35, 0.25);
  const matPot = makeMat(0xb85a3a, 0.85, 0.02);
  const matPlant = makeMat(0x3a8f49, 0.82, 0.02);
  const matChalk = makeMat(0xfcf4e3, 0.9, 0.0);

  // 1. Main playable rooftop slab (top surface at y = 0)
  addBox(group, width, deckThickness, depth, 0, -deckThickness / 2, 0, matConcrete, {
    name: 'rooftop_deck',
    castShadow: false,
    receiveShadow: true,
    collider: true,
  });

  // Lower building body extending downward so edges feel high above the mohalla
  addBox(group, width - 0.16, 16, depth - 0.16, 0, -deckThickness - 8, 0, matBuildingWall, {
    name: 'main_building_body',
    castShadow: false,
    receiveShadow: false,
  });

  // Decorative projecting concrete cornices / awnings below roof edge
  addBox(group, width + 0.55, 0.32, depth + 0.55, 0, -deckThickness - 0.1, 0, matTrimRed, {
    name: 'roof_cornice',
    castShadow: false,
    receiveShadow: false,
  });

  // Windows on front and side walls of the player's building
  for (let row = 0; row < 2; row++) {
    const wy = -3.4 - row * 4.2;
    for (let i = -2; i <= 2; i++) {
      addBox(group, 1.35, 1.6, 0.18, i * 2.4, wy, halfD + 0.02, matWindowDark, {
        castShadow: false,
        receiveShadow: false,
      });
      // Little chajja shade over each window
      addBox(group, 1.75, 0.16, 0.52, i * 2.4, wy + 0.9, halfD + 0.22, matParapetCap, {
        castShadow: false,
        receiveShadow: false,
      });
    }
    for (let j = -1; j <= 1; j++) {
      addBox(group, 0.18, 1.5, 1.35, -halfW - 0.02, wy, j * 3.1, matWindowDark, {
        castShadow: false,
        receiveShadow: false,
      });
      addBox(group, 0.18, 1.5, 1.35, halfW + 0.02, wy, j * 3.1, matWindowDark, {
        castShadow: false,
        receiveShadow: false,
      });
    }
  }

  // 2. Subtle checkerboard concrete terrace tiles (visual only, flush at y = 0.01)
  const tileSize = 1.75;
  const cols = Math.floor((width - 0.8) / tileSize);
  const rows = Math.floor((depth - 0.8) / tileSize);
  const startX = -((cols - 1) * tileSize) / 2;
  const startZ = -((rows - 1) * tileSize) / 2;
  const tileGeo = trackGeo(new THREE.BoxGeometry(tileSize - 0.06, 0.02, tileSize - 0.06));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const tile = new THREE.Mesh(tileGeo, (r + c) % 2 === 0 ? matTileLight : matTileDark);
      tile.position.set(startX + c * tileSize, 0.01, startZ + r * tileSize);
      tile.receiveShadow = true;
      group.add(tile);
    }
  }

  // Playful center arena ring (subtle chalk/rangoli-inspired target circle)
  const outerRing = new THREE.Mesh(
    trackGeo(new THREE.RingGeometry(2.55, 2.82, 32)),
    matTrimRed
  );
  outerRing.rotation.x = -Math.PI / 2;
  outerRing.position.y = 0.025;
  outerRing.receiveShadow = true;
  group.add(outerRing);

  const innerRing = new THREE.Mesh(
    trackGeo(new THREE.RingGeometry(1.15, 1.32, 24)),
    matHazardYellow
  );
  innerRing.rotation.x = -Math.PI / 2;
  innerRing.position.y = 0.026;
  innerRing.receiveShadow = true;
  group.add(innerRing);

  const centerDot = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(0.38, 16)),
    matChalk
  );
  centerDot.rotation.x = -Math.PI / 2;
  centerDot.position.y = 0.027;
  centerDot.receiveShadow = true;
  group.add(centerDot);

  // 3. Hazard curb stripes along OPEN dangerous drop-off edges
  const addHazardStrip = (x, z, length, alongX) => {
    const segLen = 0.85;
    const count = Math.floor(length / segLen);
    const start = -((count - 1) * segLen) / 2;
    for (let i = 0; i < count; i++) {
      const mat = i % 2 === 0 ? matHazardYellow : matHazardRed;
      const w = alongX ? segLen - 0.02 : 0.34;
      const d = alongX ? 0.34 : segLen - 0.02;
      const sx = alongX ? x + start + i * segLen : x;
      const sz = alongX ? z : z + start + i * segLen;
      addBox(group, w, 0.06, d, sx, 0.03, sz, mat, {
        castShadow: false,
        receiveShadow: true,
      });
    }
  };

  // Front edge (entire front is open drop-off!)
  addHazardStrip(0, halfD - 0.18, width - 0.6, true);
  // Left open drop-off gap
  addHazardStrip(-halfW + 0.18, 1.2, 5.4, false);
  // Right open drop-off gap
  addHazardStrip(halfW - 0.18, 1.2, 5.4, false);
  // Back center open gap (between left & right parapets)
  addHazardStrip(0, -halfD + 0.18, 3.6, true);

  // 4. Partial parapet walls (leaving generous drop-off gaps for knockouts!)
  const addParapet = (w, d, x, z, name) => {
    addBox(group, w, parapetHeight, d, x, parapetHeight / 2, z, matParapet, {
      name,
      collider: true,
    });
    // Painted terracotta coping cap
    addBox(
      group,
      w + 0.1,
      0.12,
      d + 0.1,
      x,
      parapetHeight + 0.06,
      z,
      matParapetCap,
      { name: `${name}_cap` }
    );
  };

  // Back-left parapet
  addParapet(4.8, parapetThickness, -halfW + 2.4, -halfD + parapetThickness / 2, 'parapet_back_left');
  // Back-right parapet
  addParapet(4.8, parapetThickness, halfW - 2.4, -halfD + parapetThickness / 2, 'parapet_back_right');
  // Left-back side parapet
  addParapet(parapetThickness, 3.8, -halfW + parapetThickness / 2, -halfD + 1.9, 'parapet_left_back');
  // Right-back side parapet
  addParapet(parapetThickness, 3.8, halfW - parapetThickness / 2, -halfD + 1.9, 'parapet_right_back');
  // Small front corner bumper bollards (give visual depth & funny corner bumps)
  addParapet(0.9, 0.9, -halfW + 0.45, halfD - 0.45, 'corner_bollard_fl');
  addParapet(0.9, 0.9, halfW - 0.45, halfD - 0.45, 'corner_bollard_fr');

  // 5. Iconic Black Ribbed Water Tank (Sintex-style) on raised brick/concrete stand (back-left corner)
  const tankGroup = new THREE.Group();
  tankGroup.name = 'WaterTankAssembly';
  // Tank flush in the NW corner (blind-spot pass): at the old 1.55 offset
  // the corner pocket behind the tank was hidden from the default camera.
  const tx = -halfW + 1.15;
  const tz = -halfD + 1.15;

  // Raised concrete plinth
  addBox(group, 2.3, 0.58, 2.3, tx, 0.29, tz, matParapetCap, {
    name: 'tank_plinth',
    collider: true,
  });

  tankGroup.position.set(tx, 0.58, tz);
  const tankBody = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.92, 0.92, 2.05, 18)),
    matTankBlack
  );
  tankBody.position.y = 1.025;
  tankBody.castShadow = true;
  tankBody.receiveShadow = true;
  tankGroup.add(tankBody);

  // Horizontal ribs
  for (let i = 0; i < 4; i++) {
    const rib = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.93, 0.045, 6, 18)),
      matTankBlack
    );
    rib.rotation.x = Math.PI / 2;
    rib.position.y = 0.35 + i * 0.45;
    tankGroup.add(rib);
  }
  // Tank lid
  const lid = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.42, 0.46, 0.16, 12)),
    makeMat(0x3a404a, 0.5, 0.1)
  );
  lid.position.y = 2.1;
  lid.castShadow = true;
  tankGroup.add(lid);

  // PVC pipes running down from the tank
  const pipeV = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.06, 0.06, 1.45, 8)),
    matTankPipe
  );
  pipeV.position.set(0.98, 0.55, 0.2);
  pipeV.castShadow = true;
  tankGroup.add(pipeV);

  const pipeH = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.06, 0.06, 0.42, 8)),
    matTankPipe
  );
  pipeH.rotation.z = Math.PI / 2;
  pipeH.position.set(0.84, 1.24, 0.2);
  tankGroup.add(pipeH);

  group.add(tankGroup);

  // Register tank body as an approximate box collider for Phase 2
  colliders.push({
    type: 'box',
    label: 'water_tank_body',
    position: { x: tx, y: 1.6, z: tz },
    size: { x: 1.82, y: 2.05, z: 1.82 },
  });

  // 6. DTH Satellite Dish on back-right parapet
  const dishGroup = new THREE.Group();
  dishGroup.name = 'SatelliteDish';
  dishGroup.position.set(halfW - 1.15, parapetHeight + 0.1, -halfD + 0.35);

  const dishPole = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.065, 0.08, 1.65, 8)),
    matPoleMetal
  );
  dishPole.position.y = 0.825;
  dishPole.castShadow = true;
  dishGroup.add(dishPole);

  const dishHead = new THREE.Group();
  dishHead.position.set(0, 1.62, 0.05);
  dishHead.rotation.set(-0.55, -0.5, 0);

  const dishBowl = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.76, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.34)),
    matDishWhite
  );
  dishBowl.rotation.x = Math.PI;
  dishBowl.material.side = THREE.DoubleSide;
  dishBowl.castShadow = true;
  dishHead.add(dishBowl);

  const lnbArm = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 0.72, 6)),
    matPoleMetal
  );
  lnbArm.rotation.x = Math.PI / 2;
  lnbArm.position.set(0, -0.1, 0.34);
  dishHead.add(lnbArm);

  const lnbTip = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.11, 0.11, 0.16)),
    matHazardRed
  );
  lnbTip.position.set(0, -0.1, 0.68);
  dishHead.add(lnbTip);

  dishGroup.add(dishHead);
  group.add(dishGroup);

  // 7. Clothesline across back edge (high enough not to block the fighters)
  const polePositions = [
    [-halfW + 3.2, -halfD + 0.25],
    [halfW - 2.6, -halfD + 0.25],
  ];
  const lineHeight = 3.55;
  polePositions.forEach(([px, pz], idx) => {
    const pole = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.06, 0.075, lineHeight, 8)),
      matPoleMetal
    );
    pole.position.set(px, lineHeight / 2, pz);
    pole.castShadow = true;
    pole.name = `clothes_pole_${idx}`;
    group.add(pole);
  });

  // Rope curve
  const ropePoints = [];
  const ropeSegs = 12;
  const x0 = polePositions[0][0];
  const x1 = polePositions[1][0];
  const rz = polePositions[0][1];
  for (let i = 0; i <= ropeSegs; i++) {
    const t = i / ropeSegs;
    const x = THREE.MathUtils.lerp(x0, x1, t);
    const sag = Math.sin(t * Math.PI) * 0.36;
    ropePoints.push(new THREE.Vector3(x, lineHeight - 0.18 - sag, rz));
  }
  const ropeCurve = new THREE.CatmullRomCurve3(ropePoints);
  const rope = new THREE.Mesh(
    trackGeo(new THREE.TubeGeometry(ropeCurve, 18, 0.024, 5, false)),
    makeMat(0x6e543f, 0.9, 0.0)
  );
  group.add(rope);

  // Colorful hanging laundry items (kurtas, sarees, towels, lungis)
  const clothColors = [0xff4d6d, 0xffbe0b, 0x00bbf9, 0x06d6a0, 0xf15bb5, 0xff7b00];
  const clothCount = 6;
  for (let i = 0; i < clothCount; i++) {
    const t = (i + 0.7) / (clothCount + 0.4);
    const pt = ropeCurve.getPoint(t);
    const pivot = new THREE.Group();
    pivot.position.copy(pt);

    const w = 0.65 + (i % 3) * 0.18;
    const h = i % 2 === 0 ? 1.15 : 0.85;
    const cloth = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(w, h, 0.06)),
      makeMat(clothColors[i % clothColors.length], 0.92, 0.0)
    );
    cloth.position.y = -h / 2 - 0.03;
    cloth.castShadow = true;
    pivot.add(cloth);

    // Cute pegs on top
    const pegMat = makeMat(0x8d5524, 0.8, 0.0);
    const pegL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.06, 0.12, 0.09)), pegMat);
    pegL.position.set(-w * 0.3, -0.02, 0);
    const pegR = pegL.clone();
    pegR.position.x = w * 0.3;
    pivot.add(pegL, pegR);

    group.add(pivot);
    swayingClothes.push({ pivot, phase: i * 1.1, speed: 1.5 + (i % 3) * 0.25, amp: 0.09 + (i % 2) * 0.04 });
  }

  // Festive bunting / string light bulbs slightly higher along the same poles
  const bulbColors = [0xffe066, 0xff6b6b, 0x4ecdc4, 0xff9f1c];
  for (let i = 1; i <= 9; i++) {
    const t = i / 10;
    const x = THREE.MathUtils.lerp(x0, x1, t);
    const y = lineHeight - 0.04 - Math.sin(t * Math.PI) * 0.18;
    const bulb = new THREE.Mesh(
      trackGeo(new THREE.OctahedronGeometry(0.11, 0)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: bulbColors[i % bulbColors.length],
        })
      )
    );
    bulb.position.set(x, y, rz + 0.06);
    group.add(bulb);
  }

  // 8. Terracotta flower pots & small props tucked near corners
  const addPlantPot = (x, z, scale = 1) => {
    const potGroup = new THREE.Group();
    potGroup.position.set(x, 0, z);
    const pot = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.3 * scale, 0.22 * scale, 0.48 * scale, 9)),
      matPot
    );
    pot.position.y = 0.24 * scale;
    pot.castShadow = true;
    pot.receiveShadow = true;
    potGroup.add(pot);

    const bush = new THREE.Mesh(
      trackGeo(new THREE.DodecahedronGeometry(0.34 * scale, 0)),
      matPlant
    );
    bush.position.y = 0.64 * scale;
    bush.castShadow = true;
    potGroup.add(bush);

    group.add(potGroup);
  };
  addPlantPot(-halfW + 0.9, -halfD + 3.2, 1.0);
  addPlantPot(halfW - 0.95, -halfD + 1.5, 1.15);
  addPlantPot(halfW - 0.85, -halfD + 2.75, 0.82);

  // Classic bright blue plastic rooftop bucket near the water tank plinth
  const bucket = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.28, 0.22, 0.44, 10)),
    makeMat(0x1f8ac0, 0.48, 0.08)
  );
  bucket.position.set(tx + 1.55, 0.22, tz - 0.25);
  bucket.castShadow = true;
  group.add(bucket);

  // 10. MAP EXPANSION — upper Jaipur tier (additive; original deck above is untouched)
  // A second, taller rooftop sits behind (north of) the main deck: two upper roofs
  // split by a void gap, joined by a plank bridge, reached by the center staircase
  // through the original back-parapet gap. Outer upper edges are lethal ring-outs;
  // the south edges facing the main deck have breakable railings (knock someone
  // through one and they drop 3m onto the lower roof).
  const kit = createArenaKit({ group, colliders });
  const UPPER_Y = 3.0;
  const uz = -10.25; // upper tier center z (slabs span z[-14.5,-6])

  // West + east upper slabs (colliders = standing surfaces)
  kit.addBox(8.5, 1.2, 8.5, -2.75, UPPER_Y - 0.6, uz, kit.materials.concrete,
    { label: 'upper_slab_west', name: 'upper_slab_west', castShadow: false });
  kit.addBox(2.9, 1.2, 8.5, 5.55, UPPER_Y - 0.6, uz, kit.materials.concrete,
    { label: 'upper_slab_east', name: 'upper_slab_east', castShadow: false });
  // Building bodies dropping below the upper slabs (visual only, like the main building)
  kit.addBox(8.34, 17.8, 8.34, -2.75, -7.1, uz, kit.materials.buildingWarm, { castShadow: false, receiveShadow: false });
  kit.addBox(2.74, 17.8, 8.34, 5.55, -7.1, uz, kit.materials.buildingPink, { castShadow: false, receiveShadow: false });
  // Terracotta cornices under the upper slab edges
  kit.addBox(9.0, 0.3, 9.0, -2.75, UPPER_Y - 1.3, uz, kit.materials.trimRed, { castShadow: false });
  kit.addBox(3.4, 0.3, 9.0, 5.55, UPPER_Y - 1.3, uz, kit.materials.trimRed, { castShadow: false });
  // Windows on the upper buildings' south faces (visible backdrop from the main deck)
  for (let i = 0; i < 4; i++) {
    addBox(group, 1.1, 1.0, 0.1, -5.8 + i * 2.1, 0.9, -6.02, matWindowDark, { castShadow: false, receiveShadow: false });
    addBox(group, 1.1, 1.0, 0.1, -5.8 + i * 2.1, -1.6, -6.02, matWindowDark, { castShadow: false, receiveShadow: false });
  }

  // Center staircase: main deck -> west upper roof (through the original parapet gap)
  kit.addStairs({
    cx: 0, cz: -1.8, width: 2.0, steps: 10, rise: 0.3, tread: 0.42,
    yaw: Math.PI, baseY: 0, labelPrefix: 'main_stairs',
  });

  // Plank bridge across the void gap (x[1.5,4.1]) at z=-8, with rope rails.
  // The middle plank is breakable: lingering on it (or a hard impact) drops you in the gap.
  for (let i = 0; i < 5; i++) {
    const px = 1.76 + i * 0.56;
    if (i === 2) {
      kit.addBreakablePlank({ cx: px, cz: -8, cy: UPPER_Y + 0.045, w: 0.52, d: 1.5 });
    } else {
      kit.addBox(0.52, 0.09, 1.5, px, UPPER_Y + 0.045, -8,
        i % 2 === 0 ? kit.materials.wood : kit.materials.woodDark,
        { label: `bridge_plank_${i}`, name: `bridge_plank_${i}` });
    }
  }
  [-8.55, -7.45].forEach((bz) => {
    kit.addBox(2.9, 0.14, 0.12, 2.8, UPPER_Y - 0.12, bz, kit.materials.woodDark, {});
    const rope = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.035, 0.035, 2.7, 6)),
      makeMat(0x6e543f, 0.9, 0.0)
    );
    rope.rotation.z = Math.PI / 2;
    rope.position.set(2.8, UPPER_Y + 0.95, bz);
    group.add(rope);
  });
  [[1.58, -8.68], [1.58, -7.32], [4.02, -8.68], [4.02, -7.32]].forEach(([px, pz]) => {
    const post = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.05, 0.06, 1.0, 6)), makeMat(0x6e543f, 0.9, 0.0));
    post.position.set(px, UPPER_Y + 0.5, pz);
    post.castShadow = true;
    group.add(post);
  });

  // Breakable railings: upper south edges + the two gap edges (bridge/stair openings left clear)
  const railZ = -6.18;
  [-6.125, -4.775, -3.425, -2.075].forEach((x) =>
    kit.addBreakableRailing({ cx: x, cz: railZ, baseY: UPPER_Y, length: 1.35, yaw: 0 }));
  [4.775, 6.125].forEach((x) =>
    kit.addBreakableRailing({ cx: x, cz: railZ, baseY: UPPER_Y, length: 1.35, yaw: 0 }));
  [-13.3, -11.95, -10.6, -9.25].forEach((z) =>
    kit.addBreakableRailing({ cx: 1.32, cz: z, baseY: UPPER_Y, length: 1.35, yaw: Math.PI / 2 }));
  [-13.3, -11.95, -10.6, -9.25].forEach((z) =>
    kit.addBreakableRailing({ cx: 4.28, cz: z, baseY: UPPER_Y, length: 1.35, yaw: Math.PI / 2 }));

  // Lethal open edges of the upper tier (hazard stripes, no railing)
  kit.addHazardStrip({ x: -2.75, z: -14.32, length: 8.0, alongX: true, y: UPPER_Y + 0.03 });
  kit.addHazardStrip({ x: 5.55, z: -14.32, length: 2.6, alongX: true, y: UPPER_Y + 0.03 });
  kit.addHazardStrip({ x: -6.82, z: uz, length: 8.0, alongX: false, y: UPPER_Y + 0.03 });
  kit.addHazardStrip({ x: 6.82, z: uz, length: 8.0, alongX: false, y: UPPER_Y + 0.03 });

  // Corner bollards on the upper tier (collidable cover at the outer corners)
  kit.addBox(0.9, 0.72, 0.9, -6.55, UPPER_Y + 0.36, -13.95, kit.materials.concrete, { label: 'upper_bollard_nw' });
  kit.addBox(0.9, 0.72, 0.9, 6.55, UPPER_Y + 0.36, -13.95, kit.materials.concrete, { label: 'upper_bollard_ne' });
  kit.addBox(0.9, 0.72, 0.9, -6.55, UPPER_Y + 0.36, -6.45, kit.materials.concrete, { label: 'upper_bollard_sw' });
  kit.addBox(0.9, 0.72, 0.9, 6.55, UPPER_Y + 0.36, -6.45, kit.materials.concrete, { label: 'upper_bollard_se' });

  // Upper-tier clutter & obstacles: tank #2, AC units, dish #2, low divider wall, pots
  kit.addWaterTank({ x: -5.5, z: -12.6, baseY: UPPER_Y, label: 'upper_tank' });
  kit.addACUnit({ x: -4.2, z: -8.6, baseY: UPPER_Y, yaw: 0, label: 'upper_ac_west' });
  kit.addACUnit({ x: 6.1, z: -11.5, baseY: UPPER_Y, yaw: Math.PI / 2, label: 'upper_ac_east' });
  kit.addDish({ x: 0.6, z: -13.6, baseY: UPPER_Y, yaw: -0.6, label: 'upper_dish' });
  kit.addBox(3.0, 0.55, 0.3, -3.5, UPPER_Y + 0.275, -11.0, kit.materials.terracotta, { label: 'upper_divider' });
  kit.addPlantPot({ x: -6.3, z: -7.2, baseY: UPPER_Y, scale: 1.1 });
  kit.addPlantPot({ x: 6.3, z: -7.0, baseY: UPPER_Y, scale: 0.9 });

  // Pushable crates (dynamic bodies attached once physics exists)
  kit.addCrate({ x: -4.9, y: 0.36, z: 3.4, size: 0.72, rotY: 0.4 });
  kit.addCrate({ x: -6.1, y: 0.36, z: -1.6, size: 0.72, rotY: -0.2 });
  kit.addCrate({ x: 5.3, y: UPPER_Y + 0.36, z: -8.9, size: 0.72, rotY: 0.15 });

  // 11. ENVIRONMENTAL PHYSICS (increment 2) — rollable barrels, a loose water
  // tank, fragile pots, a swinging sign, and a hanging swing-platform.
  // All are dynamic Rapier props registered in the kit and restored on reset.

  // Rollable barrels: one on the main deck east, one red on the upper west roof
  kit.addBarrel({ x: 6.35, y: 0.45, z: -0.6 });
  kit.addBarrel({ x: -1.6, y: UPPER_Y + 0.45, z: -13.3, color: 'red' });

  // Loose heavy water tank on the main deck west — a slow, rolling wall
  kit.addLooseTank({ x: -5.9, y: 0.75, z: 1.9 });

  // Fragile terracotta pots (shatter on hard fighter impacts, survive gentle shoves)
  kit.addFragilePot({ x: 5.7, y: 0.25, z: 4.7 });
  kit.addFragilePot({ x: -0.9, y: UPPER_Y + 0.25, z: -7.0 });

  // Swinging bazaar sign over the east main deck — walk under it, jump into it,
  // punch it swinging, or get bonked by it on the way past
  kit.addHangingSign({ cx: 5.0, cz: 1.8, baseY: 0, anchorY: 3.3, width: 2.0, height: 0.8, chainLen: 0.55, label: 'main_sign' });

  // Hanging swing-platform off the upper east roof's south face (brackets reach
  // south from the face; the deck hangs over the main roof's back-right corner,
  // clear of the satellite dish on the parapet below-right of it)
  [4.4 - 1.02, 4.4 + 1.02].forEach((bx) => {
    kit.addBox(0.09, 0.09, 0.75, bx, UPPER_Y + 0.08, -5.65, kit.materials.chain, { castShadow: false });
  });
  kit.addHangingPlatform({ cx: 4.4, cz: -5.3, anchorY: UPPER_Y + 0.05, chainLen: 1.35, width: 2.4, depth: 1.1, label: 'east_swing_platform' });

  // 9. Colorful Background Mohalla Skyline
  const skylineGroup = new THREE.Group();
  skylineGroup.name = 'MohallaSkyline';
  const bldgColors = [
    0xf4a261, // terracotta orange
    0xe9c46a, // turmeric yellow
    0x7ec4b8, // pastel mint
    0xe76f92, // rani pink
    0x8ecae6, // sky blue
    0xf2b880, // warm peach
    0xb8d88d, // lime wash
    0xf5e6cc, // cream plaster
  ];

  // Deterministic ring of buildings around the rooftop
  const bldgDefs = [
    { x: -20, z: -18, w: 9, d: 8, h: 20, topOffset: 1.5 },
    { x: -9, z: -22, w: 8.5, d: 9, h: 24, topOffset: 3.5 },
    { x: 2, z: -24, w: 10, d: 8, h: 19, topOffset: 0.2 },
    { x: 13, z: -21, w: 8, d: 8.5, h: 25, topOffset: 4.5 },
    { x: 23, z: -16, w: 9.5, d: 9, h: 21, topOffset: 1.8 },
    { x: -24, z: -6, w: 8, d: 9.5, h: 22, topOffset: 2.2 },
    { x: -23, z: 6, w: 8.5, d: 8, h: 18, topOffset: -1.4 },
    { x: -18, z: 18, w: 9, d: 8.5, h: 16, topOffset: -3.2 },
    { x: 24, z: -3, w: 8.5, d: 9, h: 23, topOffset: 2.8 },
    { x: 22, z: 9, w: 9, d: 8, h: 17, topOffset: -2.0 },
    { x: 17, z: 20, w: 8.5, d: 8.5, h: 15, topOffset: -4.0 },
    { x: -4, z: 24, w: 11, d: 7.5, h: 14, topOffset: -4.8 },
    { x: 7, z: 24, w: 9, d: 7.5, h: 13.5, topOffset: -5.2 },
    // Far back layer for rich depth
    { x: -16, z: -36, w: 12, d: 10, h: 30, topOffset: 7.5 },
    { x: -2, z: -38, w: 11, d: 10, h: 28, topOffset: 5.5 },
    { x: 12, z: -37, w: 13, d: 10, h: 31, topOffset: 8.5 },
    { x: 28, z: -32, w: 11, d: 9, h: 27, topOffset: 5.0 },
    { x: -33, z: -20, w: 10, d: 11, h: 26, topOffset: 4.5 },
    { x: 34, z: -18, w: 11, d: 10, h: 26, topOffset: 4.2 },
  ];

  bldgDefs.forEach((b, idx) => {
    const wallMat = makeMat(bldgColors[idx % bldgColors.length], 0.94, 0.0);
    const roofY = b.topOffset;
    const centerY = roofY - b.h / 2;

    const bldg = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(b.w, b.h, b.d)), wallMat);
    bldg.position.set(b.x, centerY, b.z);
    bldg.receiveShadow = false;
    bldg.castShadow = false;
    skylineGroup.add(bldg);

    // Roof rim parapet
    const cap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(b.w + 0.35, 0.5, b.d + 0.35)),
      makeMat(0xd4b99d, 0.9, 0.0)
    );
    cap.position.set(b.x, roofY + 0.25, b.z);
    skylineGroup.add(cap);

    // Window dots facing inward roughly on front/back
    const winFaceZ = b.z < 0 ? b.z + b.d / 2 + 0.06 : b.z - b.d / 2 - 0.06;
    const winCols = Math.max(2, Math.floor(b.w / 2.6));
    const winRows = 3;
    const winGeo = trackGeo(new THREE.BoxGeometry(0.95, 1.15, 0.1));
    for (let r = 0; r < winRows; r++) {
      for (let c = 0; c < winCols; c++) {
        const wx = b.x - ((winCols - 1) * 2.1) / 2 + c * 2.1;
        const wy = roofY - 2.0 - r * 3.0;
        const win = new THREE.Mesh(winGeo, matWindowDark);
        win.position.set(wx, wy, winFaceZ);
        skylineGroup.add(win);
      }
    }

    // Occasional distant water tank on building roofs
    if (idx % 3 === 0) {
      const miniTank = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.65, 0.65, 1.35, 10)),
        matTankBlack
      );
      miniTank.position.set(b.x + (idx % 2 === 0 ? 1.8 : -1.8), roofY + 1.15, b.z);
      skylineGroup.add(miniTank);
    }
  });

  group.add(skylineGroup);

  // Subtle ambient warm ground plane far below so looking over the edge feels dizzying
  const street = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(180, 180)),
    makeMat(0x524640, 1.0, 0.0)
  );
  street.rotation.x = -Math.PI / 2;
  street.position.y = -17;
  group.add(street);

  function update(elapsed) {
    kit.update(elapsed);
    for (let i = 0; i < swayingClothes.length; i++) {
      const c = swayingClothes[i];
      c.pivot.rotation.x = Math.sin(elapsed * c.speed + c.phase) * c.amp;
      c.pivot.rotation.z = Math.cos(elapsed * c.speed * 0.7 + c.phase) * (c.amp * 0.35);
    }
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
    // Map-expansion hooks (see mapKit.js): dynamic props, breakable railings
    attachDynamicProps: (pw) => kit.attachPhysics(pw),
    updateBreakables: (dynamics, now = 0) => kit.checkBreakables(dynamics, now),
    resetInteractives: () => kit.resetInteractives(),
    breakables: kit.breakables,
    props: kit.props,
    shards: kit.shards,
  };
}
