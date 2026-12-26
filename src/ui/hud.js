/**
 * Vanilla DOM HUD (ported from PhaseTwoHUD.jsx — same layout/classes, no React).
 * Renders fighter cards ~8x/s from combatSystem.getStatus() via main.js.
 */
const PLAYER_BADGES = ['#d92638', '#ff9f1c', '#00a896', '#6c5ce7', '#c9a24b'];

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function createHUD(rootEl, { onResetArena }) {
  rootEl.innerHTML = `
    <div class="hud-overlay">
      <header class="hud-top">
        <span class="online-pill" data-role="online-pill" hidden></span>
      </header>
      <div class="banner" data-role="banner" hidden></div>
      <div class="event-toast" data-role="toast" hidden></div>
      <footer class="hud-bottom">
        <div class="character-roster" data-role="roster"></div>
        <span class="stats-chip" data-role="alive"></span>
      </footer>
    </div>`;

  const $ = (sel) => rootEl.querySelector(sel);
  const banner = $('[data-role="banner"]');
  const toast = $('[data-role="toast"]');
  const roster = $('[data-role="roster"]');
  const aliveChip = $('[data-role="alive"]');
  const onlinePill = $('[data-role="online-pill"]');

  function setOnlineStatus(text, tone) {
    if (!onlinePill) return;
    onlinePill.hidden = !text;
    onlinePill.textContent = text || '';
    onlinePill.className = 'online-pill' + (tone ? ' tone-' + tone : '');
  }

  function fighterStateText(f) {
    if (f.eliminated) return 'RING OUT!';
    if (f.phase === 'countdown') return 'GET READY...';
    if (f.grabbed) return `SPAM SPACE/K (${f.escapeProgress}%)`;
    if (f.grabbing) return 'OVERHEAD GRAB!';
    if (f.stunned) return 'WOBBLY';
    return f.specialReady ? 'SPECIAL READY' : `Special ${f.specialCooldown}s`;
  }

  function render({ fighters, lastEvent, error }) {
    const alive = fighters.filter((f) => !f.eliminated);
    aliveChip.textContent = fighters.length ? `${alive.length} left` : '';

    roster.innerHTML = fighters.map((f) => {
      const pips = '●'.repeat(f.wins || 0) + '○'.repeat(Math.max(0, 2 - (f.wins || 0)));
      return `
        <div class="char-card static-card ${f.eliminated ? 'is-out' : ''}" style="border-color:${PLAYER_BADGES[f.slotIndex]}">
          <span class="char-swatch" style="background-color:${PLAYER_BADGES[f.slotIndex]}"></span>
          <div class="char-info">
            <strong>P${f.slotIndex + 1} · ${esc(f.name)} <span class="win-pips" title="Rounds won">${pips}</span></strong>
            <small>${esc(fighterStateText(f))}</small>
          </div>
        </div>`;
    }).join('');

    // Center banner for round / match flow
    const head = fighters[0];
    if (head && head.phase && head.phase !== 'fighting') {
      banner.hidden = false;
      if (head.phase === 'matchEnd') {
        const w = fighters.find((f) => f.wins >= 2);
        banner.innerHTML = `<strong>${w ? `P${w.slotIndex + 1} WINS THE MATCH!` : 'MATCH OVER'}</strong>` +
          `<button type="button" class="cam-btn reset-btn" data-role="play-again">Play Again</button>`;
        banner.querySelector('[data-role="play-again"]').addEventListener('click', () => onResetArena());
      } else if (head.phase === 'roundEnd') {
        const w = fighters.find((f) => f.wins >= 1 && !f.eliminated);
        banner.innerHTML = `<strong>${w ? `P${w.slotIndex + 1} TAKES ROUND ${head.round}!` : 'DRAW — DOUBLE RING OUT!'}</strong>`;
      } else if (head.phase === 'countdown') {
        banner.innerHTML = `<strong>ROUND ${head.round} — ${head.phaseTimer}...</strong>`;
      }
    } else {
      banner.hidden = true;
      banner.innerHTML = '';
    }

    if (error) {
      toast.hidden = false;
      toast.classList.add('error-toast');
      toast.textContent = `Physics error: ${error}`;
    } else if (lastEvent) {
      toast.hidden = false;
      toast.classList.remove('error-toast');
      toast.textContent = lastEvent;
    } else {
      toast.hidden = true;
    }
  }

  return { render, setOnlineStatus };
}
