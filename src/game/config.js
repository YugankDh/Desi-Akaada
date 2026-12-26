/**
 * Central configuration for controls, arena dimensions, and game rules.
 * Kept data-driven so local multiplayer (P1-P4) and Phase 2 physics share one source of truth.
 */

export const CONTROL_BINDINGS = {
  p1: {
    label: 'Player 1',
    moveForward: 'KeyW',
    moveBackward: 'KeyS',
    moveLeft: 'KeyA',
    moveRight: 'KeyD',
    jump: 'Space',
    punch: 'KeyJ',
    grab: 'KeyK',
    special: 'KeyL',
  },
  p2: {
    label: 'Player 2',
    moveForward: 'ArrowUp',
    moveBackward: 'ArrowDown',
    moveLeft: 'ArrowLeft',
    moveRight: 'ArrowRight',
    jump: 'Numpad0',
    punch: 'Numpad1',
    grab: 'Numpad2',
    special: 'Numpad3',
  },
};

export const ARENA_CONFIG = {
  width: 14,
  depth: 12,
  deckThickness: 1.2,
  parapetHeight: 0.72,
  parapetThickness: 0.42,
  killY: -30,
  characterScale: 0.76,
  // Spread across the whole main deck: four corners (inset clear of the
  // water-tank plinth NW, corner bollards and the center staircase) plus the
  // south-centre edge. sceneManager/combatSystem shuffle the assignment every
  // load/round (+ jitter), so nobody gets a fixed corner. Facing = toward deck centre.
  spawnPoints: [
    { x: -5.2, y: 0.05, z: 4.7, facing: Math.PI * 0.73 }, // SW corner
    { x: 4.6, y: 0.05, z: 4.9, facing: -Math.PI * 0.76 }, // SE corner (clear of the fragile pot at 5.7,4.7)
    { x: -3.6, y: 0.05, z: -4.6, facing: Math.PI * 0.21 }, // NW, east of the water tank
    { x: 4.9, y: 0.05, z: -4.7, facing: -Math.PI * 0.26 }, // NE corner
    { x: 0.0, y: 0.05, z: 4.9, facing: Math.PI }, // south-centre edge
  ],
};

export const MATCH_RULES = {
  minPlayers: 3,
  maxPlayers: 5,
  roundsToWin: 2, // Best of 3
  countdownSeconds: 3,
};

export const GRAPHICS_CONFIG = {
  maxPixelRatio: 2,
  shadowMapSize: 1024,
  skyColor: 0xffd7a8,
  fogColor: 0xf4c496,
  fogNear: 28,
  fogFar: 92,
};
