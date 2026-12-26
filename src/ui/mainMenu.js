/**
 * Main menu system: main menu, settings, interactive How-to-Play (with a
 * live practice mode), credits, and the synchronized match-results screen.
 *
 * Navigation state is intentionally tiny: one overlay with sub-views
 * (main/settings/howto/credits), a separate results modal, and a practice
 * chip. All game-effect actions are delegated to main.js via `actions`.
 * The online lobby overlay (onlineLobby.js) remains the owner of room
 * screens; this menu hands off to it and hides itself.
 */
import { GRAPHICS_PRESETS } from './settings.js';

const ROSTER = [
  { name: 'CHAI WALA', color: '#d92638' },
  { name: 'KBC WALA', color: '#ff9f1c' },
  { name: 'DHAI KILO KA HAATH', color: '#00a896' },
  { name: 'CHAMPAK CHACHA', color: '#6c5ce7' },
  { name: 'PATHAAN', color: '#c9a24b' },
];

const PRACTICE_STEPS = [
  { id: 'move', title: 'Move', hint: 'WASD, left stick, or the touch stick', keys: ['KeyW', 'KeyA', 'KeyS', 'KeyD'] },
  { id: 'jump', title: 'Jump', hint: 'Space', keys: ['Space'] },
  { id: 'punch', title: 'Punch', hint: 'J — the bot is parked in front of you', keys: ['KeyJ'] },
  { id: 'grab', title: 'Grab', hint: 'Hold K next to the bot to hoist them overhead', keys: ['KeyK'] },
  { id: 'throw', title: 'Throw', hint: 'While holding them, press J to hurl them off!', keys: ['KeyJ'] },
  { id: 'escape', title: 'Escape a grab', hint: 'Grabbed? Mash Space / K to break free!', keys: ['Space', 'KeyK'] },
];

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '&gt;': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function connText(state) {
  switch (state) {
    case 'connecting': return 'Connecting to online server…';
    case 'online': return 'Connected to online server';
    case 'reconnecting': return 'Reconnecting…';
    case 'error': return 'Online connection problem';
    case 'superseded': return 'Taken over by another tab';
    default: return 'Online: not connected yet';
  }
}

// --- Simple animated stick-figure demos for How-to-Play -------------------
function demoSvg(id) {
  const F = (cls, color) => `
    <g class="fig ${cls}">
      <circle cx="0" cy="-34" r="8" fill="#f2c29b" stroke="#231a16" stroke-width="3"/>
      <line x1="0" y1="-26" x2="0" y2="-6" stroke="${color}" stroke-width="7" stroke-linecap="round"/>
      <line class="arm-a" x1="0" y1="-22" x2="-10" y2="-10" stroke="${color}" stroke-width="5" stroke-linecap="round"/>
      <line class="arm-b" x1="0" y1="-22" x2="10" y2="-10" stroke="${color}" stroke-width="5" stroke-linecap="round"/>
      <line class="leg-a" x1="0" y1="-6" x2="-8" y2="12" stroke="#231a16" stroke-width="5" stroke-linecap="round"/>
      <line class="leg-b" x1="0" y1="-6" x2="8" y2="12" stroke="#231a16" stroke-width="5" stroke-linecap="round"/>
    </g>`;
  const ground = '<line x1="6" y1="72" x2="154" y2="72" stroke="#231a16" stroke-width="3" stroke-linecap="round" opacity="0.35"/>';
  switch (id) {
    case 'move':
      return `<svg class="demo" viewBox="0 0 160 84" aria-hidden="true">${ground}<g transform="translate(46,60)">${F('demo-walk', '#d92638')}</g><path d="M104 58 h26 m-8 -6 l8 6 -8 6" fill="none" stroke="#ff9f1c" stroke-width="4" stroke-linecap="round"/></svg>`;
    case 'jump':
      return `<svg class="demo" viewBox="0 0 160 84" aria-hidden="true"><ellipse class="demo-shadow" cx="80" cy="72" rx="16" ry="3.5" fill="#231a16" opacity="0.3"/>${ground}<g transform="translate(80,60)">${F('demo-jump', '#d92638')}</g></svg>`;
    case 'punch':
      return `<svg class="demo" viewBox="0 0 160 84" aria-hidden="true">${ground}<g transform="translate(52,60)">${F('demo-fighter', '#d92638')}</g><g class="demo-punch-arm"><line x1="52" y1="38" x2="84" y2="34" stroke="#d92638" stroke-width="6" stroke-linecap="round"/></g><g class="demo-impact" transform="translate(98,32)"><path d="M0 -10 V10 M-10 0 H10 M-7 -7 L7 7 M7 -7 L-7 7" stroke="#ff9f1c" stroke-width="4" stroke-linecap="round"/></g><g transform="translate(114,60) rotate(10)">${F('demo-victim', '#00a896')}</g></svg>`;
    case 'grab':
      return `<svg class="demo" viewBox="0 0 160 84" aria-hidden="true">${ground}<g transform="translate(80,60)">${F('demo-lift', '#d92638')}</g><g transform="translate(80,20)"><g class="demo-lifted">${F('', '#00a896')}</g></g></svg>`;
    case 'throw':
      return `<svg class="demo" viewBox="0 0 160 84" aria-hidden="true">${ground}<path d="M62 52 Q 105 4 142 40" fill="none" stroke="#ff9f1c" stroke-width="4" stroke-dasharray="2 8" stroke-linecap="round"/><g transform="translate(46,60)">${F('demo-fighter', '#d92638')}</g><g transform="translate(112,26)"><g class="demo-thrown">${F('', '#00a896')}</g></g></svg>`;
    case 'escape':
      return `<svg class="demo" viewBox="0 0 160 84" aria-hidden="true">${ground}<g transform="translate(62,60)">${F('demo-struggle', '#d92638')}</g><g transform="translate(98,60)">${F('', '#00a896')}</g><g class="demo-burst" transform="translate(80,26)"><path d="M-14 0 H-6 M6 0 H14 M0 -12 V-5 M0 5 V12" stroke="#d92638" stroke-width="4" stroke-linecap="round"/></g></svg>`;
    case 'win':
      return `<svg class="demo" viewBox="0 0 160 84" aria-hidden="true">${ground}<g transform="translate(80,58)"><path d="M-14 -30 h28 v10 a14 14 0 0 1 -28 0 z" fill="#ff9f1c" stroke="#231a16" stroke-width="3"/><path d="M-14 -26 h-8 a8 8 0 0 0 8 10 M14 -26 h8 a8 8 0 0 1 -8 10" fill="none" stroke="#231a16" stroke-width="3"/><rect x="-3" y="-8" width="6" height="10" fill="#231a16"/><rect x="-11" y="2" width="22" height="5" rx="2" fill="#231a16"/><circle cx="-34" cy="-14" r="6" fill="#d92638"/><circle cx="34" cy="-14" r="6" fill="#ff9f1c"/><circle cx="0" cy="-44" r="6" fill="#00a896"/></g></svg>`;
    default: return '';
  }
}

const HOWTO_STEPS = [
  { id: 'move', title: 'Movement', keys: 'WASD', text: 'Run around the arena with WASD (or the left stick / touch stick). Your momentum matters — a running punch hits much harder.' },
  { id: 'jump', title: 'Jumping', keys: 'Space', text: 'Press Space to jump. Jump onto platforms, dodge punches, and use it to recover your balance after a big hit.' },
  { id: 'punch', title: 'Punching', keys: 'J', text: 'Press J to swing. Land hits to wobble opponents — a heavy hit can launch them. Watch for SPECIAL READY, then press L.' },
  { id: 'grab', title: 'Grabbing', keys: 'Hold K', text: 'Hold K next to an opponent to hoist them overhead. While carrying them you move slower, and they struggle to escape.' },
  { id: 'throw', title: 'Throwing', keys: 'J while holding', text: 'Press J while holding someone to hurl them. Let go of K instead to simply drop them. Aim for the edge!' },
  { id: 'escape', title: 'Escaping grabs', keys: 'Mash Space / K', text: 'Hoisted overhead? Mash Space and K as fast as you can — fill the escape meter before your captor dumps you over the edge.' },
  { id: 'win', title: 'Winning', keys: 'Best of 3', text: 'Knock every rival off the arena to take the round. Win 2 rounds to take the match. Beware: the edges are close everywhere.' },
];

export function createMainMenu(rootEl, actions) {
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <div class="menu-root" data-role="menu-root" hidden>
      <div class="menu-bg"></div>
      <div class="menu-scrim"></div>
      <div class="menu-panel" role="dialog" aria-label="Main menu">
        <section data-view="main">
          <h1 class="menu-title">DESI<br><span>AKHAADA</span></h1>
          <p class="menu-tagline">Five fighters. One rooftop. No mercy — just chappals.</p>
          <div class="menu-roster">${ROSTER.map((r) => `<span class="menu-chip" style="--chip:${r.color}"><i></i>${r.name}</span>`).join('')}</div>
          <div class="menu-buttons">
            <button type="button" class="menu-btn primary" data-act="setup-open" data-role="play-local-btn">▶ Play vs Bots</button>
            <button type="button" class="menu-btn" data-act="create-room">🏠 Create Room</button>
            <button type="button" class="menu-btn" data-act="join-room">🔑 Join Room</button>
            <button type="button" class="menu-btn" data-act="settings">⚙ Settings</button>
            <button type="button" class="menu-btn" data-act="howto">❓ How to Play</button>
            <button type="button" class="menu-btn" data-act="credits">🎬 Credits</button>
            <button type="button" class="menu-btn ghost" data-act="resume" data-role="resume-btn">↩ Back to Game</button>
          </div>
          <p class="menu-conn" data-role="menu-conn"></p>
          <p class="menu-foot">Best of 3 rounds · Ring-outs only · Up to 5 players online</p>
        </section>

        <section data-view="pause" hidden>
          <h2 class="menu-h2">⏸ Paused</h2>
          <p class="menu-tagline" data-role="pause-note"></p>
          <div class="menu-buttons">
            <button type="button" class="menu-btn primary" data-act="resume">▶ Resume</button>
            <button type="button" class="menu-btn" data-act="pause-settings">⚙ Settings</button>
            <button type="button" class="menu-btn danger-line" data-act="pause-home" data-role="pause-home-btn">🏠 Back to Menu</button>
          </div>
          <p class="menu-foot">Press <kbd>Esc</kbd> to resume</p>
        </section>

        <section data-view="setup" hidden>
          <h2 class="menu-h2">▶ Play vs Bots</h2>
          <p class="menu-tagline">Pick your fighter and how many bots join the brawl — 5 fighters max in the arena.</p>
          <div class="setup-chars">
            ${ROSTER.map((r, i) => `<button type="button" class="setup-char" data-act="setup-char" data-char="${i}" style="--chip:${r.color}"><span class="setup-swatch"></span><strong>${r.name}</strong><span class="setup-you" data-role="setup-you-${i}" hidden>YOU</span></button>`).join('')}
          </div>
          <div class="setup-bots-row">
            <button type="button" class="menu-btn stepper" data-act="bots-dec" aria-label="Fewer bots">−</button>
            <div class="setup-bots-label" data-role="setup-bots-label"></div>
            <button type="button" class="menu-btn stepper" data-act="bots-inc" aria-label="More bots">+</button>
          </div>
          <button type="button" class="menu-btn primary" data-act="setup-start">▶ Start Match</button>
          <button type="button" class="menu-btn back-btn" data-act="back">← Back</button>
        </section>

        <section data-view="settings" hidden>
          <h2 class="menu-h2">⚙ Settings</h2>
          <div class="settings-scroll">
            <h3>Audio</h3>
            <label class="set-row"><span>Master volume</span><input type="range" min="0" max="100" data-set="master"><b data-val="master"></b></label>
            <label class="set-row"><span>Music</span><input type="range" min="0" max="100" data-set="music"><b data-val="music"></b></label>
            <label class="set-row"><span>Sound effects</span><input type="range" min="0" max="100" data-set="sfx"><b data-val="sfx"></b></label>
            <label class="set-row"><span>Character voices</span><input type="range" min="0" max="100" data-set="voice"><b data-val="voice"></b></label>
            <label class="set-check"><input type="checkbox" data-set="muted"> Mute all audio</label>

            <h3>Controls</h3>
            <label class="set-row"><span>Movement &amp; camera sensitivity</span><input type="range" min="50" max="150" data-set="sensitivity"><b data-val="sensitivity"></b></label>
            <div class="set-keys">
              <table>
                <tr><th colspan="2">Keyboard — Player 1</th></tr>
                <tr><td>Move</td><td><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></td></tr>
                <tr><td>Jump</td><td><kbd>Space</kbd></td></tr>
                <tr><td>Punch / Throw (while holding)</td><td><kbd>J</kbd></td></tr>
                <tr><td>Hold to grab · release to drop</td><td><kbd>K</kbd></td></tr>
                <tr><td>Special</td><td><kbd>L</kbd></td></tr>
                <tr><th colspan="2">Keyboard — Player 2 (local)</th></tr>
                <tr><td>Move</td><td>Arrow keys</td></tr>
                <tr><td>Jump · Punch · Grab · Special</td><td><kbd>Numpad0</kbd> <kbd>Numpad1</kbd> <kbd>Numpad2</kbd> <kbd>Numpad3</kbd></td></tr>
              </table>
            </div>
            <p class="set-note" data-role="pad-status">Controller: checking…</p>
            <p class="set-note">Gamepad (P1): left stick moves · <b>A</b> jump · <b>B</b> grab · <b>X</b> punch · <b>Y</b> special. Touch: on-screen stick + buttons on phones/tablets.</p>

            <h3>Graphics</h3>
            <label class="set-row"><span>Quality preset</span>
              <select data-set="graphicsPreset">
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select><b></b>
            </label>
            <label class="set-row"><span>Shadows</span>
              <select data-set="shadow">
                <option value="off">Off</option>
                <option value="1024">1024</option>
                <option value="2048">2048</option>
              </select><b></b>
            </label>
            <label class="set-row"><span>Render scale</span><input type="range" min="50" max="100" data-set="renderScale"><b data-val="renderScale"></b></label>
            <label class="set-check"><input type="checkbox" data-set="performanceMode"> Performance mode (low-end devices — forces low settings)</label>
            <button type="button" class="menu-btn small danger-line" data-act="reset-settings">Reset settings to defaults</button>
          </div>
          <button type="button" class="menu-btn back-btn" data-act="back">← Back</button>
        </section>

        <section data-view="howto" hidden>
          <h2 class="menu-h2">❓ How to Play</h2>
          <div class="settings-scroll">
            <p class="menu-tagline">Learn the moves, then practice them live against a bot.</p>
            ${HOWTO_STEPS.map((s, i) => `
              <article class="howto-card">
                ${demoSvg(s.id)}
                <div>
                  <h4>${i + 1}. ${s.title} <span class="howto-keys">${s.keys}</span></h4>
                  <p>${s.text}</p>
                  ${i < PRACTICE_STEPS.length ? `<button type="button" class="menu-btn small" data-act="practice" data-step="${i}">🎯 Practice this</button>` : ''}
                </div>
              </article>`).join('')}
            <button type="button" class="menu-btn primary" data-act="practice" data-step="0">🎯 Start full practice</button>
          </div>
          <button type="button" class="menu-btn back-btn" data-act="back">← Back</button>
        </section>

        <section data-view="credits" hidden>
          <h2 class="menu-h2">🎬 Credits</h2>
          <div class="settings-scroll credits-body">
            <p class="credits-title">DESI AKHAADA</p>
            <p>A five-fighter ragdoll party brawler across a Jaipur rooftop, a wedding venue, a railway station and an Indian bazaar.</p>
            <p><b>Fighters:</b> CHAI WALA · KBC WALA · DHAI KILO KA HAATH · CHAMPAK CHACHA · PATHAAN</p>
            <p><b>Built with:</b> Three.js rendering, Rapier physics, and a dedicated Node multiplayer server (private rooms with 6-character codes — no player device runs the physics).</p>
            <p><b>Voice clips &amp; faces:</b> fan-made caricatures, used lovingly and without permission.</p>
            <p class="menu-foot">Press <kbd>Esc</kbd> in a match to pause — Resume, Settings, or Back to Menu.</p>
          </div>
          <button type="button" class="menu-btn back-btn" data-act="back">← Back</button>
        </section>
      </div>
    </div>

    <div class="results-root" data-role="results" hidden>
      <div class="results-panel" role="dialog" aria-label="Match results">
        <p class="results-eyebrow" data-role="results-eyebrow">MATCH OVER</p>
        <h2 class="results-winner" data-role="results-winner"></h2>
        <p class="results-rounds" data-role="results-rounds"></p>
        <ol class="results-list" data-role="results-list"></ol>
        <p class="results-hint" data-role="results-hint"></p>
        <div class="results-buttons" data-role="results-buttons"></div>
      </div>
    </div>

    <div class="practice-chip" data-role="practice" hidden>
      <strong data-role="practice-title"></strong>
      <span data-role="practice-hint"></span>
      <span class="practice-count" data-role="practice-count"></span>
      <button type="button" class="menu-btn tiny" data-act="practice-skip">Skip ⏭</button>
      <button type="button" class="menu-btn tiny danger-line" data-act="practice-exit">Exit</button>
    </div>`;
  rootEl.appendChild(wrap);

  const $ = (sel) => wrap.querySelector(sel);
  const menuRoot = $('[data-role="menu-root"]');
  const resultsRoot = $('[data-role="results"]');
  const practiceChip = $('[data-role="practice"]');

  let view = 'main';
  let returnTo = 'main';
  let remoteRematchReady = false;
  let setupSlot = 0;
  let setupBots = 4;

  function refreshSetup() {
    wrap.querySelectorAll('[data-act="setup-char"]').forEach((el) => {
      const s = parseInt(el.dataset.char, 10);
      el.classList.toggle('is-selected', s === setupSlot);
      const you = el.querySelector('.setup-you');
      if (you) you.hidden = s !== setupSlot;
    });
    const lab = $('[data-role="setup-bots-label"]');
    if (lab) lab.textContent = `${setupBots} bot${setupBots === 1 ? '' : 's'} · ${setupBots + 1} fighters`;
    const dec = $('[data-act="bots-dec"]'), inc = $('[data-act="bots-inc"]');
    if (dec) dec.disabled = setupBots <= 1;
    if (inc) inc.disabled = setupBots >= 4;
  }

  function showView(v) {
    view = v;
    wrap.querySelectorAll('[data-view]').forEach((el) => { el.hidden = el.dataset.view !== v; });
    if (v === 'main') refreshMain();
    if (v === 'settings') refreshSettings();
    if (v === 'setup') refreshSetup();
    if (v === 'pause') refreshPause();
  }
  function open(v = 'main', opts = {}) {
    if (practice) return;
    menuRoot.hidden = false;
    if (opts.returnTo) returnTo = opts.returnTo;
    showView(v);
    actions.onMenuOpen?.();
  }
  function hide() {
    if (menuRoot.hidden) return;
    menuRoot.hidden = true;
    actions.onMenuClose?.();
  }
  function isOpen() { return !menuRoot.hidden; }

  function refreshMain() {
    const ctx = actions.getMenuContext?.() || {};
    $('[data-role="menu-conn"]').textContent = '● ' + connText(ctx.connState);
    const resume = $('[data-role="resume-btn"]');
    if (resume) resume.hidden = !ctx.showResume;
  }

  // In-match Esc menu: Resume / Settings / Back to Menu. Locally the sim
  // freezes behind it (menu-open pause); online the match keeps running.
  function refreshPause() {
    const ctx = actions.getMenuContext?.() || {};
    const online = !!ctx.role;
    const note = $('[data-role="pause-note"]');
    if (note) note.textContent = online
      ? 'Online match — the fight keeps going behind this menu. Back to Menu leaves the room.'
      : 'Match paused. Back to Menu ends this match and returns to the main menu.';
    const home = $('[data-role="pause-home-btn"]');
    if (home) home.textContent = online ? '🏠 Back to Menu (leave room)' : '🏠 Back to Menu';
  }
  function isPauseContext() {
    return !menuRoot.hidden && (view === 'pause' || (view === 'settings' && returnTo === 'pause'));
  }

  // --- Settings -------------------------------------------------------------
  function padStatusText() {
    const info = actions.getInputManager?.()?.getGamepadInfo?.();
    if (!info) return 'Controller: not available in this browser.';
    if (info.connected) return `Controller: connected — ${info.id}`;
    return 'Controller: none detected — press any gamepad button, then reopen Settings.';
  }
  function refreshSettings() {
    const s = actions.getSettings?.() || {};
    const pct = (v) => `${Math.round((Number(v) || 0) * 100)}%`;
    for (const k of ['master', 'music', 'sfx', 'voice', 'renderScale']) {
      const input = wrap.querySelector(`[data-set="${k}"]`);
      if (input) input.value = Math.round((Number(s[k]) || 0) * 100);
      const lab = wrap.querySelector(`[data-val="${k}"]`);
      if (lab) lab.textContent = pct(s[k]);
    }
    const sens = wrap.querySelector('[data-set="sensitivity"]');
    if (sens) sens.value = Math.round((Number(s.sensitivity) || 1) * 100);
    const sensLab = wrap.querySelector('[data-val="sensitivity"]');
    if (sensLab) sensLab.textContent = `${Math.round((Number(s.sensitivity) || 1) * 100)}%`;
    const muted = wrap.querySelector('[data-set="muted"]');
    if (muted) muted.checked = !!s.muted;
    const perf = wrap.querySelector('[data-set="performanceMode"]');
    if (perf) perf.checked = !!s.performanceMode;
    const preset = wrap.querySelector('[data-set="graphicsPreset"]');
    if (preset) preset.value = s.graphicsPreset || 'high';
    const shadow = wrap.querySelector('[data-set="shadow"]');
    if (shadow) shadow.value = String(s.shadow || '1024');
    const pad = $('[data-role="pad-status"]');
    if (pad) pad.textContent = padStatusText();
  }

  wrap.addEventListener('input', (e) => {
    const el = e.target;
    const key = el?.dataset?.set;
    if (!key) return;
    if (el.type === 'checkbox') {
      actions.updateSettings?.({ [key]: !!el.checked });
    } else if (el.tagName === 'SELECT') {
      if (key === 'graphicsPreset') {
        const p = GRAPHICS_PRESETS[el.value] || GRAPHICS_PRESETS.high;
        actions.updateSettings?.({ graphicsPreset: el.value, shadow: p.shadow, renderScale: p.renderScale });
      } else {
        actions.updateSettings?.({ [key]: el.value });
      }
      refreshSettings();
    } else {
      const v = Number(el.value) / 100;
      actions.updateSettings?.({ [key]: v });
      const lab = wrap.querySelector(`[data-val="${key}"]`);
      if (lab) lab.textContent = `${Math.round(v * 100)}%`;
    }
  });
  window.addEventListener('gamepadconnected', () => {
    if (!menuRoot.hidden && view === 'settings') refreshSettings();
  });

  // --- Practice mode ----------------------------------------------------------
  let practice = null;
  let practiceTimer = null;

  function teleportBotFront() {
    try {
      const rags = actions.getRagdolls?.();
      if (!rags || rags.length < 2) return;
      const p0 = rags[0].bodies.hips.translation();
      const p1 = rags[1].bodies.hips.translation();
      let dx = p0.x - p1.x, dz = p0.z - p1.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len; dz /= len;
      const tx = p0.x - dx * 1.15, tz = p0.z - dz * 1.15;
      const ddx = tx - p1.x, ddz = tz - p1.z;
      for (const body of Object.values(rags[1].bodies)) {
        if (!body) continue;
        const t = body.translation();
        body.setTranslation({ x: t.x + ddx, y: t.y, z: t.z + ddz }, true);
      }
    } catch { }
  }
  function showPracticeChip() {
    if (!practice) return;
    const step = PRACTICE_STEPS[practice.step];
    if (!step) return;
    practiceChip.hidden = false;
    $('[data-role="practice-title"]').textContent = `Practice ${practice.step + 1}/${PRACTICE_STEPS.length}: ${step.title}`;
    $('[data-role="practice-hint"]').textContent = step.hint;
    $('[data-role="practice-count"]').textContent = step.id === 'escape' ? `mash ${practice.mashes}/5` : '';
  }
  function startPractice(fromStep = 0) {
    const ctx = actions.getMenuContext?.() || {};
    if (ctx.inRoom) {
      actions.notify?.('Leave the online room first — practice is local.');
      return;
    }
    hide();
    actions.enterPractice?.();
    practice = { step: Math.min(Math.max(0, fromStep), PRACTICE_STEPS.length - 1), mashes: 0 };
    showPracticeChip();
    teleportBotFront();
    if (practiceTimer) clearInterval(practiceTimer);
    practiceTimer = setInterval(() => { if (practice) teleportBotFront(); }, 2200);
  }
  function endPractice(completed) {
    if (practiceTimer) { clearInterval(practiceTimer); practiceTimer = null; }
    practice = null;
    practiceChip.hidden = true;
    actions.exitPractice?.();
    if (completed) actions.notify?.('Tutorial complete — you are ready to brawl! 🏆');
    open('main');
  }
  function completePracticeStep() {
    if (!practice) return;
    practice.step++;
    practice.mashes = 0;
    if (practice.step >= PRACTICE_STEPS.length) {
      endPractice(true);
      return;
    }
    showPracticeChip();
    teleportBotFront();
  }
  function practiceKey(code) {
    if (!practice) return;
    const fighters = actions.getFighters?.() || [];
    const step = PRACTICE_STEPS[practice.step];
    if (!step) return;
    if (step.id === 'escape') {
      if (fighters[0]?.grabbed && step.keys.includes(code)) {
        practice.mashes++;
        showPracticeChip();
        if (practice.mashes >= 5) completePracticeStep();
      }
      return;
    }
    if (step.id === 'grab' || step.id === 'throw') return; // combat events only
    if (step.keys.includes(code)) completePracticeStep();
  }
  window.addEventListener('keydown', (e) => {
    if (practice) practiceKey(e.code);
  });
  for (const [btnId, code] of [['touchBtn_jump', 'Space'], ['touchBtn_punch', 'KeyJ'], ['touchBtn_grab', 'KeyK'], ['touchBtn_special', 'KeyL']]) {
    const el = document.getElementById(btnId);
    if (el) el.addEventListener('pointerdown', () => practiceKey(code));
  }
  const joyEl = document.getElementById('touchJoystick');
  if (joyEl) joyEl.addEventListener('pointerdown', () => practiceKey('KeyW'));

  function onCombatEvent(ev) {
    if (!practice || !ev) return;
    const step = PRACTICE_STEPS[practice.step];
    if (!step) return;
    if (step.id === 'jump' && ev.type === 'jump' && ev.slot === 0) completePracticeStep();
    else if (step.id === 'punch' && ev.type === 'punch' && ev.attacker === 0) completePracticeStep();
    else if (step.id === 'grab' && ev.type === 'grab' && ev.attacker === 0) completePracticeStep();
    else if (step.id === 'throw' && ev.type === 'throw' && ev.attacker === 0) completePracticeStep();
    else if (step.id === 'escape' && ev.type === 'escape' && ev.victim === 0) completePracticeStep();
  }

  // --- Results screen -----------------------------------------------------------
  function showResults(data) {
    if (!data) return;
    remoteRematchReady = false;
    resultsRoot.hidden = false;
    $('[data-role="results-eyebrow"]').textContent = data.roomCode ? `ROOM ${data.roomCode} · MATCH OVER` : 'MATCH OVER';
    $('[data-role="results-winner"]').textContent = data.winnerText || 'MATCH OVER';
    $('[data-role="results-rounds"]').textContent = (data.rounds || []).length
      ? 'Rounds: ' + data.rounds.map((r) => `R${r.round} ${r.winnerName}`).join(' · ')
      : '';
    const list = $('[data-role="results-list"]');
    list.innerHTML = (data.rankings || []).map((r, i) => `
      <li class="results-row ${r.you ? 'is-you' : ''} ${r.eliminated ? 'is-out' : ''}">
        <span class="results-rank">${['🥇', '🥈', '🥉', '4th', '5th'][i] || `${i + 1}th`}</span>
        <span class="results-swatch" style="background:${r.color}"></span>
        <strong>${esc(r.name)}</strong>
        <span class="results-badges">${r.host ? '<i>HOST</i>' : ''}${r.you ? '<i>YOU</i>' : ''}</span>
        <span class="results-wins">${'●'.repeat(r.wins || 0)}${'○'.repeat(Math.max(0, 2 - (r.wins || 0)))}</span>
      </li>`).join('');
    const hint = $('[data-role="results-hint"]');
    const btns = $('[data-role="results-buttons"]');
    if (data.context === 'local') {
      hint.textContent = '';
      btns.innerHTML = `
        <button type="button" class="menu-btn primary" data-result="playAgain">↻ Play Again</button>
        <button type="button" class="menu-btn" data-result="menu">☰ Main Menu</button>`;
    } else if (data.context === 'host') {
      hint.textContent = 'Everyone sees these results. Rematch keeps the same room and characters.';
      btns.innerHTML = `
        <button type="button" class="menu-btn primary" data-result="rematch">↻ Rematch</button>
        <button type="button" class="menu-btn" data-result="lobby">🏠 Back to Lobby</button>
        <button type="button" class="menu-btn danger-line" data-result="leave">Leave Room</button>`;
    } else {
      hint.textContent = 'The host controls rematch and returning to the lobby.';
      btns.innerHTML = `
        <button type="button" class="menu-btn" data-result="remoteRematch" data-role="remote-rematch-btn">↻ Rematch</button>
        <button type="button" class="menu-btn" data-result="dismiss">🏠 Back to Lobby</button>
        <button type="button" class="menu-btn danger-line" data-result="leave">Leave Room</button>`;
    }
  }
  function hideResults() { resultsRoot.hidden = true; }
  function isResultsOpen() { return !resultsRoot.hidden; }
  resultsRoot.addEventListener('click', (e) => {
    const btn = e.target.closest?.('[data-result]');
    if (!btn) return;
    const act = btn.dataset.result;
    if (act === 'remoteRematch') {
      remoteRematchReady = !remoteRematchReady;
      btn.classList.toggle('is-active', remoteRematchReady);
      btn.textContent = remoteRematchReady ? '↻ Rematch ✓ Ready' : '↻ Rematch';
      actions.onResultsAction?.('remoteRematch', remoteRematchReady);
      return;
    }
    actions.onResultsAction?.(act, null);
  });

  // --- Main click delegation ------------------------------------------------------
  wrap.addEventListener('click', (e) => {
    const btn = e.target.closest?.('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    switch (act) {
      case 'resume': hide(); break;
      case 'pause-settings': returnTo = 'pause'; showView('settings'); break;
      case 'pause-home': returnTo = 'main'; actions.onPauseBackToMenu?.(); break;
      case 'setup-open': returnTo = 'main'; showView('setup'); break;
      case 'setup-char': setupSlot = parseInt(btn.dataset.char, 10) || 0; refreshSetup(); break;
      case 'bots-dec': setupBots = Math.max(1, setupBots - 1); refreshSetup(); break;
      case 'bots-inc': setupBots = Math.min(4, setupBots + 1); refreshSetup(); break;
      case 'setup-start': actions.onPlayLocal?.({ slot: setupSlot, bots: setupBots }); break;
      case 'create-room': actions.onCreateRoom?.(); break;
      case 'join-room': actions.onJoinRoom?.(); break;
      case 'settings': returnTo = 'main'; showView('settings'); break;
      case 'howto': showView('howto'); break;
      case 'credits': showView('credits'); break;
      case 'back':
        if (view === 'settings' && returnTo === 'close') { hide(); returnTo = 'main'; }
        else showView(returnTo || 'main');
        break;
      case 'reset-settings': actions.resetSettings?.(); refreshSettings(); break;
      case 'practice': startPractice(parseInt(btn.dataset.step || '0', 10)); break;
      case 'practice-skip': completePracticeStep(); break;
      case 'practice-exit': endPractice(false); break;
    }
  });

  // --- Escape / navigation ---------------------------------------------------------
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Escape') return;
    if (practice) { endPractice(false); return; }
    if (isResultsOpen()) return;
    const ctx = actions.getMenuContext?.() || {};
    if (!menuRoot.hidden) {
      if (view === 'pause') { hide(); return; } // Esc in pause menu = Resume
      if (view !== 'main') showView(view === 'settings' && returnTo === 'close' ? 'main' : (returnTo || 'main'));
      else if (view === 'main' && returnTo === 'close') { hide(); returnTo = 'main'; }
      else hide();
      return;
    }
    // Menu closed: Esc during a match opens the pause menu (Resume /
    // Settings / Back to Menu); otherwise it opens the main menu.
    if (ctx.role) { open('pause'); return; }
    if (!ctx.inRoom && !ctx.onlineUiOpen) open(ctx.inMatch ? 'pause' : 'main');
  });

  return {
    open,
    hide,
    isOpen,
    getRootEl: () => menuRoot,
    showResults,
    hideResults,
    isResultsOpen,
    onCombatEvent,
    isPracticeActive: () => !!practice,
    isPauseContext,
    refreshMain,
    // Debug/testing handles
    getView: () => view,
    getReturnTo: () => returnTo,
    getSetup: () => ({ slot: setupSlot, bots: setupBots }),
    startPractice,
  };
}
