import * as THREE from 'https://esm.sh/three@0.170.0';
import { CHARACTER_CONFIGS } from './characterConfig.js';
import { ARENA_CONFIG } from '../config.js';

/**
 * Reusable procedural character factory.
 * Builds articulated low-poly fighters with oversized goofy heads and distinct named
 * limb groups ready for 1:1 Rapier.js rigid-body binding in Phase 2.
 */
export function createCharacter(characterId, options = {}) {
  const config = CHARACTER_CONFIGS[characterId];
  if (!config) {
    throw new Error(`Unknown character id: ${characterId}`);
  }

  const scale = options.scale ?? ARENA_CONFIG.characterScale ?? 1.0;
  const p = config.proportions;
  const pal = {
    ...config.palette,
    ...(options.paletteOverride || {}),
  };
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
  const makeMat = (color, roughness = 0.72, metalness = 0.05, flatShading = true) =>
    trackMat(new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading }));

  const matSkin = makeMat(pal.skin, 0.74, 0.02, false);
  const matHair = makeMat(pal.hair, 0.82, 0.04, false);
  const matWhite = makeMat(0xffffff, 0.55, 0.0, false);
  const matBlack = makeMat(0x141418, 0.45, 0.15, false);
  // P1 unified red rubber body material (smooth, not flat-shaded)
  const matBodyRed = characterId === 'filmy_hero' ? makeMat(pal.jacket, 0.55, 0.02, false) : null;

  const root = new THREE.Group();
  root.name = `Character_${config.id}`;

  const parts = {};

  // ---- HIPS ----
  const hips = new THREE.Group();
  hips.name = 'hips';
  hips.position.set(0, p.hipsY, 0);
  root.add(hips);
  parts.hips = hips;

  const hipMesh = characterId === 'filmy_hero'
    ? new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.42, 14, 10)), matBodyRed)
    : new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(p.torsoWidth * 0.78, 0.28, p.torsoDepth * 0.82)),
        makeMat(pal.pants, 0.86, 0.02)
      );
  if (characterId === 'filmy_hero') hipMesh.scale.set(0.92, 0.62, 0.78);
  hipMesh.castShadow = true;
  hipMesh.receiveShadow = true;
  hips.add(hipMesh);

  // ---- TORSO ----
  const torso = new THREE.Group();
  torso.name = 'torso';
  torso.position.set(0, 0.16, 0);
  hips.add(torso);
  parts.torso = torso;

  if (characterId === 'filmy_hero') {
    // Unified soft RED rubber body (Route A): one big smooth pear mass that
    // swallows the hips top — no clothing, seams, collar or belt details.
    const belly = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.58, 20, 16)), matBodyRed);
    belly.scale.set(0.90, 1.20, 0.76);
    belly.position.y = p.torsoHeight * 0.30;
    belly.castShadow = true;
    belly.receiveShadow = true;
    torso.add(belly);
  } else {
    // GYM ANNA: big goofy barrel-chest V-taper torso with bright vest
    const matVest = makeMat(pal.vest, 0.78, 0.02);
    const matVestStripe = makeMat(pal.vestStripe, 0.78, 0.04);

    // Upper broad chest (tapered cylinder gives awesome V-taper!)
    const chest = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(p.torsoWidth * 0.56, p.torsoWidth * 0.38, p.torsoHeight, 8)),
      matVest
    );
    chest.position.y = p.torsoHeight / 2;
    chest.scale.set(1.08, 1, 0.72);
    chest.castShadow = true;
    chest.receiveShadow = true;
    torso.add(chest);

    // Bold horizontal athletic stripe
    const stripe = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(p.torsoWidth * 0.5, p.torsoWidth * 0.45, 0.18, 8)),
      matVestStripe
    );
    stripe.position.y = p.torsoHeight * 0.6;
    stripe.scale.set(1.1, 1, 0.75);
    torso.add(stripe);

    // Exposed muscular shoulders/neck skin tops
    const trap = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.28, 10, 8)),
      matSkin
    );
    trap.scale.set(1.5, 0.65, 0.85);
    trap.position.y = p.torsoHeight - 0.02;
    torso.add(trap);
  }

  // ---- HEAD (Oversized for peak goofy meme silhouette!) ----
  const head = new THREE.Group();
  head.name = 'head';
  head.position.set(0, p.torsoHeight + p.headRadius * 0.86, 0.04);
  torso.add(head);
  parts.head = head;

  const skull = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(p.headRadius, 24, 18)),
    matSkin
  );
  skull.scale.set(1.0, 1.06, 0.96);
  skull.castShadow = true;
  skull.receiveShadow = true;
  head.add(skull);

  // Ears
  const earGeo = trackGeo(new THREE.SphereGeometry(0.11, 8, 8));
  const earL = new THREE.Mesh(earGeo, matSkin);
  earL.position.set(-p.headRadius * 0.98, 0.02, -0.02);
  const earR = earL.clone();
  earR.position.x = p.headRadius * 0.98;
  head.add(earL, earR);

  // Goofy big nose
  const nose = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.1, 8, 8)),
    matSkin
  );
  nose.scale.set(0.9, 1.1, 1.25);
  nose.position.set(0, -0.04, p.headRadius * 0.92);
  head.add(nose);

  // Optional photo-face patch (creator-supplied reference textures), applied
  // only when the roster entry passes options.faceTexture for that slot.
  const addFacePatch = () => {
    const matFace = trackMat(new THREE.MeshStandardMaterial({
      transparent: true, roughness: 0.62, metalness: 0.02, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2,
    }));
    new THREE.TextureLoader().load(options.faceTexture, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      tex.wrapS = THREE.RepeatWrapping;
      tex.repeat.x = -1; // un-mirror sphere-patch UVs so the photo reads correctly
      matFace.map = tex;
      matFace.needsUpdate = true;
    });
    const phiLen = 2.25;
    const facePatch = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(p.headRadius * 1.03, 28, 22,
        Math.PI / 2 - phiLen / 2, phiLen, 0.58, 2.15)),
      matFace
    );
    facePatch.scale.copy(skull.scale);
    head.add(facePatch);
  };

  // Swept-back hair (photo colour): intersecting volume spheres give a
  // curved natural hairline instead of a cap-shell edge. The front-tuft
  // tint is per-slot (options.hairLight) — white for Chai Wala, dark for PATHAAN.
  const addSweptHair = () => {
    const matHairLight = makeMat(options.hairLight ?? 0x74503c, 0.85, 0.02, false);
    const hairMain = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(p.headRadius * 1.0, 36, 26)), matHair);
    hairMain.scale.set(1.10, 0.90, 1.06);
    hairMain.position.set(0, p.headRadius * 0.32, -p.headRadius * 0.20);
    hairMain.castShadow = true;
    head.add(hairMain);

    const hairFront = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(p.headRadius * 0.72, 28, 20)), matHairLight);
    hairFront.scale.set(1.25, 0.62, 0.95);
    hairFront.position.set(-p.headRadius * 0.08, p.headRadius * 0.78, p.headRadius * 0.10);
    hairFront.rotation.x = -0.25;
    hairFront.castShadow = true;
    head.add(hairFront);

    [-1, 1].forEach((sign) => {
      const sideburn = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.06, 0.20, 0.11)), matHair);
      sideburn.position.set(sign * p.headRadius * 0.93, -p.headRadius * 0.05, p.headRadius * 0.28);
      sideburn.rotation.set(0, -sign * 0.5, sign * 0.08);
      head.add(sideburn);
    });
  };

  // White Gandhi cap (photo headwear): truncated cone seated on the skull,
  // wider at the base than the skull cross-section there so it reads as a
  // cap worn over grey side hair.
  const addGandhiCap = () => {
    const matCap = makeMat(0xf5f2ea, 0.9, 0.0, false);
    const cap = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(p.headRadius * 0.58, p.headRadius * 0.95, p.headRadius * 0.58, 20)),
      matCap
    );
    cap.scale.set(1, 1, 0.92);
    cap.position.set(0, p.headRadius * 0.86, -p.headRadius * 0.04);
    cap.rotation.x = -0.07;
    cap.castShadow = true;
    head.add(cap);
    // Grey side hair peeking under the cap, as in the photo.
    [-1, 1].forEach((sign) => {
      const sideTuft = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.07, 0.26, 0.13)), matHair);
      sideTuft.position.set(sign * p.headRadius * 0.94, -p.headRadius * 0.08, p.headRadius * 0.18);
      sideTuft.rotation.set(0.08, -sign * 0.45, sign * 0.06);
      head.add(sideTuft);
    });
  };

  // Detailed modeled face: procedural geometry likeness (eyes, brows, nose
  // bridge, beard/stubble shell, mustache, mouth, glasses) built per slot
  // from options.modeledFace — no photo texture involved.
  const addModeledFace = () => {
    const spec = options.modeledFace || {};
    const R = p.headRadius;
    const matSkinFace = trackMat(new THREE.MeshPhysicalMaterial({
      color: pal.skin, roughness: 0.58, metalness: 0.0,
      sheen: 0.3, sheenRoughness: 0.65, sheenColor: new THREE.Color(0xffd9b0),
      side: THREE.DoubleSide,
    }));
    const matBrow = makeMat(spec.browColor ?? pal.hair, 0.85, 0.02, false);
    const matIris = makeMat(spec.eyeColor ?? 0x3a2a1c, 0.35, 0.05, false);
    const matPupil = makeMat(spec.pupilColor ?? 0x181008, 0.3, 0.05, false);
    const matMouthLine = makeMat(spec.mouthColor ?? 0x6e3529, 0.6, 0.02, false);
    const matLip = makeMat(spec.lipColor ?? 0xae6a56, 0.48, 0.02, false);
    const matNostril = makeMat(0x241612, 0.9, 0.0, false);
    const matInnerEar = makeMat(new THREE.Color(pal.skin).multiplyScalar(0.78).getHex(), 0.7, 0.02, false);
    let matBeard = null;
    if (spec.beardColor) matBeard = makeMat(spec.beardColor, 0.95, 0.0, false);

    // Deterministic RNG for strand placement (consistent faces per load)
    let seedState = (spec.seed ?? 7) >>> 0;
    const rng = () => { seedState |= 0; seedState = (seedState + 0x6D2B79F5) | 0; let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

    // Instanced hair/beard/brow strands: one draw call per system
    const strandGeo = trackGeo(new THREE.SphereGeometry(1, 10, 8));
    const makeTufts = (placements, mat) => {
      if (!placements.length) return;
      const inst = new THREE.InstancedMesh(strandGeo, mat, placements.length);
      const m4 = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const up = new THREE.Vector3(0, 1, 0);
      placements.forEach((pl, i) => {
        q.setFromUnitVectors(up, pl.dir.clone().normalize());
        m4.compose(pl.pos, q, new THREE.Vector3(pl.wid, pl.len, pl.wid));
        inst.setMatrixAt(i, m4);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = false;
      head.add(inst);
    };

    // ---- Sculpted high-poly head: analytic deformations of a dense sphere
    // (jaw taper, cheekbones, brow ridge, eye-socket dents, chin) ----
    const sculptHead = () => {
      const geo = trackGeo(new THREE.SphereGeometry(R, 56, 40));
      const pos = geo.attributes.position;
      const v = new THREE.Vector3();
      const dirs = [
        [0, 0.36, 0.93, 0.028, 0.10],                       // brow ridge
        [0, -0.78, 0.55, spec.chin ?? 0.045, 0.10],         // chin
      ];
      [-1, 1].forEach((sg) => {
        dirs.push([sg * 0.34, 0.16, 0.92, -0.06, 0.055]);   // eye sockets (dents)
        dirs.push([sg * 0.68, 0.0, 0.66, spec.cheek ?? 0.04, 0.10]); // cheekbones
        dirs.push([sg * 0.85, -0.35, 0.35, 0.018, 0.12]);   // jaw angles
      });
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).multiplyScalar(1 / R);
        let f2 = 1;
        for (const d of dirs) {
          const dot = v.x * d[0] + v.y * d[1] + v.z * d[2];
          f2 += d[3] * Math.exp(-Math.max(0, 1 - dot) / d[4]);
        }
        const jawT = sstep(0.15, -0.85, v.y) * (spec.jawTaper ?? 0.28);
        pos.setXYZ(i,
          v.x * R * f2 * (1 - jawT) * 0.94,
          v.y * R * f2 * 1.08,
          v.z * R * f2 * (1 - jawT * 0.55) * 0.98);
      }
      geo.computeVertexNormals();
      return geo;
    };
    skull.geometry = sculptHead();
    skull.scale.set(1, 1, 1);

    // ---- Ears: high-poly shells with a darker inner-ear inset ----
    const earGeoHi = trackGeo(new THREE.SphereGeometry(R * 0.21, 22, 16));
    earL.geometry = earGeoHi;
    earR.geometry = earGeoHi;
    [earL, earR].forEach((ear, idx) => {
      const sg = idx === 0 ? -1 : 1;
      ear.scale.set(0.5, 1.05, 0.78);
      ear.position.set(sg * R * 0.9, -R * 0.02, -R * 0.02);
      const inner = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(R * 0.1, 14, 10)), matInnerEar);
      inner.scale.set(0.35, 0.75, 0.55);
      inner.position.set(sg * R * 0.97, R * 0.0, R * 0.05);
      head.add(inner);
    });

    // ---- Eyes: inset eyeballs (white/iris/pupil/highlight) + upper/lower lids ----
    const eyeGeoM = trackGeo(new THREE.SphereGeometry(R * 0.14, 28, 20));
    const irisGeoM = trackGeo(new THREE.SphereGeometry(R * 0.072, 22, 16));
    const pupilGeoM = trackGeo(new THREE.SphereGeometry(R * 0.038, 16, 12));
    const hiGeoM = trackGeo(new THREE.SphereGeometry(R * 0.02, 8, 8));
    const lidUpGeo = trackGeo(new THREE.SphereGeometry(R * 0.148, 26, 18, 0, Math.PI * 2, 0, 1.5));
    const lidLoGeo = trackGeo(new THREE.SphereGeometry(R * 0.146, 26, 10, 0, Math.PI * 2, 2.15, 0.75));
    [-1, 1].forEach((sign) => {
      const ex = sign * R * 0.36;
      const ey = R * 0.16;
      const eye = new THREE.Mesh(eyeGeoM, matWhite);
      eye.scale.set(1, 0.88, 0.62);
      eye.position.set(ex, ey, R * 0.81);
      const iris = new THREE.Mesh(irisGeoM, matIris);
      iris.scale.set(1, 1, 0.38);
      iris.position.set(ex, ey, R * 0.9);
      const pupil = new THREE.Mesh(pupilGeoM, matPupil);
      pupil.scale.set(1, 1, 0.45);
      pupil.position.set(ex, ey, R * 0.932);
      const hi = new THREE.Mesh(hiGeoM, matWhite);
      hi.position.set(ex + R * 0.028, ey + R * 0.045, R * 0.95);
      const lidUp = new THREE.Mesh(lidUpGeo, matSkinFace);
      lidUp.scale.set(1.04, 0.95, 0.64);
      lidUp.position.set(ex, ey + R * 0.012, R * 0.812);
      lidUp.rotation.x = -0.5;
      const lidLo = new THREE.Mesh(lidLoGeo, matSkinFace);
      lidLo.scale.set(1.04, 0.95, 0.64);
      lidLo.position.set(ex, ey, R * 0.812);
      lidLo.rotation.x = -0.4;
      head.add(eye, iris, pupil, hi, lidUp, lidLo);
    });

    // ---- Brows: soft base volume + individual strand tufts along the arc ----
    {
      const browAngle = spec.browAngle ?? 0.22;
      const browGeoM = trackGeo(new THREE.SphereGeometry(R * 0.2, 20, 14));
      const strandPl = [];
      [-1, 1].forEach((sign) => {
        const brow = new THREE.Mesh(browGeoM, matBrow);
        brow.scale.set(1.5, 0.4, 0.5);
        brow.position.set(sign * R * 0.37, R * 0.41, R * 0.88);
        brow.rotation.set(0, -sign * 0.25, sign * browAngle);
        head.add(brow);
        for (let i = 0; i < 17; i++) {
          const t = (i / 16) * 2 - 1; // -1 inner .. +1 outer
          const bx = sign * R * (0.38 + 0.2 * t);
          const by = R * 0.425 + (1 - t * t) * R * 0.04 - (1 - t) * 0.5 * browAngle * R * 0.12;
          const bz = R * 0.98 * Math.sqrt(Math.max(0.05, 1 - Math.pow(bx / (0.94 * R), 2) - Math.pow(by / (1.08 * R), 2))) + R * 0.015;
          const bdir = new THREE.Vector3(sign * (0.45 + 0.35 * t), 0.32, 0.22).normalize();
          const blen = R * 0.055 * (0.8 + rng() * 0.5);
          strandPl.push({
            pos: new THREE.Vector3(bx, by, bz).add(bdir.clone().multiplyScalar(blen * 0.2)),
            dir: bdir,
            len: blen,
            wid: R * 0.018,
          });
        }
      });
      makeTufts(strandPl, matBrow);
    }

    // ---- Nose: lathe-turned profile (bridge, tip, base) + nostril wings/inlets ----
    {
      nose.visible = false;
      const profile = [[0.015, 0.34], [0.09, 0.3], [0.115, 0.2], [0.13, 0.08], [0.145, -0.04],
        [0.175, -0.15], [0.205, -0.22], [0.19, -0.28], [0.12, -0.315], [0.015, -0.32]]
        .map(([r, y]) => new THREE.Vector2(r * R, y * R));
      const noseMesh = new THREE.Mesh(trackGeo(new THREE.LatheGeometry(profile, 30)), matSkinFace);
      noseMesh.scale.set(1.28, 1, 0.9);
      noseMesh.position.set(0, -R * 0.04, R * 0.88);
      noseMesh.rotation.x = 0.1;
      noseMesh.castShadow = true;
      head.add(noseMesh);
      [-1, 1].forEach((sign) => {
        const wing = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(R * 0.1, 18, 14)), matSkinFace);
        wing.scale.set(1.15, 0.65, 0.7);
        wing.position.set(sign * R * 0.14, -R * 0.3, R * 0.9);
        head.add(wing);
        const nostril = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(R * 0.04, 12, 10)), matNostril);
        nostril.scale.set(1.35, 0.5, 0.55);
        nostril.position.set(sign * R * 0.085, -R * 0.345, R * 0.98);
        head.add(nostril);
      });
    }

    // ---- Beard / stubble: high-poly shells + instanced strand layer ----
    if (spec.beard === 'full' && matBeard) {
      const beardShell = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(R * 1.07, 44, 30, 0, Math.PI * 2, 1.82, 1.32)),
        matBeard
      );
      beardShell.position.set(0, -R * 0.06, R * 0.045);
      beardShell.castShadow = true;
      head.add(beardShell);
      const chin = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(R * 0.66, 24, 18)), matBeard);
      chin.scale.set(1.02, 1.25, 0.82);
      chin.position.set(0, -R * 0.72, R * 0.42);
      chin.castShadow = true;
      head.add(chin);
      [-1, 1].forEach((sign) => {
        const jaw = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(R * 0.34, 18, 14)), matBeard);
        jaw.scale.set(0.7, 1.15, 0.7);
        jaw.position.set(sign * R * 0.62, -R * 0.38, R * 0.55);
        head.add(jaw);
      });
      const strandPl = [];
      for (let i = 0; i < 135; i++) {
        const az = (rng() * 2 - 1) * 1.25;
        const phi = 1.8 + rng() * 1.05;
        const dir = new THREE.Vector3(Math.sin(phi) * Math.sin(az), Math.cos(phi), Math.sin(phi) * Math.cos(az));
        const root = dir.clone().multiplyScalar(R * 1.08).add(new THREE.Vector3(0, -R * 0.06, R * 0.045));
        const sdir = dir.clone().multiplyScalar(0.3).add(new THREE.Vector3(0, -1, 0.22)).normalize();
        const chinF = Math.exp(-(az * az) / 0.35) * sstep(2.0, 2.7, phi);
        const len = R * 0.2 * (0.7 + 0.8 * chinF) * (0.8 + rng() * 0.4);
        strandPl.push({ pos: root.add(sdir.clone().multiplyScalar(len * 0.18)), dir: sdir, len, wid: R * 0.042 });
      }
      makeTufts(strandPl, matBeard);
    } else if (spec.beard === 'stubble' && matBeard) {
      const stub = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(R * 1.035, 44, 30, 0, Math.PI * 2, 1.92, 1.22)),
        matBeard
      );
      stub.position.set(0, -R * 0.02, R * 0.02);
      head.add(stub);
      const fuller = !!spec.soulPatch;
      const strandPl = [];
      const count = fuller ? 170 : 140;
      for (let i = 0; i < count; i++) {
        const az = (rng() * 2 - 1) * 1.35;
        const phi = 1.95 + rng() * 0.95;
        const dir = new THREE.Vector3(Math.sin(phi) * Math.sin(az), Math.cos(phi), Math.sin(phi) * Math.cos(az));
        const root = dir.clone().multiplyScalar(R * 1.045).add(new THREE.Vector3(0, -R * 0.02, R * 0.02));
        const sdir = dir.clone().multiplyScalar(0.85).add(new THREE.Vector3(0, -0.35, 0.1)).normalize();
        const len = (fuller ? R * 0.1 : R * 0.065) * (0.75 + rng() * 0.5);
        strandPl.push({ pos: root.add(sdir.clone().multiplyScalar(len * 0.12)), dir: sdir, len, wid: R * 0.02 });
      }
      makeTufts(strandPl, matBeard);
    }

    // ---- Mouth area: skin muzzle through full beards; layered lips ----
    const mouthY = spec.mouthY ?? -R * 0.5;
    const mouthZ = R * (spec.beard === 'full' ? 1.05 : 0.99);
    if (spec.beard === 'full') {
      const muzzle = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(R * 0.44, 28, 20)), matSkinFace);
      muzzle.scale.set(1.05, 0.72, 0.62);
      muzzle.position.set(0, mouthY + R * 0.02, R * 0.8);
      head.add(muzzle);
    }
    if (spec.mouthStyle === 'flat') {
      const upperLip = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(R * 0.17, 20, 14)), matLip);
      upperLip.scale.set(1.3, 0.42, 0.42);
      upperLip.position.set(0, mouthY + R * 0.075, mouthZ);
      const lowerLip = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(R * 0.17, 20, 14)), matLip);
      lowerLip.scale.set(1.2, 0.52, 0.45);
      lowerLip.position.set(0, mouthY - R * 0.1, mouthZ - R * 0.01);
      const line = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(spec.mouthW ?? R * 0.4, R * 0.03, 0.04)), matMouthLine);
      line.position.set(0, mouthY, mouthZ + R * 0.035);
      head.add(upperLip, lowerLip, line);
    } else {
      const smileArc = spec.smileArc ?? 1.9;
      const lipR = spec.mouthW ?? R * 0.27;
      const rotZ = -Math.PI / 2 - smileArc / 2 + (spec.mouthTilt ?? 0);
      const upperLip = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(lipR, R * 0.05, 12, 32, smileArc)), matLip);
      upperLip.scale.set(1, 0.82, 0.7);
      upperLip.position.set(spec.mouthSkew ?? 0, mouthY + R * 0.2, mouthZ);
      upperLip.rotation.z = rotZ;
      const line = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(lipR, R * 0.017, 8, 32, smileArc)), matMouthLine);
      line.scale.set(1, 0.82, 0.7);
      line.position.set(spec.mouthSkew ?? 0, mouthY + R * 0.205, mouthZ + R * 0.032);
      line.rotation.z = rotZ;
      const lowerLip = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(R * 0.165, 20, 14)), matLip);
      lowerLip.scale.set(1.3, 0.55, 0.45);
      lowerLip.position.set(spec.mouthSkew ?? 0, mouthY - R * 0.12, mouthZ + R * 0.01);
      head.add(upperLip, line, lowerLip);
    }
    if (spec.soulPatch) {
      const patch = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(R * 0.14, 16, 12)), matBrow);
      patch.scale.set(1.1, 0.65, 0.45);
      patch.position.set(0, mouthY - R * 0.26, R * 0.94);
      head.add(patch);
    }

    // ---- Mustache: base volumes + instanced strand arc ----
    if (spec.mustache) {
      const matMustache = matBeard || matBrow;
      const mustGeo = trackGeo(new THREE.SphereGeometry(R * 0.2, 18, 12));
      [-1, 1].forEach((sign) => {
        const stache = new THREE.Mesh(mustGeo, matMustache);
        stache.scale.set(1.35, 0.42, 0.5);
        stache.position.set(sign * R * 0.22, mouthY + R * 0.2, R * (spec.beard === 'full' ? 1.03 : 0.97));
        stache.rotation.set(0.1, -sign * 0.35, -sign * (spec.mustacheDroop ?? 0.3));
        head.add(stache);
      });
      const strandPl = [];
      [-1, 1].forEach((sign) => {
        for (let i = 0; i < 20; i++) {
          const t = rng();
          const mx = sign * R * (0.05 + 0.3 * t);
          const my = mouthY + R * (0.28 - (0.1 + (spec.mustacheDroop ?? 0.3) * 0.3) * t);
          const mz = R * (spec.beard === 'full' ? 1.04 : 0.98) - (mx * mx) / (R * 1.5);
          const mdir = new THREE.Vector3(sign * (0.55 + 0.45 * t), -0.28 - (spec.mustacheDroop ?? 0.3) * 0.5 * t, 0.22).normalize();
          const mlen = R * 0.105 * (0.8 + rng() * 0.45);
          strandPl.push({
            pos: new THREE.Vector3(mx, my, mz).add(mdir.clone().multiplyScalar(mlen * 0.2)),
            dir: mdir,
            len: mlen,
            wid: R * 0.026,
          });
        }
      });
      makeTufts(strandPl, matMustache);
    }

    // ---- Glasses: rounded-rectangle tube frames, glass lenses, temple arms ----
    if (spec.glasses) {
      const frame = spec.glasses === 'wire'
        ? { c: 0xc9a437, tube: R * 0.028, w: R * 0.54, h: R * 0.36, r: R * 0.09, metal: 0.85 }
        : spec.glasses === 'thick'
          ? { c: 0x2e1d16, tube: R * 0.062, w: R * 0.58, h: R * 0.42, r: R * 0.08, metal: 0.25 }
          : { c: 0x33222a, tube: R * 0.048, w: R * 0.56, h: R * 0.38, r: R * 0.07, metal: 0.4 };
      const matFrame = makeMat(frame.c, 0.32, frame.metal, false);
      const matLens = trackMat(new THREE.MeshPhysicalMaterial({
        color: 0xdfeef5, transparent: true, opacity: 0.16, roughness: 0.06, metalness: 0.0, side: THREE.DoubleSide,
      }));
      const gz = R * 1.02;
      const cy = R * 0.16;
      const roundedRectPts = (cx, w, h, r, z) => {
        const pts = [];
        const corners = [[cx + w / 2 - r, cy + h / 2 - r], [cx - w / 2 + r, cy + h / 2 - r],
          [cx - w / 2 + r, cy - h / 2 + r], [cx + w / 2 - r, cy - h / 2 + r]];
        corners.forEach(([ccx, ccy], ci) => {
          const a0 = ci * Math.PI / 2;
          for (let i = 0; i <= 3; i++) {
            const a = a0 + (Math.PI / 2) * (i / 3);
            pts.push(new THREE.Vector3(ccx + Math.cos(a) * r, ccy + Math.sin(a) * r, z));
          }
        });
        return pts;
      };
      const lensShape = (w, h, r) => {
        const sh = new THREE.Shape();
        const x = -w / 2;
        const y = -h / 2;
        sh.moveTo(x + r, y);
        sh.lineTo(x + w - r, y);
        sh.absarc(x + w - r, y + r, r, -Math.PI / 2, 0);
        sh.lineTo(x + w, y + h - r);
        sh.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2);
        sh.lineTo(x + r, y + h);
        sh.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
        sh.lineTo(x, y + r);
        sh.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
        return sh;
      };
      const lensGeo = trackGeo(new THREE.ShapeGeometry(lensShape(frame.w - frame.tube, frame.h - frame.tube, frame.r), 16));
      [-1, 1].forEach((sign) => {
        const cx = sign * R * 0.36;
        const curve = new THREE.CatmullRomCurve3(roundedRectPts(cx, frame.w, frame.h, frame.r, gz), true);
        const rim = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(curve, 64, frame.tube, 10, true)), matFrame);
        rim.castShadow = true;
        head.add(rim);
        const glass = new THREE.Mesh(lensGeo, matLens);
        glass.position.set(cx, cy, gz - 0.004);
        head.add(glass);
        const templeCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(cx + sign * frame.w / 2, cy + frame.h * 0.32, gz),
          new THREE.Vector3(cx + sign * (frame.w / 2 + R * 0.05), cy + frame.h * 0.36, gz - R * 0.35),
          new THREE.Vector3(sign * R * 0.9, R * 0.34, gz - R * 0.72),
          new THREE.Vector3(sign * R * 0.92, R * 0.24, gz - R * 1.08),
        ]);
        const temple = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(templeCurve, 24, frame.tube * 0.85, 8, false)), matFrame);
        head.add(temple);
      });
      const bridgeCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-R * 0.36 + frame.w / 2, cy + frame.h * 0.14, gz),
        new THREE.Vector3(-frame.w * 0.16, cy + frame.h * 0.3, gz + R * 0.015),
        new THREE.Vector3(frame.w * 0.16, cy + frame.h * 0.3, gz + R * 0.015),
        new THREE.Vector3(R * 0.36 - frame.w / 2, cy + frame.h * 0.14, gz),
      ]);
      const bridgeBar = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(bridgeCurve, 20, frame.tube * 0.9, 8, false)), matFrame);
      head.add(bridgeBar);
    }

    // ---- Hair: instanced strand clumps swept over the hair shell ----
    {
      const hairStyles = {
        thinWhite: { count: 110, len: R * 0.2, wid: R * 0.04, phiFront: 1.02, sweep: 0.75, wave: 0.1 },
        sweptGrey: { count: 150, len: R * 0.26, wid: R * 0.042, phiFront: 1.18, sweep: 0.8, wave: 0.15 },
        sweptDark: { count: 150, len: R * 0.26, wid: R * 0.042, phiFront: 1.22, sweep: 0.8, wave: 0.15 },
        wavyThick: { count: 190, len: R * 0.3, wid: R * 0.05, phiFront: 1.38, sweep: 0.55, wave: 0.45 },
        capSide: { count: 0, len: R * 0.3, wid: R * 0.05, phiFront: 1.3, sweep: 0.4, wave: 0.1 },
      };
      const hs = hairStyles[spec.hairStyle || 'sweptDark'] || hairStyles.sweptDark;
      const strandPl = [];
      if (options.gandhiCap) {
        // Grey side hair peeking under the cap
        for (let i = 0; i < 48; i++) {
          const sign = i % 2 === 0 ? -1 : 1;
          const az = sign * Math.PI / 2 + (rng() * 2 - 1) * 0.55;
          const phi = 1.25 + rng() * 0.7;
          const dir = new THREE.Vector3(Math.sin(phi) * Math.sin(az), Math.cos(phi), Math.sin(phi) * Math.cos(az));
          const root = new THREE.Vector3(dir.x * R * 1.06, R * 0.3 + dir.y * R * 0.94, -R * 0.18 + dir.z * R * 1.04);
          const sdir = dir.clone().multiplyScalar(0.4).add(new THREE.Vector3(0, -0.85, -0.25)).normalize();
          const len = R * 0.22 * (0.75 + rng() * 0.5);
          strandPl.push({ pos: root.add(sdir.clone().multiplyScalar(len * 0.25)), dir: sdir, len, wid: R * 0.045 });
        }
      } else {
        for (let i = 0; i < hs.count; i++) {
          const az = rng() * Math.PI * 2;
          const frontness = Math.cos(az);
          let phiMax = hs.phiFront + (1 - Math.max(0, frontness)) * 0.35;
          if (frontness < 0) phiMax += -frontness * 0.75;
          const phi = Math.pow(rng(), 0.8) * phiMax * 0.98;
          const dir = new THREE.Vector3(Math.sin(phi) * Math.sin(az), Math.cos(phi), Math.sin(phi) * Math.cos(az));
          const root = new THREE.Vector3(dir.x * R * 1.13, R * 0.3 + dir.y * R * 0.94, -R * 0.18 + dir.z * R * 1.09);
          const tangent = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az));
          const backVec = new THREE.Vector3(0, 0, -1);
          const flow = backVec.add(dir.clone().multiplyScalar(-backVec.dot(dir)));
          if (flow.lengthSq() < 0.02) flow.set(0, -1, 0);
          flow.normalize();
          const sdir = flow.clone().multiplyScalar(0.5 + hs.sweep * 0.55)
            .add(dir.clone().multiplyScalar(0.3))
            .add(tangent.multiplyScalar(Math.sin(az * 2.5 + i) * hs.wave)).normalize();
          let len = hs.len * (0.7 + rng() * 0.6);
          if (spec.hairStyle === 'wavyThick' && frontness > 0.6) len *= 1.25;
          strandPl.push({ pos: root.add(sdir.clone().multiplyScalar(len * 0.32)), dir: sdir, len, wid: hs.wid });
        }
      }
      makeTufts(strandPl, matHair);
    }
  };

  if (characterId === 'filmy_hero') {
    if (options.modeledFace) {
      // Detailed modeled geometry face for this slot (no photo texture).
      addModeledFace();
    } else if (options.faceTexture) {
      // Face copied from the creator-supplied reference photo for this slot.
      nose.visible = false;
      skull.scale.set(1.0, 1.14, 0.97);
      earL.scale.setScalar(0.82);
      earR.scale.setScalar(0.82);
      addFacePatch();
    } else {
      // Neutral placeholder face (P1 likeness undecided): plain goofy cartoon
      // features, no celebrity likeness.
      const eyeGeoN = trackGeo(new THREE.SphereGeometry(0.105, 8, 8));
      const pupilGeoN = trackGeo(new THREE.SphereGeometry(0.052, 8, 8));
      [-0.19, 0.19].forEach((ex) => {
        const eye = new THREE.Mesh(eyeGeoN, matWhite);
        eye.position.set(ex, 0.07, p.headRadius * 0.86);
        const pupil = new THREE.Mesh(pupilGeoN, matBlack);
        pupil.position.set(ex + 0.02, 0.07, p.headRadius * 0.95);
        head.add(eye, pupil);
      });
      const browGeoN = trackGeo(new THREE.BoxGeometry(0.24, 0.07, 0.06));
      const browLN = new THREE.Mesh(browGeoN, matHair);
      browLN.position.set(-0.20, 0.24, p.headRadius * 0.88);
      browLN.rotation.z = 0.15;
      const browRN = new THREE.Mesh(browGeoN, matHair);
      browRN.position.set(0.20, 0.24, p.headRadius * 0.88);
      browRN.rotation.z = -0.15;
      const grinN = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.30, 0.09, 0.06)), matWhite);
      grinN.position.set(0, -0.24, p.headRadius * 0.87);
      grinN.rotation.z = 0.06;
      head.add(browLN, browRN, grinN);
    }
    if (!options.skipSweptHair) addSweptHair();
  } else {
    // GYM ANNA: spiky buzz hair, headband, big wide eyes, giant handlebar mustache!
    if (options.modeledFace) {
      // Detailed modeled geometry face for this slot (no photo texture).
      addModeledFace();
      if (options.gandhiCap) {
        addGandhiCap();
      } else {
        addSweptHair();
      }
    } else if (options.faceTexture) {
      // Photo face for this slot replaces Anna's spiky hair/eyes/mustache geometry.
      nose.visible = false;
      skull.scale.set(1.0, 1.14, 0.97);
      earL.scale.setScalar(0.82);
      earR.scale.setScalar(0.82);
      addFacePatch();
      if (options.gandhiCap) {
        addGandhiCap();
      } else {
        addSweptHair();
      }
    } else {
    const matBand = makeMat(pal.band, 0.8, 0.02);

    const buzz = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(p.headRadius * 1.03, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.48)),
      matHair
    );
    buzz.position.set(0, 0.08, -0.02);
    buzz.castShadow = true;
    head.add(buzz);

    // Goofy spiky tufts on top
    for (let i = -2; i <= 2; i++) {
      const spike = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.09, 0.24, 5)), matHair);
      spike.position.set(i * 0.14, p.headRadius * 0.96, 0.06);
      spike.rotation.z = -i * 0.18;
      head.add(spike);
    }

    // Crimson gym headband
    const headband = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(p.headRadius * 0.97, 0.07, 6, 18)),
      matBand
    );
    headband.rotation.x = Math.PI / 2;
    headband.position.y = 0.24;
    head.add(headband);

    // Big goofy expressive eyes
    const eyeGeo = trackGeo(new THREE.SphereGeometry(0.11, 8, 8));
    const pupilGeo = trackGeo(new THREE.SphereGeometry(0.055, 8, 8));
    [-0.19, 0.19].forEach((ex, i) => {
      const eye = new THREE.Mesh(eyeGeo, matWhite);
      eye.position.set(ex, 0.08, p.headRadius * 0.84);
      const pupil = new THREE.Mesh(pupilGeo, matBlack);
      pupil.position.set(ex + (i === 0 ? 0.015 : -0.015), 0.08, p.headRadius * 0.94);
      head.add(eye, pupil);
    });

    // Intense funny V-eyebrows
    const browGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.08, 0.06));
    const browL = new THREE.Mesh(browGeo, matHair);
    browL.position.set(-0.2, 0.22, p.headRadius * 0.88);
    browL.rotation.z = -0.26;
    const browR = new THREE.Mesh(browGeo, matHair);
    browR.position.set(0.2, 0.22, p.headRadius * 0.88);
    browR.rotation.z = 0.26;
    head.add(browL, browR);

    // Glorious thick handlebar mustache
    const stacheL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.26, 0.11, 0.09)), matHair);
    stacheL.position.set(-0.14, -0.14, p.headRadius * 0.92);
    stacheL.rotation.z = 0.2;
    const stacheR = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.26, 0.11, 0.09)), matHair);
    stacheR.position.set(0.14, -0.14, p.headRadius * 0.92);
    stacheR.rotation.z = -0.2;
    const curlL = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.075, 7, 7)), matHair);
    curlL.position.set(-0.28, -0.07, p.headRadius * 0.9);
    const curlR = curlL.clone();
    curlR.position.x = 0.28;
    head.add(stacheL, stacheR, curlL, curlR);

    // Big toothy smile underneath
    const grin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.09, 0.06)), matWhite);
    grin.position.set(0, -0.26, p.headRadius * 0.85);
    head.add(grin);
    }
  }

  // ---- ARMS (Upper Arm + Forearm + Hand) ----
  const armSleeveMat = characterId === 'filmy_hero' ? matBodyRed : matSkin;
  const bandMat = characterId === 'gym_anna' ? makeMat(pal.band, 0.78, 0.02) : null;

  const makeArm = (side) => {
    const sign = side === 'left' ? -1 : 1;
    const upperGroup = new THREE.Group();
    upperGroup.name = `${side}UpperArm`;
    upperGroup.position.set(sign * p.shoulderSpread, p.torsoHeight - 0.14, 0);
    torso.add(upperGroup);
    parts[`${side}UpperArm`] = upperGroup;

    const upperMesh = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(p.armThickness * (characterId === 'filmy_hero' ? 1.3 : 1), p.upperArmLen * 0.65, 5, 8)),
      armSleeveMat
    );
    upperMesh.position.y = -p.upperArmLen / 2;
    upperMesh.castShadow = true;
    upperGroup.add(upperMesh);

    const foreGroup = new THREE.Group();
    foreGroup.name = `${side}Forearm`;
    foreGroup.position.set(0, -p.upperArmLen, 0);
    upperGroup.add(foreGroup);
    parts[`${side}Forearm`] = foreGroup;

    const foreMesh = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(p.armThickness * 0.88 * (characterId === 'filmy_hero' ? 1.18 : 1), p.forearmLen * 0.62, 5, 8)),
      characterId === 'filmy_hero' ? armSleeveMat : matSkin
    );
    foreMesh.position.y = -p.forearmLen / 2;
    foreMesh.castShadow = true;
    foreGroup.add(foreMesh);

    if (bandMat) {
      const wristBand = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(p.armThickness * 0.98, p.armThickness * 0.98, 0.12, 10)),
        bandMat
      );
      wristBand.position.y = -p.forearmLen + 0.06;
      foreGroup.add(wristBand);
    }

    const fist = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(p.armThickness * 0.95, 8, 8)),
      characterId === 'filmy_hero' ? matBodyRed : matSkin
    );
    if (characterId === 'filmy_hero') fist.scale.set(0.95, 1.18, 0.95); // plain mitten hand
    fist.position.y = -p.forearmLen - 0.04;
    fist.castShadow = true;
    foreGroup.add(fist);

    return { upperGroup, foreGroup, fist };
  };

  makeArm('left');
  const rightArm = makeArm('right');

  // ---- LEGS (Thigh + Shin + Shoe) ----
  const matPants = characterId === 'filmy_hero' ? matBodyRed : makeMat(pal.pants, 0.86, 0.02);
  const matShoes = makeMat(pal.shoes, 0.68, 0.08);
  const matSole = makeMat(pal.sole || 0x222222, 0.72, 0.04);

  const makeLeg = (side) => {
    const sign = side === 'left' ? -1 : 1;
    const thighGroup = new THREE.Group();
    thighGroup.name = `${side}Thigh`;
    thighGroup.position.set(sign * p.hipSpread, -0.06, 0);
    hips.add(thighGroup);
    parts[`${side}Thigh`] = thighGroup;

    const thighMesh = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(p.legThickness * (characterId === 'filmy_hero' ? 1.22 : 1), p.thighLen * 0.6, 5, 8)),
      matPants
    );
    thighMesh.position.y = -p.thighLen / 2;
    thighMesh.castShadow = true;
    thighGroup.add(thighMesh);

    const shinGroup = new THREE.Group();
    shinGroup.name = `${side}Shin`;
    shinGroup.position.set(0, -p.thighLen, 0);
    thighGroup.add(shinGroup);
    parts[`${side}Shin`] = shinGroup;

    const shinMesh = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(p.legThickness * 0.88 * (characterId === 'filmy_hero' ? 1.18 : 1), p.shinLen * 0.58, 5, 8)),
      characterId === 'gym_anna' ? matSkin : matPants
    );
    shinMesh.position.y = -p.shinLen / 2;
    shinMesh.castShadow = true;
    shinGroup.add(shinMesh);

    // Chunky shoe
    const shoe = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.28, 0.16, 0.44)),
      matShoes
    );
    shoe.position.set(0, -p.shinLen - 0.02, 0.08);
    shoe.castShadow = true;
    shoe.receiveShadow = true;
    shinGroup.add(shoe);

    const sole = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.3, 0.06, 0.46)),
      matSole
    );
    sole.position.set(0, -p.shinLen - 0.1, 0.08);
    shinGroup.add(sole);
  };

  makeLeg('left');
  makeLeg('right');

  // ---- SIGNATURE SPECIAL PROP (Previewed in right hand; launched in Phase 2) ----
  const specialProp = new THREE.Group();
  specialProp.name = `${config.id}_special_prop`;

  if (characterId === 'filmy_hero') {
    // GIANT FLYING CHAPPAL (classic Indian rubber slipper)
    const matChappalBlue = makeMat(0x0088cc, 0.65, 0.04);
    const matChappalYellow = makeMat(0xffd000, 0.6, 0.05);
    const sole = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.46, 0.1, 0.96)),
      matChappalBlue
    );
    sole.castShadow = true;
    specialProp.add(sole);

    // White footbed top
    const top = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.42, 0.03, 0.9)),
      matWhite
    );
    top.position.y = 0.06;
    specialProp.add(top);

    // V-strap
    const strapL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.16, 0.44)), matChappalYellow);
    strapL.position.set(-0.11, 0.13, -0.05);
    strapL.rotation.y = 0.42;
    const strapR = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.16, 0.44)), matChappalYellow);
    strapR.position.set(0.11, 0.13, -0.05);
    strapR.rotation.y = -0.42;
    specialProp.add(strapL, strapR);

    specialProp.position.set(0.06, -p.forearmLen - 0.16, 0.34);
    specialProp.rotation.set(Math.PI * 0.42, 0, -0.2);
  } else {
    // OVERSIZED CARTOON DUMBBELL
    const matIron = makeMat(0x262930, 0.42, 0.62);
    const matChrome = makeMat(0xcbd5e1, 0.25, 0.85, false);

    const bar = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.06, 0.06, 1.05, 8)),
      matChrome
    );
    bar.rotation.z = Math.PI / 2;
    bar.castShadow = true;
    specialProp.add(bar);

    [-0.42, 0.42].forEach((px) => {
      const plateOuter = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.18, 8)),
        matIron
      );
      plateOuter.rotation.z = Math.PI / 2;
      plateOuter.position.x = px;
      plateOuter.castShadow = true;
      specialProp.add(plateOuter);

      const plateCap = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.16, 0.16, 0.22, 8)),
        makeMat(pal.band, 0.6, 0.1)
      );
      plateCap.rotation.z = Math.PI / 2;
      plateCap.position.x = px;
      specialProp.add(plateCap);
    });

    specialProp.position.set(0.08, -p.forearmLen - 0.12, 0.18);
    specialProp.rotation.set(0.2, 0.6, 0.3);
  }

  rightArm.foreGroup.add(specialProp);

  // Subtle idle preview pose (Phase 1 only — Phase 2 replaces this with Rapier physics)
  function updateIdle(elapsed, phaseOffset = 0) {
    const t = elapsed + phaseOffset;
    const breath = Math.sin(t * 2.4);
    const sway = Math.sin(t * 1.35);

    hips.position.y = p.hipsY + breath * 0.032;
    torso.rotation.x = 0.04 + breath * 0.035;
    torso.rotation.z = sway * 0.04;
    head.rotation.y = Math.sin(t * 0.9) * 0.14;
    head.rotation.x = -0.05 + Math.cos(t * 1.8) * 0.04;

    if (characterId === 'filmy_hero') {
      // Heroic dramatic ready stance holding giant chappal
      parts.leftUpperArm.rotation.set(-0.22 + sway * 0.08, 0, -0.32);
      parts.leftForearm.rotation.set(-0.55, 0, 0);
      parts.rightUpperArm.rotation.set(-0.55 + breath * 0.08, 0.18, 0.38);
      parts.rightForearm.rotation.set(-0.62, 0, 0);
    } else {
      // Goofy flexed gym stance holding dumbbell
      parts.leftUpperArm.rotation.set(-0.35, 0, -0.48);
      parts.leftForearm.rotation.set(-1.15 + breath * 0.1, 0, 0);
      parts.rightUpperArm.rotation.set(-0.42 + breath * 0.08, -0.1, 0.48);
      parts.rightForearm.rotation.set(-0.78, 0, 0);
    }

    parts.leftThigh.rotation.set(-0.04, 0, -0.06);
    parts.rightThigh.rotation.set(0.04, 0, 0.06);
  }

  // Apply overall character scale so 3-4 players have generous brawling space
  root.scale.setScalar(scale);

  // Offset from each Rapier rigid-body center back to its Three.js part group origin
  const partPivotOffsets = {
    hips: new THREE.Vector3(0, 0, 0),
    torso: new THREE.Vector3(0, -p.torsoHeight / 2, 0),
    head: new THREE.Vector3(0, 0, 0),
    leftUpperArm: new THREE.Vector3(0, p.upperArmLen / 2, 0),
    rightUpperArm: new THREE.Vector3(0, p.upperArmLen / 2, 0),
    leftForearm: new THREE.Vector3(0, p.forearmLen / 2, 0),
    rightForearm: new THREE.Vector3(0, p.forearmLen / 2, 0),
    leftThigh: new THREE.Vector3(0, p.thighLen / 2, 0),
    rightThigh: new THREE.Vector3(0, p.thighLen / 2, 0),
    leftShin: new THREE.Vector3(0, p.shinLen / 2, 0),
    rightShin: new THREE.Vector3(0, p.shinLen / 2, 0),
  };

  function dispose() {
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
  }

  return {
    id: config.id,
    config,
    scale,
    root,
    parts,
    partPivotOffsets,
    specialProp,
    updateIdle,
    dispose,
  };
}
