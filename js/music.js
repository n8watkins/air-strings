// Notes, scales and chords. Pure: no DOM, no audio.
//
// A key is a name from KEYS (or its index), a scale is an id from SCALES, a note is a midi number.

export const KEYS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

const EVERY = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

/** steps: semitones above the home note. null means no steps at all: the pitch follows the width. */
export const SCALES = {
  minorPent: { name: 'Minor pentatonic', feel: 'moody', steps: [0, 3, 5, 7, 10] },
  majorPent: { name: 'Major pentatonic', feel: 'sunny', steps: [0, 2, 4, 7, 9] },
  blues: { name: 'Blues', feel: 'gritty', steps: [0, 3, 5, 6, 7, 10] },
  minor: { name: 'Minor', feel: 'sad', steps: [0, 2, 3, 5, 7, 8, 10] },
  major: { name: 'Major', feel: 'happy', steps: [0, 2, 4, 5, 7, 9, 11] },
  chromatic: { name: 'Chromatic', feel: 'every note', steps: EVERY },
  slide: { name: 'Slide', feel: 'no steps', steps: null },
};

const mod12 = (n) => ((n % 12) + 12) % 12;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const home = (key) => (typeof key === 'number' ? mod12(key) : Math.max(0, KEYS.indexOf(key)));

/** The full scale whose chords and spelling a scale borrows. Chromatic and slide have none of their own. */
const isMinor = (scale) => scale === 'minorPent' || scale === 'blues' || scale === 'minor';
const parent = (scale) => (SCALES[scale].steps?.length === 12 || !SCALES[scale].steps ? null : isMinor(scale) ? SCALES.minor.steps : SCALES.major.steps);

export const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/**
 * The notes a string climbs as it is pulled, lowest first, from the first home note at or above `low`.
 * Chords get a shorter ladder: fewer rungs over the same reach make wide zones that are easy to land on.
 */
export function ladder({ key, scale, low, chords = false }) {
  const steps = SCALES[scale].steps ?? EVERY;
  const few = steps.length < 7, all = steps.length === 12;
  const span = chords ? (few ? 17 : all ? 12 : 14) : few ? 29 : 24;
  const first = Math.ceil(low) + mod12(home(key) - Math.ceil(low));
  const notes = [];
  for (let up = 0; up <= span; up++) if (steps.includes(up % 12)) notes.push(first + up);
  return notes;
}

const SHARPS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLATS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
// Home notes whose key signature has sharps, and those with flats. C major and A minor have neither.
const SIGNATURES = {
  major: { sharps: [1, 2, 4, 6, 7, 9, 11], flats: [3, 5, 8, 10] },
  minor: { sharps: [1, 4, 6, 11], flats: [0, 2, 3, 5, 7, 8, 10] },
};

/**
 * 'E', 'F♯', 'B♭': spelled to suit the key. Only the twelve names people meet on a tuner:
 * a textbook E♯ or C♭ would send a beginner looking for a note that is not there.
 */
export function noteName(midi, { key, scale }) {
  const note = mod12(Math.round(midi)), tonic = home(key);
  if (scale === 'blues' && note === mod12(tonic + 6)) return FLATS[note]; // the blue note is always a flattened fifth
  const { sharps, flats } = SIGNATURES[isMinor(scale) ? 'minor' : 'major'];
  return (sharps.includes(tonic) ? SHARPS : flats.includes(tonic) ? FLATS : KEYS)[note];
}

// Semitones above the lowest note. `third` is 3 (minor) or 4 (major).
const SHAPES = {
  strum: (third) => [0, 7, 12, 12 + third, 19, 24],
  tight: (third) => [0, third, 7, 12, 12 + third, 19],
  power: () => [0, 7, 12],
  pad: (third) => [0, third, 7, 12],
  roll: (third) => [0, 7, 12, 12 + third],
};
// The same for a major chord standing on its third (G/B, D/F♯).
const SLASHES = {
  strum: [0, 3, 8, 15, 20, 24],
  tight: [0, 3, 8, 12, 15, 20],
  pad: [0, 3, 8, 12],
  roll: [0, 8, 12, 15],
};
const TOP = 84; // above this a wide strum turns shrill: play it tighter

/**
 * The chord that belongs on a rung: {name, notes}, notes ascending from the rung's own note.
 *
 * Triads come from the parent major or minor scale. Its one diminished triad is replaced by what a guitarist
 * plays there, the major chord a third below with this note in the bass: G/B for B°, D/F♯ for F♯°.
 * Roots outside the parent scale (the blue note, chromatic, slide) get a plain major chord.
 */
export function chord(midi, { key, scale, shape }) {
  const root = Math.round(midi), name = noteName(root, { key, scale });
  if (shape === 'power') return { name: `${name}5`, notes: SHAPES.power().map((up) => root + up) };

  const steps = parent(scale), has = (up) => steps.includes(mod12(root - home(key) + up));
  const inside = steps !== null && has(0);
  const diminished = inside && !has(7);
  const third = inside && !has(4) ? 3 : 4;
  const wanted = shape === 'strum' && root + 24 > TOP ? 'tight' : shape;
  const shapeOf = (table) => table[wanted] ?? table.pad;
  if (diminished) {
    return { name: `${noteName(root - 4, { key, scale })}/${name}`, notes: shapeOf(SLASHES).map((up) => root + up) };
  }
  return { name: third === 3 ? `${name}m` : name, notes: shapeOf(SHAPES)(third).map((up) => root + up) };
}

const PAST = 0.18; // of a rung: how far beyond a boundary the width must be headed before the note changes

/**
 * Width 0..1 to a rung. Rung i covers i/count .. (i+1)/count. With the previous rung given, a boundary only counts once it is
 * passed and the width is headed clearly beyond it, so a hand on the line between two notes does not play both.
 */
export function rung(u, count, previous = null, headed = u) {
  const x = clamp(u, 0, 1) * count, goal = headed * count;
  const at = (place) => Math.min(count - 1, Math.floor(place));
  if (previous === null) return at(x);
  const up = at(Math.min(x, goal - PAST)), down = at(Math.max(x, goal + PAST));
  return up > previous ? up : down < previous ? down : previous;
}
