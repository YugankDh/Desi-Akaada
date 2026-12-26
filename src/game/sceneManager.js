import * as THREE from 'https://esm.sh/three@0.170.0';
import { ARENA_CONFIG, CONTROL_BINDINGS, GRAPHICS_CONFIG } from './config.js';
import { createArenaCamera } from './camera/arenaCamera.js';
import { createRooftopArena } from './arena/rooftopArena.js';
import { createWeddingArena } from './arena/weddingArena.js';
import { createRailwayStationArena } from './arena/railwayArena.js';
import { createBazaarArena } from './arena/bazaarArena.js';
import { createCharacter } from './characters/characterFactory.js';
import { createPhysicsWorld } from './physics/physicsWorld.js';
import { buildRagdoll } from './physics/ragdollBuilder.js';
import { createInputManager } from './combat/inputManager.js';
import { createCombatSystem } from './combat/combatSystem.js';
import { createAudioManager } from './audio/index.js';

const FIXED_DT = 1 / 60;

const ARENA_STORAGE_KEY = 'indian-brawler-arena';
const ARENA_BUILDERS = { rooftop: createRooftopArena, wedding: createWeddingArena, railway: createRailwayStationArena, bazaar: createBazaarArena };

/** Arena selection: ?arena=<id> > saved HUD preference > rooftop. */
function resolveArenaId() {
  const isValid = (v) => v === 'wedding' || v === 'rooftop' || v === 'railway' || v === 'bazaar';
  try {
    const q = new URLSearchParams(window.location.search).get('arena');
    if (isValid(q)) return q;
  } catch { /* ignore */ }
  try {
    const saved = window.localStorage.getItem(ARENA_STORAGE_KEY);
    if (isValid(saved)) return saved;
  } catch { /* ignore */ }
  return 'rooftop';
}

// Face assignment (detailed modeled geometry faces, no photo textures):
// P1 = Chai Wala (full white beard, thin wire glasses, white hair),
// P2 = KBC Wala (white beard/mustache, thick tortoiseshell glasses, grey swept hair),
// P3 = Dhai Kilo Ka Haath (dark hair, jaw stubble, thick stern brows),
// P4 = white-topi reference character (geometry Gandhi cap, dark glasses),
// P5 = PATHAAN (wavy dark hair, beard stubble + soul patch).
const FIGHTER_ROSTER = [
  {
    slot: 0,
    label: 'P1',
    displayName: 'CHAI WALA',
    characterId: 'filmy_hero',
    badgeColor: '#d92638',
    paletteOverride: {
      skin: 0xc99b78,
      hair: 0xe9e7e0,
      jacket: 0xe6d7bd,
      jacketTrim: 0x8a7a5f,
      pants: 0xe6d7bd,
      gold: 0xd8c9a3,
    },
    hairLight: 0xf4f2ec,
    faceTexture: 'src/images/face-modi.png',
  },
  {
    slot: 1,
    label: 'P2',
    displayName: 'KBC WALA',
    characterId: 'gym_anna',
    badgeColor: '#ff9f1c',
    paletteOverride: {
      skin: 0xe4a48e,
      hair: 0x8a7d6e,
    },
    hairLight: 0xb5aa9c,
    faceTexture: 'src/images/face-bachchan.png',
  },
  {
    slot: 2,
    label: 'P3',
    displayName: 'DHAI KILO KA HAATH',
    characterId: 'filmy_hero',
    badgeColor: '#00a896',
    paletteOverride: {
      jacket: 0x008f86,
      jacketTrim: 0x1d1d24,
      pants: 0x008f86,
      gold: 0xc9a24b,
      skin: 0xb48a74,
      hair: 0x2a1c16,
    },
    hairLight: 0x4a3527,
    faceTexture: 'src/images/face-sunny.png',
    skipSweptHair: true,
  },
  {
    slot: 3,
    label: 'P4',
    displayName: 'CHAMPAK CHACHA',
    characterId: 'gym_anna',
    badgeColor: '#6c5ce7',
    paletteOverride: {
      skin: 0xc98d64,
      hair: 0x8f8a82,
      vest: 0x8d8794,
      vestStripe: 0x6f6a78,
      pants: 0x4a4552,
    },
    hairLight: 0xbdb6aa,
    gandhiCap: true,
    faceTexture: 'src/images/face-champak.png',
  },
  {
    slot: 4,
    label: 'P5',
    displayName: 'PATHAAN',
    characterId: 'filmy_hero',
    badgeColor: '#c9a24b',
    paletteOverride: {
      jacket: 0x6d1a2e,
      jacketTrim: 0x1d1d24,
      pants: 0x6d1a2e,
      gold: 0xc9a24b,
      skin: 0xbc8f74,
      hair: 0x241a16,
    },
    faceTexture: 'src/images/face-srk.png',
    hairLight: 0x4a3527,
  },
];

/**
 * Owns the Three.js WebGLRenderer, scene, lighting, fixed-timestep Rapier physics loop,
 * ragdoll rigs, combat system, and clean disposal.
 */
export function createSceneManager(container, callbacks = {}) {
  const width = container.clientWidth || window.innerWidth;
  const height = container.clientHeight || window.innerHeight;

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'default',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, GRAPHICS_CONFIG.maxPixelRatio));
  renderer.setSize(width, height);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(GRAPHICS_CONFIG.skyColor);
  scene.fog = new THREE.Fog(
    GRAPHICS_CONFIG.fogColor,
    GRAPHICS_CONFIG.fogNear,
    GRAPHICS_CONFIG.fogFar
  );

  // Warm golden-hour Indian rooftop lighting
  const hemiLight = new THREE.HemisphereLight(0xfff1d6, 0xb87654, 0.92);
  hemiLight.position.set(0, 28, 0);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffe0b2, 1.55);
  sunLight.position.set(14, 22, 16);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(GRAPHICS_CONFIG.shadowMapSize, GRAPHICS_CONFIG.shadowMapSize);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 95;
  sunLight.shadow.camera.left = -22;
  sunLight.shadow.camera.right = 22;
  sunLight.shadow.camera.top = 22;
  sunLight.shadow.camera.bottom = -22;
  sunLight.shadow.bias = -0.0012;
  sunLight.shadow.normalBias = 0.04;
  scene.add(sunLight);

  const rimLight = new THREE.DirectionalLight(0x8ecae6, 0.45);
  rimLight.position.set(-12, 10, -14);
  scene.add(rimLight);

  const sunDiscGeo = new THREE.CircleGeometry(4.8, 24);
  const sunDiscMat = new THREE.MeshBasicMaterial({ color: 0xfff5cc });
  const sunDisc = new THREE.Mesh(sunDiscGeo, sunDiscMat);
  sunDisc.position.set(36, 28, -58);
  sunDisc.lookAt(0, 0, 0);
  scene.add(sunDisc);

  // Build the selected arena (rooftop default; wedding via HUD/?arena=wedding)
  const arenaId = resolveArenaId();
  const arena = ARENA_BUILDERS[arenaId]();
  scene.add(arena.group);
  const spawnPoints = [...(arena.spawnPoints || ARENA_CONFIG.spawnPoints)];
  // Safety net: never index past the spawn list if the roster outgrows it.
  while (spawnPoints.length < FIGHTER_ROSTER.length) {
    const src = spawnPoints[spawnPoints.length % spawnPoints.length];
    spawnPoints.push({ x: src.x + 1.6, y: src.y, z: src.z, facing: src.facing });
  }
  // Random corner draw for the opening spawn too (rounds reshuffle again in
  // combatSystem.resetPositions): fighters never start at fixed corners.
  for (let i = spawnPoints.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [spawnPoints[i], spawnPoints[j]] = [spawnPoints[j], spawnPoints[i]];
  }

  // Optional per-arena ambience (e.g. wedding dusk); rooftop leaves these unset
  if (arena.ambience) {
    const amb = arena.ambience;
    if (amb.background !== undefined) scene.background.set(amb.background);
    if (amb.fog !== undefined) scene.fog.color.set(amb.fog);
    if (amb.fogNear !== undefined) scene.fog.near = amb.fogNear;
    if (amb.fogFar !== undefined) scene.fog.far = amb.fogFar;
    if (amb.hemiIntensity !== undefined) hemiLight.intensity = amb.hemiIntensity;
    if (amb.sunIntensity !== undefined) sunLight.intensity = amb.sunIntensity;
    if (amb.sunColor !== undefined) sunLight.color.set(amb.sunColor);
  }

  // Build 5 scaled procedural fighters so 5-player brawling feels roomy and chaotic
  const characters = FIGHTER_ROSTER.map((entry) => {
    const ch = createCharacter(entry.characterId, {
      scale: ARENA_CONFIG.characterScale,
      paletteOverride: entry.paletteOverride,
      faceTexture: entry.faceTexture || null,
      modeledFace: entry.modeledFace || null,
      hairLight: entry.hairLight ?? null,
      gandhiCap: !!entry.gandhiCap,
      skipSweptHair: !!entry.skipSweptHair,
    });
    // Per-slot display name/accent (configs are shared per characterId, and
    // two slots share filmy_hero): give this instance its own config copy.
    if (entry.displayName) {
      ch.config = { ...ch.config, name: entry.displayName, accentColor: entry.badgeColor };
    }
    const sp = spawnPoints[entry.slot];
    ch.root.position.set(sp.x, sp.y, sp.z);
    ch.root.rotation.y = sp.facing;
    scene.add(ch.root);
    return ch;
  });

  // Camera controller
  const cameraCtrl = createArenaCamera(width / height, renderer.domElement);

  // Keyboard input manager
  const inputManager = createInputManager(CONTROL_BINDINGS);

  // Audio manager (Web Audio API)
  const audioManager = createAudioManager();

  // Physics & combat state (initialized async for Rapier WASM)
  let physicsWorld = null;
  let ragdolls = [];
  let combatSystem = null;
  let aiMode = 'bots'; // 'bots' | 'dummies' | 'local_p2'
  let accumulator = 0;
  let hudTickTimer = 0;
  // Online mode (set by the net layer, src/game/net/onlineClient.js):
  // null = local play, {role:'host',seat} = authoritative sim here,
  // {role:'remote',seat} = puppet rendering of the host's snapshots.
  let onlineMode = null;
  // Main-menu pause: freezes local sim stepping while the menu (over the
  // static illustration) is open off-online. Rendering/camera continue.
  let paused = false;
  let remoteStatusProvider = null;

  const clock = new THREE.Clock();
  let rafId = null;
  let disposed = false;

  // Initialize Rapier asynchronously
  createPhysicsWorld(arena.colliders)
    .then((pw) => {
      if (disposed) {
        pw.dispose();
        return;
      }
      physicsWorld = pw;

      ragdolls = characters.map((ch, i) => {
        const rag = buildRagdoll(pw, ch, i, spawnPoints[i]);
        scene.add(rag.visualRoot);
        return rag;
      });

      combatSystem = createCombatSystem(pw, scene, ragdolls, (ev) => {
        audioManager.handleCombatEvent(ev);
        // Restore breakable railings / pushable props for the new round or match
        if (ev.type === 'reset' || ev.type === 'round_start') {
          arena.resetInteractives();
        }
        callbacks.onCombatEvent?.(ev);
      }, { spawnPoints, bounds: arena.bounds });

      arena.attachDynamicProps(pw);

      callbacks.onReady?.({
        physicsReady: true,
        arenaId,
        colliderCount: arena.colliders.length,
        characterCount: characters.length,
        status: combatSystem.getStatus(),
      });
    })
    .catch((err) => {
      console.error('Failed to initialize Rapier physics:', err);
      callbacks.onError?.(err.message || 'Physics failed to initialize');
    });

  function onResize() {
    if (disposed) return;
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h);
    cameraCtrl.resize(w / h);
  }

  window.addEventListener('resize', onResize);

  function animate() {
    if (disposed) return;
    rafId = requestAnimationFrame(animate);

    const rawDt = clock.getDelta();
    const dt = Math.min(rawDt, 0.05);
    const elapsed = clock.elapsedTime;

    arena.update(elapsed);

    if (physicsWorld && combatSystem && onlineMode?.role === 'remote') {
      // Online remote puppet mode: the net layer samples/sends local input
      // and teleports bodies from interpolated host snapshots; no local sim.
      callbacks.onFrame?.(dt);
      for (const rag of ragdolls) {
        rag.syncVisuals();
      }
      const fighterDynamics = combatSystem.getFighterDynamics();
      const activePositions = combatSystem.getActivePositions();
      const controlledPoints = [];
      const myRag = ragdolls[onlineMode.seat];
      const myDyn = fighterDynamics.find((d) => d.slotIndex === onlineMode.seat);
      if (myDyn && myRag && !myDyn.eliminated && myDyn.y > -1.5) {
        for (const body of Object.values(myRag.bodies)) {
          controlledPoints.push(body.translation());
        }
      }
      cameraCtrl.updateTargets(activePositions, controlledPoints);
      hudTickTimer += dt;
      if (hudTickTimer >= 0.12) {
        hudTickTimer = 0;
        callbacks.onStatusUpdate?.(remoteStatusProvider?.() || combatSystem.getStatus());
      }
    } else if (physicsWorld && combatSystem) {
      if (!paused) {
        accumulator += dt;
        let steps = 0;
        while (accumulator >= FIXED_DT && steps < 4) {
          combatSystem.step(FIXED_DT, inputManager, aiMode);
          physicsWorld.step(FIXED_DT);
          combatSystem.enforceVelocityEnvelope?.();
          inputManager.endStep();
          accumulator -= FIXED_DT;
          steps++;
        }
      }
      callbacks.onFrame?.(dt); // online host snapshot capture (no-op locally)

      for (const rag of ragdolls) {
        rag.syncVisuals();
      }

      // Breakable railings react to hard fighter impacts (thrown/punched bodies)
      const fighterDynamics = combatSystem.getFighterDynamics();
      arena.updateBreakables(fighterDynamics, elapsed);

      const activePositions = combatSystem.getActivePositions();

      // Human-controlled fighters: P1 always, P2 only in local versus.
      // Their whole ragdolls are fed to the camera so the controlled player
      // is never cut off by the viewport (the rest of the view may crop).
      const controlledPoints = [];
      const modesNow = combatSystem.getControlModes?.();
      const p1Slot = modesNow ? modesNow.indexOf('p1') : -1;
      const controlledSlots = onlineMode?.role === 'host' ? [onlineMode.seat]
        : p1Slot >= 0 ? [p1Slot]
        : aiMode === 'local_p2' ? [0, 1] : [0];
      for (const slot of controlledSlots) {
        const dyn = fighterDynamics.find((d) => d.slotIndex === slot);
        const rag = ragdolls[slot];
        // Released while eliminated or actually under the map (mirrors the
        // getActivePositions camera exclusion in combatSystem).
        if (!dyn || !rag || dyn.eliminated || dyn.y <= -1.5) continue;
        for (const body of Object.values(rag.bodies)) {
          controlledPoints.push(body.translation());
        }
      }
      cameraCtrl.updateTargets(activePositions, controlledPoints);

      hudTickTimer += dt;
      if (hudTickTimer >= 0.12) {
        hudTickTimer = 0;
        callbacks.onStatusUpdate?.(combatSystem.getStatus());
      }
    } else {
      // Brief pre-WASM idle pose
      characters.forEach((ch, idx) => ch.updateIdle(elapsed, idx * 1.1));
    }

    cameraCtrl.update(dt);
    renderer.render(scene, cameraCtrl.camera);
  }

  animate();

  // Settings-driven graphics (see src/ui/settings.js): pixel-ratio cap by
  // preset, live shadow size/on-off, render-scale multiplier, performance
  // mode forcing the low-end combination. Applied immediately, no reload.
  let graphicsState = {
    preset: 'high', shadow: '1024', renderScale: 1, performanceMode: false,
    pixelRatio: Math.min(window.devicePixelRatio || 1, GRAPHICS_CONFIG.maxPixelRatio),
    shadowSize: GRAPHICS_CONFIG.shadowMapSize, shadowsOn: true,
  };
  function applyGraphicsSettings(s = {}) {
    const preset = ['low', 'medium', 'high'].includes(s.graphicsPreset) ? s.graphicsPreset : 'high';
    const perf = !!s.performanceMode;
    const capPR = perf ? 1 : preset === 'low' ? 1 : preset === 'medium' ? 1.5 : GRAPHICS_CONFIG.maxPixelRatio;
    const scale = perf
      ? Math.min(0.75, Math.max(0.5, Number(s.renderScale) || 1))
      : Math.max(0.5, Math.min(1, Number(s.renderScale) || 1));
    const pr = Math.min(window.devicePixelRatio || 1, capPR) * scale;
    renderer.setPixelRatio(pr);
    const shadowMode = perf ? 'off' : (['off', '1024', '2048'].includes(String(s.shadow)) ? String(s.shadow) : '1024');
    const wantSize = shadowMode === 'off' ? 0 : parseInt(shadowMode, 10) || 1024;
    sunLight.castShadow = wantSize > 0;
    if (wantSize > 0 && sunLight.shadow.mapSize.x !== wantSize) {
      sunLight.shadow.mapSize.set(wantSize, wantSize);
      if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }
    }
    graphicsState = {
      preset, shadow: shadowMode, renderScale: scale, performanceMode: perf,
      pixelRatio: pr, shadowSize: wantSize, shadowsOn: wantSize > 0,
    };
    return { ...graphicsState };
  }
  function getGraphicsState() { return { ...graphicsState }; }

  function setCameraPreset(preset) {
    cameraCtrl.setPreset(preset);
  }

  function getArenaId() {
    return arenaId;
  }

  // Switching arenas rebuilds the whole physics world, so persist the choice
  // and reload cleanly (same page, fresh scene) instead of swapping live.
  function setArena(id) {
    if (!(id in ARENA_BUILDERS) || id === arenaId) return;
    try { window.localStorage.setItem(ARENA_STORAGE_KEY, id); } catch { /* ignore */ }
    window.location.reload();
  }

  function setAiMode(mode) {
    aiMode = mode;
  }

  function setOnlineMode(mode) {
    onlineMode = mode;
  }

  function setRemoteStatusProvider(fn) {
    remoteStatusProvider = fn;
  }

  // Remote-client input: sample P1 once per frame and clear edge flags so
  // each press is sent exactly once (puppet mode does not step combat).
  function sampleLocalP1() {
    const input = inputManager.samplePlayer('p1');
    inputManager.endStep();
    return input;
  }

  function resetArena(opts) {
    if (onlineMode) return; // online matches are driven by host/server only
    if (combatSystem) {
      combatSystem.resetAll(opts);
      arena.resetInteractives();
      audioManager.handleCombatEvent({ type: 'reset' });
      callbacks.onCombatEvent?.({ type: 'reset' });
      callbacks.onStatusUpdate?.(combatSystem.getStatus());
    }
  }

  function dispose() {
    disposed = true;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
    }
    window.removeEventListener('resize', onResize);
    inputManager.dispose();

    combatSystem?.dispose();
    ragdolls.forEach((r) => r.dispose());
    physicsWorld?.dispose();

    arena.dispose();
    characters.forEach((f) => f.dispose());
    sunDiscGeo.dispose();
    sunDiscMat.dispose();
    cameraCtrl.dispose();
    inputManager.dispose();
    audioManager.dispose();

    renderer.dispose();
    if (renderer.domElement.parentNode === container) {
      container.removeChild(renderer.domElement);
    }
  }

  return {
    setCameraPreset,
    applyGraphicsSettings,
    getGraphicsState,
    setAiMode,
    setArena,
    setOnlineMode,
    setPaused: (v) => { paused = !!v; },
    isPaused: () => paused,
    setRemoteStatusProvider,
    sampleLocalP1,
    getArenaId,
    resetArena,
    dispose,
    // Debug/testing handle (used by automated gameplay checks)
    getCombatSystem: () => combatSystem,
    getRagdolls: () => ragdolls,
    getArena: () => arena,
    getCamera: () => cameraCtrl.camera,
    getCameraCtrl: () => cameraCtrl,
    getAudioManager: () => audioManager,
    getInputManager: () => inputManager,
  };
}

