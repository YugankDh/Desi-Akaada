import * as THREE from 'https://esm.sh/three@0.170.0';

/**
 * Reusable party-brawler camera controller.
 * Supports smooth framing around targets AND user orbit/zoom during Phase 1 preview.
 *
 * Controlled-player guarantee: callers pass the world-space body points of the
 * human-controlled fighter(s) to updateTargets(). The camera keeps every one of
 * those points inside a safe box on screen ([-SAFE, SAFE] in NDC) by shifting
 * the framing target toward the player and pulling the distance back when
 * needed. The rest of the view (map, other fighters) may be cropped — the
 * controlled player never is. While zoomed in / dragged this overrides the
 * user distance; in arena mode it also overrides the party framing distance.
 */
const SAFE_NDC = 0.88; // controlled body points stay within this NDC box
const MAX_GUARANTEE_DIST = 60; // hard cap for guarantee-driven pull-back

export function createArenaCamera(aspect, domElement) {
  const camera = new THREE.PerspectiveCamera(42, aspect, 0.2, 160);
  const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));

  const state = {
    mode: 'arena', // 'arena' | 'hero' | 'anna' | 'orbit'
    yaw: 0.0,
    pitch: 0.56,
    distance: 15.8,
    targetYaw: 0.0,
    targetPitch: 0.56,
    targetDistance: 15.8,
    target: new THREE.Vector3(0, 1.35, 0),
    desiredTarget: new THREE.Vector3(0, 1.35, 0),
    autoOrbit: false,
    dragging: false,
    lastX: 0,
    lastY: 0,
    controlledPoints: [],
    minControlledDist: 0,
    sensitivity: 1, // settings multiplier on drag-orbit speed (default feel = 1)
  };

  const _v = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _shift = new THREE.Vector3();

  const PRESETS = {
    arena: { yaw: 0.0, pitch: 0.54, distance: 15.6, target: new THREE.Vector3(0, 1.25, 0.1) },
    hero: { yaw: 0.65, pitch: 0.24, distance: 5.2, target: new THREE.Vector3(-2.8, 1.55, 0.6) },
    anna: { yaw: -0.65, pitch: 0.24, distance: 5.2, target: new THREE.Vector3(2.8, 1.55, -0.4) },
  };

  function setPreset(name) {
    if (name === 'orbit') {
      state.mode = 'orbit';
      state.autoOrbit = true;
      state.targetPitch = 0.42;
      state.targetDistance = 14.5;
      state.desiredTarget.set(0, 1.4, 0);
      return;
    }
    const preset = PRESETS[name] || PRESETS.arena;
    state.mode = name;
    state.autoOrbit = false;
    state.targetYaw = preset.yaw;
    state.targetPitch = preset.pitch;
    state.targetDistance = preset.distance;
    state.desiredTarget.copy(preset.target);
  }

  // Camera right/up axes for the current yaw/pitch (matches positionCamera).
  function orbitAxes(yaw, pitch) {
    const cosPitch = Math.cos(pitch);
    const sinPitch = Math.sin(pitch);
    const sinYaw = Math.sin(yaw);
    const cosYaw = Math.cos(yaw);
    _right.set(cosYaw, 0, -sinYaw);
    _up.set(sinYaw * sinPitch, cosPitch, cosYaw * sinPitch);
    // Direction from target toward camera:
    return _v.set(sinYaw * cosPitch, sinPitch, cosYaw * cosPitch);
  }

  function updateTargets(positions, controlledPoints) {
    if (controlledPoints) state.controlledPoints = controlledPoints;
    if (state.mode !== 'arena' || state.autoOrbit || !positions || positions.length === 0) {
      return;
    }
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    const center = new THREE.Vector3();

    for (const p of positions) {
      center.add(p);
      min.min(p);
      max.max(p);
    }
    center.divideScalar(positions.length);
    state.desiredTarget.set(center.x, Math.max(1.1, center.y + 1.15), center.z);

    let distance = state.targetDistance;
    if (!state.dragging) {
      const span = min.distanceTo(max);
      distance = THREE.MathUtils.clamp(11.8 + span * 0.72, 12.2, 34);
    }

    // Controlled-player guarantee (analytic pass): keep the controlled
    // fighter's centroid within the central half of the view at the planned
    // distance, and raise the distance to whatever fits the whole body
    // inside the safe box. update()'s hard clamp mops up residuals from
    // smoothing lag, drag-orbit and fast throws on the same frame.
    state.minControlledDist = 0;
    const pts = state.controlledPoints;
    if (pts && pts.length > 0) {
      const toCamera = orbitAxes(state.yaw, state.pitch).clone();
      const right = _right.clone();
      const up = _up.clone();
      const tanH = tanHalfFov * camera.aspect;
      const tanV = tanHalfFov;

      // Controlled centroid (mean of body points ~ torso centre).
      const cc = new THREE.Vector3();
      for (const p of pts) cc.add(_v.set(p.x, p.y, p.z));
      cc.divideScalar(pts.length);

      // Shift the desired target toward the controlled centroid when it sits
      // outside the central 50% of the view at the planned distance.
      const d = cc.clone().sub(state.desiredTarget);
      const depthC = Math.max(1, distance - d.dot(toCamera));
      const limX = 0.5 * tanH * depthC;
      const limY = 0.5 * tanV * depthC;
      const offX = d.dot(right);
      const offY = d.dot(up);
      const exX = offX - THREE.MathUtils.clamp(offX, -limX, limX);
      const exY = offY - THREE.MathUtils.clamp(offY, -limY, limY);
      if (exX !== 0 || exY !== 0) {
        state.desiredTarget.addScaledVector(right, exX).addScaledVector(up, exY);
      }

      // Minimum distance that fits every controlled body point in the safe
      // box around the (shifted) target. depth(point) = D - along, where
      // along = dot(point - target, toCamera), hence D >= along + |off|/lim.
      let required = 0;
      for (const p of pts) {
        _shift.set(p.x, p.y, p.z).sub(state.desiredTarget);
        const along = _shift.dot(toCamera);
        const needX = along + Math.abs(_shift.dot(right)) / (SAFE_NDC * tanH);
        const needY = along + Math.abs(_shift.dot(up)) / (SAFE_NDC * tanV);
        required = Math.max(required, needX, needY);
      }
      state.minControlledDist = THREE.MathUtils.clamp(required, 0, MAX_GUARANTEE_DIST);
      distance = Math.max(distance, state.minControlledDist);
    }
    state.targetDistance = distance;
  }

  function onPointerDown(e) {
    state.dragging = true;
    state.autoOrbit = false;
    state.lastX = e.clientX;
    state.lastY = e.clientY;
    if (domElement.setPointerCapture) {
      try {
        domElement.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture isn't supported
      }
    }
  }

  function onPointerMove(e) {
    if (!state.dragging) return;
    const dx = e.clientX - state.lastX;
    const dy = e.clientY - state.lastY;
    state.lastX = e.clientX;
    state.lastY = e.clientY;

    const sens = state.sensitivity || 1;
    state.targetYaw -= dx * 0.0065 * sens;
    state.targetPitch = THREE.MathUtils.clamp(state.targetPitch + dy * 0.0055 * sens, 0.14, 1.18);
  }

  function onPointerUp(e) {
    state.dragging = false;
    if (domElement.releasePointerCapture) {
      try {
        domElement.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }
  }

  function onWheel(e) {
    e.preventDefault();
    state.targetDistance = THREE.MathUtils.clamp(state.targetDistance + e.deltaY * 0.01, 4.0, 40.0);
  }

  domElement.addEventListener('pointerdown', onPointerDown);
  domElement.addEventListener('pointermove', onPointerMove);
  domElement.addEventListener('pointerup', onPointerUp);
  domElement.addEventListener('pointercancel', onPointerUp);
  domElement.addEventListener('wheel', onWheel, { passive: false });

  function positionCamera() {
    const cosPitch = Math.cos(state.pitch);
    const x = state.target.x + Math.sin(state.yaw) * cosPitch * state.distance;
    const y = state.target.y + Math.sin(state.pitch) * state.distance;
    const z = state.target.z + Math.cos(state.yaw) * cosPitch * state.distance;

    camera.position.set(x, y, z);
    camera.lookAt(state.target);
    camera.updateMatrixWorld();
  }

  /**
   * Hard same-frame clamp: project every controlled body point with the
   * actual camera and, if any point lies outside the safe NDC box, shift the
   * target (and its desired twin, so smoothing doesn't fight it) toward the
   * point along the camera right/up axes. Points on both sides at once (or a
   * point behind the camera) are resolved by pulling the distance back.
   * Runs after smoothing/positioning, so fast throws and teleports are
   * caught the same frame they would leave the view.
   */
  function enforceControlledVisible() {
    const pts = state.controlledPoints;
    if (!pts || pts.length === 0) return;
    if (state.mode !== 'arena' && !state.dragging) return;
    const tanV = tanHalfFov;
    const tanH = tanHalfFov * camera.aspect;

    for (let iter = 0; iter < 4; iter++) {
      positionCamera();
      const m = camera.matrixWorld.elements;
      _right.set(m[0], m[1], m[2]).normalize();
      _up.set(m[4], m[5], m[6]).normalize();

      let shiftR = 0;
      let shiftU = 0;
      let posXR = false, negXR = false, posYU = false, negYU = false;
      let distFactor = 1;
      let behind = null;

      for (const p of pts) {
        _v.set(p.x, p.y, p.z).applyMatrix4(camera.matrixWorldInverse);
        const depth = -_v.z;
        if (depth < 1.2) { behind = p; continue; }
        const limX = SAFE_NDC * tanH * depth;
        const limY = SAFE_NDC * tanV * depth;
        const ex = _v.x - THREE.MathUtils.clamp(_v.x, -limX, limX);
        const ey = _v.y - THREE.MathUtils.clamp(_v.y, -limY, limY);
        if (ex > 0) posXR = true; else if (ex < 0) negXR = true;
        if (ey > 0) posYU = true; else if (ey < 0) negYU = true;
        if (Math.abs(ex) > Math.abs(shiftR)) shiftR = ex;
        if (Math.abs(ey) > Math.abs(shiftU)) shiftU = ey;
        if (ex !== 0) distFactor = Math.max(distFactor, Math.abs(_v.x) / limX);
        if (ey !== 0) distFactor = Math.max(distFactor, Math.abs(_v.y) / limY);
      }

      if (behind) {
        // Point at/behind the camera plane: jump the target onto the point
        // (already lost from view, so an aggressive snap is correct) and make
        // sure the camera is far enough back to fit the body.
        _shift.set(behind.x, behind.y, behind.z).sub(state.target);
        state.target.add(_shift);
        state.desiredTarget.add(_shift);
        const need = Math.min(MAX_GUARANTEE_DIST, state.target.distanceTo(_v.set(behind.x, behind.y, behind.z)) + 4);
        state.distance = Math.max(state.distance, need);
        state.targetDistance = Math.max(state.targetDistance, state.distance);
        state.minControlledDist = Math.max(state.minControlledDist, state.distance);
        continue;
      }

      const conflict = (posXR && negXR) || (posYU && negYU);
      if (shiftR === 0 && shiftU === 0 && !conflict) break;

      if (shiftR !== 0 || shiftU !== 0) {
        _shift.set(0, 0, 0).addScaledVector(_right, shiftR).addScaledVector(_up, shiftU);
        state.target.add(_shift);
        state.desiredTarget.add(_shift);
      }
      if (conflict && distFactor > 1) {
        state.distance = Math.min(MAX_GUARANTEE_DIST, state.distance * distFactor * 1.03);
        state.targetDistance = Math.max(state.targetDistance, state.distance);
        state.minControlledDist = Math.max(state.minControlledDist, state.distance);
      }
    }
    positionCamera();
  }

  function update(dt) {
    if (state.autoOrbit) {
      state.targetYaw += dt * 0.34;
    }

    const smooth = 1 - Math.exp(-dt * 6.5);
    state.yaw += (state.targetYaw - state.yaw) * smooth;
    state.pitch += (state.targetPitch - state.pitch) * smooth;
    state.distance += (state.targetDistance - state.distance) * smooth;
    state.target.lerp(state.desiredTarget, smooth);

    positionCamera();
    enforceControlledVisible();
  }

  function resize(newAspect) {
    camera.aspect = newAspect;
    camera.updateProjectionMatrix();
  }

  function dispose() {
    domElement.removeEventListener('pointerdown', onPointerDown);
    domElement.removeEventListener('pointermove', onPointerMove);
    domElement.removeEventListener('pointerup', onPointerUp);
    domElement.removeEventListener('pointercancel', onPointerUp);
    domElement.removeEventListener('wheel', onWheel);
  }

  // Initialize camera immediately at arena view
  setPreset('arena');
  state.yaw = state.targetYaw;
  state.pitch = state.targetPitch;
  state.distance = state.targetDistance;
  state.target.copy(state.desiredTarget);
  update(0.016);

  return {
    camera,
    setPreset,
    setSensitivity: (v) => { state.sensitivity = Math.max(0.5, Math.min(1.5, Number(v) || 1)); },
    getSensitivity: () => state.sensitivity || 1,
    updateTargets,
    update,
    resize,
    dispose,
    getMode: () => (state.autoOrbit ? 'orbit' : state.mode),
    // Debug/testing handle (projection checks, camera-state assertions)
    getState: () => ({
      mode: state.mode,
      yaw: state.yaw,
      pitch: state.pitch,
      distance: state.distance,
      targetDistance: state.targetDistance,
      target: state.target.toArray(),
      desiredTarget: state.desiredTarget.toArray(),
      dragging: state.dragging,
    }),
  };
}
