/**
 * Persistent game settings (localStorage). Single source of truth applied
 * by main.js to the audio manager, input manager, camera and renderer.
 */
export const SETTINGS_KEY = 'gb-settings-v1';

export const DEFAULT_SETTINGS = {
  // audio (0..1 each; muted overrides master)
  master: 1,
  music: 0.35,
  sfx: 1,
  voice: 1,
  muted: false,
  // controls
  sensitivity: 1, // 0.5..1.5 movement + camera-drag multiplier
  // graphics
  graphicsPreset: 'high', // low|medium|high (capPR + suggested shadow/scale)
  shadow: '1024', // off|1024|2048
  renderScale: 1, // 0.5..1 multiplier on devicePixelRatio
  performanceMode: false, // forces low-end settings regardless of preset
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_SETTINGS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* private mode / quota — settings just won't persist */
  }
}

export const GRAPHICS_PRESETS = {
  low: { label: 'Low', shadow: 'off', renderScale: 0.7 },
  medium: { label: 'Medium', shadow: '1024', renderScale: 1 },
  high: { label: 'High', shadow: '2048', renderScale: 1 },
};
