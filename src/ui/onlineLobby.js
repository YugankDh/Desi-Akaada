/**
 * Online menu / room lobby / in-match bar DOM overlay.
 * Talks to the online client through `actions` (wired in main.js) and
 * renders from client.getUiState() snapshots. Static skeleton is built
 * once so menu inputs keep focus/value across re-renders; only the lobby
 * player list and status texts are rebuilt per render.
 */
import { ROSTER_META } from '../game/net/onlineClient.js';

const ARENA_NAMES = { rooftop: 'Jaipur Rooftop', wedding: 'Wedding Venue', railway: 'Railway Station', bazaar: 'Indian Bazaar' };

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '&gt;': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function connLabel(state) {
  switch (state.connState) {
    case 'connecting': return 'Connecting…';
    case 'online': return 'Connected';
    case 'reconnecting': return 'Reconnecting…';
    case 'superseded': return 'Taken over by another tab';
    case 'error': return 'Connection problem';
    default: return 'Not connected';
  }
}

export function createOnlineLobby(rootEl, actions) {
  let savedName = '';
  try { savedName = localStorage.getItem('gb-name') || ''; } catch { }
  const wrap = document.createElement('div');
  wrap.className = 'online-wrap';
  wrap.innerHTML = `
    <div class="online-overlay" data-role="overlay" hidden>
      <div class="online-panel" role="dialog" aria-label="Online multiplayer">
        <button type="button" class="online-close" data-act="close" title="Close">×</button>

        <section data-view="menu">
          <h2>Play Online</h2>
          <p class="online-sub">Real-time brawling over the internet with up to 5 players.
          Create a room and share its code, or join a friend's room.</p>
          <label class="online-label">Your name
            <input data-role="name" type="text" maxlength="12" placeholder="Player" autocomplete="off">
          </label>
          <div class="online-row">
            <button type="button" class="online-btn primary" data-act="create">Create Room</button>
          </div>
          <div class="online-or">— or —</div>
          <label class="online-label">Room code
            <input data-role="code" type="text" maxlength="8" placeholder="ABC123" autocomplete="off"
              style="text-transform:uppercase">
          </label>
          <div class="online-row">
            <button type="button" class="online-btn" data-act="join">Join Room</button>
          </div>
          <p class="online-error" data-role="menu-error" hidden></p>
          <p class="online-conn" data-role="menu-conn"></p>
          <p class="online-note">Your connection goes to this game's multiplayer server.
          Room codes are private — only share yours with people you want to play with.</p>
        </section>

        <section data-view="lobby" hidden>
          <h2>Room</h2>
          <div class="online-code-row">
            <span class="online-code" data-role="code-big">------</span>
            <button type="button" class="online-btn small" data-act="copy">Copy code</button>
          </div>
          <p class="online-sub" data-role="arena-line"></p>
          <div class="online-seats" data-role="seats"></div>
          <p class="online-error" data-role="lobby-error" hidden></p>
          <div class="online-row wrap">
            <button type="button" class="online-btn" data-act="ready" data-role="ready-btn">Ready</button>
            <label class="online-check"><input type="checkbox" data-role="bots-check"> Fill empty slots with bots</label>
          </div>
          <div class="online-row wrap">
            <button type="button" class="online-btn primary" data-act="start" data-role="start-btn">Start Match</button>
            <button type="button" class="online-btn danger" data-act="leave">Leave Room</button>
          </div>
          <p class="online-sub" data-role="lobby-hint"></p>
          <p class="online-conn" data-role="lobby-conn"></p>
        </section>
      </div>
    </div>
    <div class="online-matchbar" data-role="matchbar" hidden>
      <span class="online-dot" data-role="match-dot"></span>
      <span data-role="match-text"></span>
      <button type="button" class="online-btn small danger" data-act="match-end" data-role="match-end-btn">End Match</button>
      <button type="button" class="online-btn small" data-act="match-leave">Leave</button>
    </div>`;
  rootEl.appendChild(wrap);
  // The matchbar must live outside the menu panel (the menu hides during a
  // match, which would hide the matchbar too): move it to <body>. Overlay
  // clicks still bubble through `wrap`; matchbar clicks get the same handler.
  const matchbarEl = wrap.querySelector('[data-role="matchbar"]');
  if (matchbarEl) document.body.appendChild(matchbarEl);

  const $ = (sel) => wrap.querySelector(sel);
  const overlay = $('[data-role="overlay"]');
  const menuSec = $('[data-view="menu"]');
  const lobbySec = $('[data-view="lobby"]');
  const nameInput = $('[data-role="name"]');
  const codeInput = $('[data-role="code"]');
  nameInput.value = savedName;
  let lastCode = '';
  let copyResetTimer = null;

  function seatRow(seatInfo, youSeat) {
    const meta = ROSTER_META[seatInfo.seat];
    const mine = seatInfo.seat === youSeat;
    const badges = [];
    if (seatInfo.isHost) badges.push('<span class="online-badge host">HOST</span>');
    if (mine) badges.push('<span class="online-badge you">YOU</span>');
    if (seatInfo.claimed) {
      if (seatInfo.present && seatInfo.ready) badges.push('<span class="online-badge ready">READY</span>');
      if (!seatInfo.present) badges.push('<span class="online-badge off">DISCONNECTED</span>');
    }
    const inner = `
      <span class="online-swatch" style="background:${meta.color}"></span>
      <span class="online-seat-main">
        <strong>${meta.name}</strong>
        <small>${seatInfo.claimed ? esc(seatInfo.name || 'Player') : 'Open — tap to pick'}</small>
      </span>
      <span class="online-badges">${badges.join('')}</span>`;
    if (!seatInfo.claimed) {
      return `<button type="button" class="online-seat is-free${mine ? ' is-mine' : ''}" data-act="select" data-seat="${seatInfo.seat}">${inner}</button>`;
    }
    return `<div class="online-seat${mine ? ' is-mine' : ''}${seatInfo.present ? '' : ' is-offline'}">${inner}</div>`;
  }

  function render(state) {
    const { view, room, youSeat, isHost, role } = state;
    overlay.hidden = view === 'closed';
    menuSec.hidden = view !== 'menu';
    lobbySec.hidden = view !== 'lobby';
    const conn = connLabel(state);
    $('[data-role="menu-conn"]').textContent = '● ' + conn;
    const menuErr = $('[data-role="menu-error"]');
    menuErr.hidden = !state.error;
    menuErr.textContent = state.error || '';

    const matchbar = matchbarEl;
    matchbar.hidden = !role;
    if (role) {
      lastCode = room?.code || lastCode;
      matchbar.querySelector('[data-role="match-text"]').textContent = `${room?.code || ''} · ${role === 'host' ? 'Host' : 'P' + (youSeat + 1)}`;
      matchbar.querySelector('[data-role="match-dot"]').style.background = state.connState === 'online' ? '#2fbf71' : '#e0a100';
      matchbar.querySelector('[data-role="match-end-btn"]').hidden = !isHost;
    }
    if (view !== 'lobby' || !room) return;

    lastCode = room.code;
    $('[data-role="code-big"]').textContent = room.code;
    $('[data-role="arena-line"]').textContent = `Arena: ${ARENA_NAMES[room.arena] || room.arena} · Pick your character by tapping an open slot.`;
    $('[data-role="seats"]').innerHTML = room.seats.map((s) => seatRow(s, youSeat)).join('');
    const lobbyErr = $('[data-role="lobby-error"]');
    lobbyErr.hidden = !state.error;
    lobbyErr.textContent = state.error || '';
    $('[data-role="lobby-conn"]').textContent = '● ' + conn;

    const mySeat = room.seats[youSeat];
    const readyBtn = $('[data-role="ready-btn"]');
    readyBtn.textContent = mySeat?.ready ? 'Unready' : 'Ready ✓';
    readyBtn.classList.toggle('is-active', !!mySeat?.ready);
    const botsCheck = $('[data-role="bots-check"]');
    botsCheck.checked = !!room.botsFill;
    botsCheck.disabled = !isHost;

    const readyCount = room.seats.filter((s) => s.claimed && s.present && s.ready).length;
    const startBtn = $('[data-role="start-btn"]');
    startBtn.hidden = !isHost;
    startBtn.disabled = readyCount < 2;
    const hint = $('[data-role="lobby-hint"]');
    if (!isHost) hint.textContent = 'Waiting for the host to start the match…';
    else if (readyCount < 2) hint.textContent = `Waiting for players — ${readyCount}/2 ready.`;
    else hint.textContent = `Ready to fight — ${readyCount} players ready.`;
  }

  async function onWrapClick(e) {
    const btn = e.target.closest?.('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'close') actions.close?.();
    else if (act === 'create') actions.create?.(nameInput.value.trim());
    else if (act === 'join') actions.join?.(codeInput.value.trim(), nameInput.value.trim());
    else if (act === 'select') actions.select?.(parseInt(btn.dataset.seat, 10));
    else if (act === 'ready') {
      const btnEl = $('[data-role="ready-btn"]');
      actions.setReady?.(!btnEl.classList.contains('is-active'));
    } else if (act === 'start') actions.start?.();
    else if (act === 'leave' || act === 'match-leave') actions.leave?.();
    else if (act === 'match-end') actions.endMatch?.();
    else if (act === 'copy') {
      const code = lastCode;
      if (!code) return;
      let copied = false;
      try {
        await navigator.clipboard.writeText(code);
        copied = true;
      } catch {
        try {
          const ta = document.createElement('textarea');
          ta.value = code;
          document.body.appendChild(ta);
          ta.select();
          copied = document.execCommand('copy');
          ta.remove();
        } catch { }
      }
      if (copied) {
        btn.textContent = 'Copied!';
        if (copyResetTimer) clearTimeout(copyResetTimer);
        copyResetTimer = setTimeout(() => { btn.textContent = 'Copy code'; }, 1500);
      }
    }
  }
  wrap.addEventListener('click', onWrapClick);
  matchbarEl?.addEventListener('click', onWrapClick);
  wrap.addEventListener('change', (e) => {
    if (e.target?.dataset?.role === 'bots-check') actions.setBots?.(e.target.checked);
  });
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') actions.join?.(codeInput.value.trim(), nameInput.value.trim());
  });

  return {
    render,
    focusCode: () => { try { codeInput.focus({ preventScroll: true }); } catch { codeInput.focus(); } },
  };
}
