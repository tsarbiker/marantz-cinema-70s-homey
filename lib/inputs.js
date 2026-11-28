'use strict';

/** Input codes as used by SI / Z2 commands, with the factory names. */
const INPUTS = [
  ['SAT/CBL', 'CBL/SAT'],
  ['BD', 'Blu-ray'],
  ['GAME', 'Game'],
  ['MPLAY', 'Media Player'],
  ['TV', 'TV Audio'],
  ['AUX1', 'AUX 1'],
  ['AUX2', 'AUX 2'],
  ['PHONO', 'Phono'],
  ['CD', 'CD'],
  ['TUNER', 'Tuner'],
  ['NET', 'HEOS Music'],
  ['BT', 'Bluetooth'],
];

/** The receiver reports some inputs under a different code in SSFUN/SSSOD (e.g. GAME1). */
function normalizeInput(code) {
  const c = String(code || '').trim().toUpperCase();
  if (c === 'GAME1' || c === 'GAME2') return 'GAME';
  if (c === 'CBL/SAT') return 'SAT/CBL';
  return c;
}

module.exports = { INPUTS, normalizeInput };
