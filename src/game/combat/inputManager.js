/**
 * Data-driven keyboard input manager reading bindings from src/game/config.js.
 * Separates continuous held actions (move) from edge-triggered actions (jump/punch/grab/special).
 */
export function createInputManager(bindingsMap) {
  const heldCodes = new Set();
  const justPressedCodes = new Set();

  const preventCodes = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

  function onKeyDown(e) {
    if (preventCodes.has(e.code)) {
      e.preventDefault();
    }
    if (!heldCodes.has(e.code)) {
      justPressedCodes.add(e.code);
    }
    heldCodes.add(e.code);
  }

  function onKeyUp(e) {
    heldCodes.delete(e.code);
  }

  function onBlur() {
    heldCodes.clear();
    justPressedCodes.clear();
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  // --- Touch controls for P1 (optional DOM in index.html; joystick is analog,
  // buttons are edge-triggered exactly like keyboard just-pressed) ---
  const touch = { moveX: 0, moveZ: 0 };
  const touchPressed = new Set();
  const touchHeld = new Set();
  const touchUnbind = [];
  function bindTouchElement(el, type, fn) {
    if (!el) return;
    el.addEventListener(type, fn);
    touchUnbind.push(() => el.removeEventListener(type, fn));
  }
  // --- Settings sensitivity (0.5..1.5; 1 = untouched legacy feel) ---
  let sensitivity = 1;
  function setSensitivity(v) {
    sensitivity = Math.max(0.5, Math.min(1.5, Number(v) || 1));
  }
  function getSensitivity() { return sensitivity; }

  // --- Gamepad (P1): left stick moves; standard mapping A=jump, B=grab,
  // X=punch, Y=special. Edge-detected like keyboard just-pressed. ---
  const padPrev = new Array(16).fill(false);
  function pollGamepad() {
    try {
      const gps = navigator.getGamepads ? navigator.getGamepads() : [];
      for (let i = 0; i < gps.length; i++) {
        if (gps[i] && gps[i].connected) return gps[i];
      }
    } catch { }
    return null;
  }
  function getGamepadInfo() {
    const gp = pollGamepad();
    return gp ? { connected: true, id: gp.id, index: gp.index } : { connected: false, id: null, index: -1 };
  }
  function sampleGamepad() {
    const out = { moveX: 0, moveZ: 0, active: false, jump: false, punch: false, grab: false, grabHeld: false, special: false };
    const gp = pollGamepad();
    if (!gp) return out;
    const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
    const dz = 0.18;
    const m = Math.hypot(ax, ay);
    if (m > dz) {
      const s = Math.min(1, (m - dz) / (1 - dz)) / (m || 1);
      out.moveX = ax * s;
      out.moveZ = ay * s;
      out.active = true;
    }
    const btn = (i) => !!(gp.buttons[i] && gp.buttons[i].pressed);
    const edge = (i) => {
      const now = btn(i);
      const was = !!padPrev[i];
      padPrev[i] = now;
      if (now) out.active = true;
      return now && !was;
    };
    out.jump = edge(0);
    out.grab = edge(1);
    out.grabHeld = btn(1);
    out.punch = edge(2);
    out.special = edge(3);
    return out;
  }

  function bindTouchControls() {
    const joy = document.getElementById('touchJoystick');
    const knob = document.getElementById('touchKnob');
    if (joy && knob) {
      let activeId = null;
      const setFromEvent = (e) => {
        const r = joy.getBoundingClientRect();
        const w = r.width || 118, h = r.height || 118;
        let dx = (e.clientX - (r.left + w / 2)) / (w / 2);
        let dy = (e.clientY - (r.top + h / 2)) / (h / 2);
        const m = Math.hypot(dx, dy);
        if (m > 1) { dx /= m; dy /= m; }
        touch.moveX = dx;
        touch.moveZ = dy;
        knob.style.transform = 'translate(' + (dx * 32).toFixed(1) + 'px,' + (dy * 32).toFixed(1) + 'px)';
      };
      const onDown = (e) => {
        activeId = e.pointerId;
        try { joy.setPointerCapture(e.pointerId); } catch { /* noop */ }
        setFromEvent(e);
        e.preventDefault();
      };
      const onMove = (e) => { if (e.pointerId === activeId) setFromEvent(e); };
      const onUp = (e) => {
        if (e.pointerId === activeId) {
          activeId = null;
          touch.moveX = 0;
          touch.moveZ = 0;
          knob.style.transform = 'translate(0px,0px)';
        }
      };
      bindTouchElement(joy, 'pointerdown', onDown);
      bindTouchElement(joy, 'pointermove', onMove);
      bindTouchElement(joy, 'pointerup', onUp);
      bindTouchElement(joy, 'pointercancel', onUp);
    }
    for (const name of ['jump', 'punch', 'grab', 'special']) {
      const btn = document.getElementById('touchBtn_' + name);
      if (!btn) continue;
      const down = (e) => { e.preventDefault(); touchPressed.add(name); touchHeld.add(name); btn.classList.add('is-pressed'); };
      const up = () => { btn.classList.remove('is-pressed'); touchHeld.delete(name); };
      bindTouchElement(btn, 'pointerdown', down);
      bindTouchElement(btn, 'pointerup', up);
      bindTouchElement(btn, 'pointerleave', up);
      bindTouchElement(btn, 'pointercancel', up);
    }
  }
  bindTouchControls();

  function samplePlayer(bindingKey) {
    const b = bindingsMap[bindingKey];
    if (!b) {
      return {
        moveX: 0,
        moveZ: 0,
        jump: false,
        punch: false,
        grab: false,
        grabHeld: false,
        special: false,
      };
    }

    let moveZ =
      (heldCodes.has(b.moveForward) ? -1 : 0) + (heldCodes.has(b.moveBackward) ? 1 : 0);
    let moveX =
      (heldCodes.has(b.moveLeft) ? -1 : 0) + (heldCodes.has(b.moveRight) ? 1 : 0);

    // P1 touch stick overrides keyboard movement while actively deflected.
    if (bindingKey === 'p1' && Math.hypot(touch.moveX, touch.moveZ) > 0.08) {
      moveX = touch.moveX;
      moveZ = touch.moveZ;
    }
    const touchAction = (n) => bindingKey === 'p1' && touchPressed.has(n);

    // Gamepad overrides movement while deflected (same precedence as touch);
    // its buttons OR into the keyboard/touch edges below.
    let pad = null;
    if (bindingKey === 'p1') {
      pad = sampleGamepad();
      if (pad.active && Math.hypot(pad.moveX, pad.moveZ) > 0.08) {
        moveX = pad.moveX;
        moveZ = pad.moveZ;
      }
    }

    // Settings sensitivity scales analog magnitude (skipped at exactly 1 so
    // the default feel is byte-identical to before).
    if (sensitivity !== 1) {
      moveX *= sensitivity;
      moveZ *= sensitivity;
      const len = Math.hypot(moveX, moveZ);
      if (len > 1.414) {
        moveX *= 1.414 / len;
        moveZ *= 1.414 / len;
      }
    }

    return {
      moveX,
      moveZ,
      jump: justPressedCodes.has(b.jump) || touchAction('jump') || !!pad?.jump,
      punch: justPressedCodes.has(b.punch) || touchAction('punch') || !!pad?.punch,
      grab: justPressedCodes.has(b.grab) || touchAction('grab') || !!pad?.grab,
      // Held (not edge) grab state: holding K / the touch GRAB button keeps a
      // grabbed opponent held; letting go drops them (see combatSystem).
      grabHeld: heldCodes.has(b.grab) || (bindingKey === 'p1' && touchHeld.has('grab')) || !!pad?.grabHeld,
      special: justPressedCodes.has(b.special) || touchAction('special') || !!pad?.special,
    };
  }

  function isKeyJustPressed(code) {
    return justPressedCodes.has(code);
  }

  function endStep() {
    justPressedCodes.clear();
    touchPressed.clear();
  }

  function dispose() {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    touchUnbind.forEach((fn) => fn());
    touchPressed.clear();
    touch.moveX = 0;
    touch.moveZ = 0;
  }

  return {
    samplePlayer,
    isKeyJustPressed,
    endStep,
    setSensitivity,
    getSensitivity,
    getGamepadInfo,
    dispose,
  };
}
