/**
 * Original procedural character definitions.
 * Faces are detailed modeled geometry per roster slot (see characterFactory
 * addModeledFace); proportions and palettes are tuned for distinct
 * silhouettes and high readability from the elevated party-brawler camera.
 */

export const CHARACTER_CONFIGS = {
  filmy_hero: {
    id: 'filmy_hero',
    name: 'FILMY HERO',
    tagline: 'Dramatic hair. Zero chill.',
    specialName: 'Giant Flying Slipper',
    accentColor: '#d92638',
    secondaryColor: '#1f2937',
    palette: {
      // Sampled from the reference photo: warm lit skin, dark warm-brown hair.
      // jacket/pants now drive the unified RED body (Route A visual unification).
      skin: 0xe4a48e,
      hair: 0x5a3830,
      jacket: 0xde3038,
      jacketTrim: 0x202329,
      shirt: 0xf7f3ea,
      pants: 0xde3038,
      shoes: 0x463227,
      sunglasses: 0x111318,
      gold: 0xf4c430,
    },
    proportions: {
      torsoWidth: 0.78,
      torsoHeight: 0.92,
      torsoDepth: 0.46,
      headRadius: 0.56,
      armThickness: 0.145,
      legThickness: 0.175,
      upperArmLen: 0.44,
      forearmLen: 0.42,
      thighLen: 0.44,
      shinLen: 0.44,
      hipsY: 0.95,
      shoulderSpread: 0.49,
      hipSpread: 0.21,
    },
  },
  gym_anna: {
    id: 'gym_anna',
    name: 'GYM ANNA',
    tagline: 'Skip leg day? Never heard of it.',
    specialName: 'Oversized Dumbbell',
    accentColor: '#ff9f1c',
    secondaryColor: '#00a896',
    palette: {
      skin: 0xb8764b,
      hair: 0x181515,
      vest: 0xffa41b,
      vestStripe: 0x1d3557,
      pants: 0x222938,
      stripe: 0xf8f9fa,
      band: 0xd92638,
      shoes: 0xf0ede6,
      sole: 0x00a896,
    },
    proportions: {
      torsoWidth: 1.04,
      torsoHeight: 0.96,
      torsoDepth: 0.6,
      headRadius: 0.52,
      armThickness: 0.205,
      legThickness: 0.195,
      upperArmLen: 0.44,
      forearmLen: 0.42,
      thighLen: 0.4,
      shinLen: 0.4,
      hipsY: 0.88,
      shoulderSpread: 0.66,
      hipSpread: 0.26,
    },
  },
};

export const CHARACTER_LIST = Object.values(CHARACTER_CONFIGS);
