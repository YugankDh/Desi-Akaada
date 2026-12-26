/**
 * Entry point (vanilla port of App.jsx + GameCanvas.jsx).
 * Creates the canvas container + HUD, owns the scene manager, formats combat events.
 */
import { createSceneManager } from './game/sceneManager.js';
import { createHUD } from './ui/hud.js';
import { createOnlineClient } from './game/net/onlineClient.js';
import { createOnlineLobby } from './ui/onlineLobby.js';
import { createMainMenu } from './ui/mainMenu.js';
import { loadSettings, saveSettings, DEFAULT_SETTINGS } from './ui/settings.js';

function formatEvent(ev) {
  if (!ev) return '';
  const p = (idx) => `P${idx + 1}`;
  switch (ev.type) {
    case 'punch': return `${p(ev.attacker)} punched ${p(ev.victim)}!`;
    case 'grab': return `${p(ev.attacker)} hoisted ${p(ev.victim)} overhead! (Spam Space/K!)`;
    case 'escape': return `${p(ev.victim)} broke free from ${p(ev.attacker)}!`;
    case 'throw': return `${p(ev.attacker)} threw ${p(ev.victim)}!`;
    case 'special':
      return ev.charId === 'filmy_hero'
        ? `${p(ev.attacker)} launched GIANT CHAPPAL!`
        : `${p(ev.attacker)} hurled OVERSIZED DUMBBELL!`;
    case 'special_hit': return `${p(ev.attacker)} KO-smacked ${p(ev.victim)}!`;
    case 'eliminated': return `RING OUT — ${p(ev.victim)} fell off the arena!`;
    case 'jump': return '';
    case 'fall_start':
    case 'fall_update':
    case 'fall_recovered': return '';
    case 'round_end':
      return ev.winner === null || ev.winner === undefined
        ? 'DRAW — double ring out!'
        : `${p(ev.winner)} takes the round!`;
    case 'round_start': return `Round ${ev.round} — get ready!`;
    case 'fight_start': return 'FIGHT!';
    case 'match_end': return `${p(ev.winner)} wins the match!`;
    case 'reset': return 'Arena Reset!';
    default: return '';
  }
}

const appEl = document.getElementById('app');
const canvasCtn = document.createElement('div');
canvasCtn.className = 'game-canvas-container';
appEl.appendChild(canvasCtn);
const hudRoot = document.createElement('div');
appEl.appendChild(hudRoot);

let sceneManager = null;
let physicsReady = false;
let fighters = [];
let aiMode = 'bots';
let arenaId = 'rooftop';
let lastEvent = '';
let errorMsg = '';
let toastTimer = null;

let onlineClient = null;
let prevLocalModes = null;

// Main-menu / settings / results state (see src/ui/mainMenu.js)
let menu = null;
let lobbyUi = null;
let settings = loadSettings();
let hasPlayedLocal = false;
let roundHistory = [];
let prevMatchPhase = null;

function showToast(msg, holdMs = 1700) {
  if (!msg) return;
  lastEvent = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { lastEvent = ''; render(); }, holdMs);
  render();
}
function recordMatchEvent(ev) {
  if (!ev) return;
  menu?.onCombatEvent?.(ev); // practice-mode detection (local only in effect)
  if (ev.type === 'round_start' && ev.round === 1) roundHistory = [];
  else if (ev.type === 'round_end') roundHistory.push({ round: ev.round, winner: ev.winner });
  else if (ev.type === 'reset') roundHistory = [];
}
function handleCombatEventToast(ev) {
  recordMatchEvent(ev);
  // Online host: relay this event to the room (remote clients play the
  // same audio/toasts from it). No-op in local play / remote role.
  onlineClient?.hostEvent?.(ev);
  const msg = formatEvent(ev);
  if (!msg) return;
  // Round/match banners stay up longer than hit toasts.
  const holdMs = ev.type === 'match_end' ? 6000 : ev.type === 'round_end' ? 3200 : 1700;
  showToast(msg, holdMs);
}

const hud = createHUD(hudRoot, {
  onResetArena: () => {
    if (onlineClient && (onlineClient.role || onlineClient.youSeat >= 0)) { showToast('Online matches are controlled by the host/server.', 2200); return; }
    sceneManager?.resetArena();
  },
});

function render() {
  hud.render({ fighters, lastEvent, error: errorMsg });
  maybeShowResults();
}

// Results screen on the fighting -> matchEnd transition (local combat and
// remote puppet status both surface phase here). Skipped behind the main
// menu / during practice so attract-mode matches don't pop it up.
function maybeShowResults() {
  const phase = fighters[0]?.phase || null;
  if (phase === 'matchEnd' && prevMatchPhase !== 'matchEnd') {
    // A match ending behind the in-match pause menu still gets its
    // results screen (the pause menu closes to make room for it).
    const pauseOpen = !!menu?.isPauseContext?.();
    const shouldShow = (!menu?.isOpen() || pauseOpen) && !menu?.isPracticeActive?.() && (onlineClient?.role || hasPlayedLocal);
    if (shouldShow) {
      if (pauseOpen) menu.hide();
      menu?.showResults(buildResults());
    }
  } else if (phase !== 'matchEnd' && prevMatchPhase === 'matchEnd') {
    menu?.hideResults();
  }
  prevMatchPhase = phase;
}

const FIGHTER_COLORS = ['#d92638', '#ff9f1c', '#00a896', '#6c5ce7', '#c9a24b'];
function buildResults() {
  const role = onlineClient?.role || null;
  const context = onlineClient?.isHost?.() ? 'host' : role === 'remote' ? 'remote' : 'local'; // lobby admin (server simulates)
  const youSeat = onlineClient?.youSeat ?? -1;
  const hostSeat = onlineClient?.room?.hostSeat ?? -1;
  const ranked = [...fighters].sort((a, b) =>
    (b.wins || 0) - (a.wins || 0) ||
    ((a.eliminated ? 1 : 0) - (b.eliminated ? 1 : 0)) ||
    a.slotIndex - b.slotIndex);
  const winner = fighters.find((f) => (f.wins || 0) >= 2) || ranked[0];
  return {
    context,
    roomCode: onlineClient?.room?.code || null,
    winnerText: winner ? `${winner.name} WINS!` : 'MATCH OVER',
    rounds: roundHistory.map((r) => ({
      round: r.round,
      winnerName: r.winner >= 0 && fighters[r.winner] ? fighters[r.winner].name : 'DRAW',
    })),
    rankings: ranked.map((f) => ({
      slot: f.slotIndex,
      name: f.name,
      wins: f.wins || 0,
      color: FIGHTER_COLORS[f.slotIndex] || '#888888',
      you: f.slotIndex === youSeat,
      host: role ? f.slotIndex === hostSeat : false,
      eliminated: !!f.eliminated,
    })),
  };
}

function handleResultsAction(act) {
  if (act === 'playAgain') {
    sceneManager?.resetArena?.({ countdown: true });
  } else if (act === 'menu') {
    menu?.hideResults();
    menu?.open('main');
  } else if (act === 'rematch') {
    menu?.hideResults();
    onlineClient?.hostRematch?.();
  } else if (act === 'lobby') {
    menu?.hideResults();
    onlineClient?.endMatchHost?.();
  } else if (act === 'dismiss') {
    menu?.hideResults();
    showToast('Waiting for the host to return to the lobby…', 2600);
  } else if (act === 'remoteRematch') {
    onlineClient?.setReady?.(true);
    showToast('Rematch ready — waiting for the host.', 2200);
  } else if (act === 'leave') {
    menu?.hideResults();
    onlineClient?.leaveRoom?.();
    onlineClient?.closeUi?.();
    menu?.open('main');
  }
}

function openMainMenu() {
  if (menu?.isResultsOpen?.()) return;
  if (onlineClient && (onlineClient.role || (onlineClient.youSeat ?? -1) >= 0)) {
    showToast('Leave the online room first.', 2400);
    return;
  }
  menu?.open('main');
}
// The sim only runs during a match the user actually started — never a
// default/attract fight at boot, behind the menu, or in the online lobby:
// - online match (host sim / remote puppets): never paused
// - local match / practice: paused only while the menu is open
// - no match started yet (boot, lobby, after Back to Menu): always paused
// Called on menu open/close and on every online status render (room
// join/leave, match enter/exit).
function syncMenuPause() {
  const onlineMatch = !!onlineClient?.role;
  const localMatch = hasPlayedLocal || !!menu?.isPracticeActive?.();
  const shouldSim = onlineMatch || (localMatch && !menu?.isOpen());
  sceneManager?.setPaused?.(!shouldSim);
}

function openSettingsScreen() {
  if (menu?.isPracticeActive?.()) return;
  const wasOpen = menu?.isOpen();
  menu?.open('settings', { returnTo: wasOpen ? 'main' : 'close' });
}

// Apply settings to every subsystem immediately (and persist).
function applySettings(s, persist = true) {
  settings = { ...s };
  if (persist) saveSettings(settings);
  const sm = sceneManager;
  if (!sm) return;
  sm.getAudioManager?.()?.setVolumes?.({
    master: settings.master, music: settings.music,
    sfx: settings.sfx, voice: settings.voice, muted: settings.muted,
  });
  sm.getInputManager?.()?.setSensitivity?.(settings.sensitivity);
  sm.getCameraCtrl?.()?.setSensitivity?.(settings.sensitivity);
  sm.applyGraphicsSettings?.(settings);
}

try {
  sceneManager = createSceneManager(canvasCtn, {
    onReady: (info) => {
      physicsReady = Boolean(info.physicsReady);
      if (info.arenaId) arenaId = info.arenaId;
      if (info.status) fighters = info.status;
      render();
    },
    onStatusUpdate: (status) => { fighters = status; render(); },
    onCombatEvent: handleCombatEventToast,
    onFrame: (dt) => onlineClient?.frame?.(dt),
    onError: (msg) => { errorMsg = msg; render(); },
  });
} catch (err) {
  // Never let a WebGL/physics startup failure blank the whole page:
  // the menu below must still be created and shown.
  console.error('Scene manager failed to start:', err);
  errorMsg = '3D graphics failed to start on this device/browser.';
}

applySettings(settings);
render();

// Main menu / settings / how-to-play / results (see src/ui/mainMenu.js) —
// created before the online lobby so its screens can open beside the menu
// panel inside the menu root (never floating over the arena).
menu = createMainMenu(document.body, {
  getSettings: () => settings,
  updateSettings: (patch) => applySettings({ ...settings, ...patch }),
  resetSettings: () => applySettings({ ...DEFAULT_SETTINGS }),
  notify: (t) => showToast(t, 2400),
  onMenuOpen: () => syncMenuPause(),
  onMenuClose: () => syncMenuPause(),
  onPlayLocal: (setup) => {
    if (onlineClient && (onlineClient.role || onlineClient.youSeat >= 0)) {
      showToast('Leave the online room before playing local.', 2400);
      return;
    }
    hasPlayedLocal = true;
    roundHistory = [];
    // Setup screen choice: human takes the picked slot ('p1' samples the
    // local keyboard for any slot), the next N free slots are bots, the
    // rest stay parked off-arena — 5 fighters max total.
    const slot = Math.max(0, Math.min(4, setup?.slot ?? 0));
    const bots = Math.max(1, Math.min(4, setup?.bots ?? 4));
    const modes = new Array(5).fill('off');
    modes[slot] = 'p1';
    let placed = 0;
    for (let s = 0; s < 5 && placed < bots; s++) {
      if (s !== slot) { modes[s] = 'bot'; placed++; }
    }
    sceneManager?.getCombatSystem?.()?.setControlModes?.(modes, null);
    aiMode = 'bots';
    sceneManager?.setAiMode?.('bots');
    sceneManager?.resetArena?.({ countdown: true });
    menu.hide();
    syncMenuPause();
  },
  onPauseBackToMenu: () => {
    // Back to Menu from the pause menu ENDS the match. Online: leaving the
    // room is what that means mid-match (host leaving aborts the match for
    // the room, as matchbar Leave did). Local: the fight is discarded — a
    // fresh arena with default bot modes waits behind the main menu.
    if (onlineClient && (onlineClient.role || (onlineClient.youSeat ?? -1) >= 0)) {
      onlineClient.leaveRoom?.();
      onlineClient.closeUi?.();
    } else {
      sceneManager?.getCombatSystem?.()?.setControlModes?.(null, null);
      aiMode = 'bots';
      sceneManager?.setAiMode?.('bots');
      hasPlayedLocal = false;
      roundHistory = [];
      sceneManager?.resetArena?.();
    }
    menu.open('main');
    syncMenuPause();
  },
  onCreateRoom: () => {
    // Stay in the menu: the lobby screens open beside the menu panel.
    let name = 'Player';
    try { name = localStorage.getItem('gb-name') || name; } catch { }
    onlineClient?.createRoom?.(name);
  },
  onJoinRoom: () => {
    // Stay in the menu: the join screen opens beside the menu panel.
    onlineClient?.openMenu?.();
    lobbyUi?.focusCode?.();
  },
  getMenuContext: () => ({
    inRoom: !!onlineClient && ((onlineClient.youSeat ?? -1) >= 0 || !!onlineClient.role),
    role: onlineClient?.role || null,
    connState: onlineClient?.connState || 'offline',
    roomCode: onlineClient?.room?.code || null,
    onlineUiOpen: !!onlineClient && onlineClient.view !== 'closed',
    inMatch: !!onlineClient?.role || hasPlayedLocal,
    showResume: hasPlayedLocal,
  }),
  getInputManager: () => sceneManager?.getInputManager?.(),
  enterPractice: () => {
    hasPlayedLocal = true;
    const c = sceneManager?.getCombatSystem?.();
    prevLocalModes = c?.getControlModes?.() || null;
    const ZERO = { moveX: 0, moveZ: 0, jump: false, punch: false, grab: false, grabHeld: false, special: false };
    c?.setControlModes?.(['p1', 'bot', 'off', 'off', 'off'], () => ZERO);
    c?.resetAll?.();
    try { sceneManager?.getArena?.()?.resetInteractives?.(); } catch { }
  },
  exitPractice: () => {
    const c = sceneManager?.getCombatSystem?.();
    c?.setControlModes?.(prevLocalModes || null, null);
    prevLocalModes = null;
    c?.resetAll?.();
  },
  getFighters: () => fighters,
  getCombat: () => sceneManager?.getCombatSystem?.(),
  getRagdolls: () => sceneManager?.getRagdolls?.(),
  onResultsAction: (act) => handleResultsAction(act),
});

// Online multiplayer (see src/NETWORKING.md): lobby screens open beside
// the menu panel inside the menu root; the matchbar stays top-level in
// <body> (onlineLobby.js).
lobbyUi = createOnlineLobby(menu.getRootEl(), {
  close: () => {
    onlineClient?.closeUi?.();
    if (!onlineClient?.room && (onlineClient?.youSeat ?? -1) < 0) menu?.open('main');
  },
  create: (name) => onlineClient?.createRoom?.(name),
  join: (code, name) => onlineClient?.joinRoom?.(code, name),
  select: (seat) => onlineClient?.selectSeat?.(seat),
  setReady: (v) => onlineClient?.setReady?.(v),
  start: () => onlineClient?.startMatch?.(),
  setBots: (v) => onlineClient?.setBotsFill?.(v),
  endMatch: () => onlineClient?.endMatchHost?.(),
  leave: () => {
    onlineClient?.leaveRoom?.();
    onlineClient?.closeUi?.();
    menu?.open('main');
  },
});

onlineClient = createOnlineClient({
  sceneManager,
  lobbyUi,
  getArenaId: () => arenaId,
  onEventToast: (ev) => {
    recordMatchEvent(ev);
    const msg = formatEvent(ev);
    if (msg) showToast(msg, ev.type === 'match_end' ? 6000 : ev.type === 'round_end' ? 3200 : 1700);
  },
  onNotify: (text) => showToast(text, 2800),
  hudSetStatus: (text, tone) => {
    hud.setOnlineStatus?.(text, tone);
    // The online screens open beside the menu panel now: a live match
    // hides the whole menu; a room/lobby view ensures the menu is shown.
    if (onlineClient?.role && menu?.isOpen()) menu.hide();
    else if (onlineClient?.room && !onlineClient?.role && onlineClient.view !== 'closed' && menu && !menu.isOpen()) menu.open('main');
    syncMenuPause();
  },
});
onlineClient.renderAll();

// Show the main menu on launch (unless auto-reconnecting into a room).
try {
  if (sessionStorage.getItem('gb-inroom') !== '1') menu?.open('main');
} catch {
  menu?.open('main');
}

// Debug/testing handle for automated gameplay checks
window.__brawler = {
  getManager: () => sceneManager,
  getCombat: () => sceneManager?.getCombatSystem(),
  getRagdolls: () => sceneManager?.getRagdolls(),
  getArenaId: () => sceneManager?.getArenaId(),
  reset: () => sceneManager?.resetArena(),
  getOnline: () => onlineClient,
  getSettings: () => settings,
  applySettings: (s) => applySettings(s),
  getMenu: () => menu,
  getAudio: () => sceneManager?.getAudioManager?.(),
};
