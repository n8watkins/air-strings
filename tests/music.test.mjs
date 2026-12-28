import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYS, SCALES, chord, hz, ladder, noteName, rung } from '../js/music.js';

const IDS = Object.keys(SCALES);
const SHAPES = ['strum', 'power', 'pad', 'roll'];
const LOWS = [28, 40, 43, 48, 52, 55, 60];
const mod12 = (n) => ((n % 12) + 12) % 12;
const names = (notes, setting) => notes.map((midi) => noteName(midi, setting)).join(' ');
/** C = 0 ... B = 11, read from the letters, so that spelling is checked against something other than the module itself. */
const pitch = (name) => mod12({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[name[0]] + (name[1] === '♯') - (name[1] === '♭'));

function everySetting(visit) {
  for (const key of KEYS) for (const scale of IDS) for (const low of LOWS) for (const chords of [false, true]) visit({ key, scale, low, chords });
}

test('there are twelve keys and seven scales, each with a name and a feel', () => {
  assert.deepEqual(KEYS, ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']);
  assert.deepEqual(IDS, ['minorPent', 'majorPent', 'blues', 'minor', 'major', 'chromatic', 'slide']);
  for (const id of IDS) assert.ok(SCALES[id].name && SCALES[id].feel);
  assert.equal(SCALES.slide.steps, null);
});

test('a ladder climbs from the first home note through the notes of its scale only', () => {
  everySetting(({ key, scale, low, chords }) => {
    const notes = ladder({ key, scale, low, chords }), where = `${key} ${scale} from ${low}`;
    assert.ok(notes[0] >= low && notes[0] < low + 12, where);
    assert.equal(mod12(notes[0]), KEYS.indexOf(key), where);
    const steps = SCALES[scale].steps ?? SCALES.chromatic.steps;
    notes.forEach((midi, i) => {
      assert.ok(steps.includes(mod12(midi - notes[0])), where);
      if (i) assert.ok(midi > notes[i - 1], where);
    });
  });
});

test('ladders are as long as they are easy to play', () => {
  const span = (scale, chords) => { const notes = ladder({ key: 'E', scale, low: 40, chords }); return notes[notes.length - 1] - notes[0]; };
  const count = (scale, chords) => ladder({ key: 'E', scale, low: 40, chords }).length;
  assert.deepEqual(['minorPent', 'majorPent', 'blues', 'minor', 'major', 'chromatic', 'slide'].map((id) => span(id, false)), [29, 28, 29, 24, 24, 24, 24]);
  assert.deepEqual(['minorPent', 'majorPent', 'blues', 'minor', 'major', 'chromatic', 'slide'].map((id) => span(id, true)), [17, 16, 17, 14, 14, 12, 12]);
  assert.deepEqual(['minorPent', 'major', 'chromatic', 'slide'].map((id) => count(id, false)), [13, 15, 25, 25]);
  assert.deepEqual(['minorPent', 'major', 'chromatic', 'slide'].map((id) => count(id, true)), [8, 9, 13, 13]);
});

test('a key can be given by name or by its place in KEYS', () => {
  KEYS.forEach((key, i) => {
    const byName = { key, scale: 'minor' }, byPlace = { key: i, scale: 'minor' };
    assert.deepEqual(ladder({ ...byName, low: 40 }), ladder({ ...byPlace, low: 40 }));
    assert.equal(noteName(61, byName), noteName(61, byPlace));
    assert.deepEqual(chord(50, { ...byName, shape: 'pad' }), chord(50, { ...byPlace, shape: 'pad' }));
  });
});

test('notes are spelled to suit the key', () => {
  const scale = (key, id) => names(ladder({ key, scale: id, low: 40 }).slice(0, SCALES[id].steps.length), { key, scale: id });
  assert.equal(scale('E', 'major'), 'E F♯ G♯ A B C♯ D♯');
  assert.equal(scale('F', 'major'), 'F G A B♭ C D E');
  assert.equal(scale('B♭', 'major'), 'B♭ C D E♭ F G A');
  assert.equal(scale('C', 'minor'), 'C D E♭ F G A♭ B♭');
  assert.equal(scale('E', 'minorPent'), 'E G A B D');
  assert.equal(scale('F♯', 'minor'), 'F♯ G♯ A B C♯ D E');
  assert.equal(scale('G', 'minorPent'), 'G B♭ C D F');
  // The blue note is a lowered fifth, in the sharp keys too.
  assert.equal(scale('E', 'blues'), 'E G A B♭ B D');
  assert.equal(scale('A', 'blues'), 'A C D E♭ E G');
  assert.equal(scale('D', 'blues'), 'D F G A♭ A C');
});

test('a name always means the note it stands for, and the home note is spelled like the key', () => {
  for (const key of KEYS) for (const scale of IDS) {
    for (let midi = 24; midi < 96; midi++) {
      const name = noteName(midi, { key, scale });
      assert.equal(pitch(name), mod12(midi), `${name} for ${midi} in ${key} ${scale}`);
      assert.match(name, /^([A-G]|[ACDFG]♯|[ABDEG]♭)$/, 'no E♯, B♯, C♭ or F♭');
    }
    assert.equal(noteName(KEYS.indexOf(key) + 48, { key, scale }), key);
  }
});

test('a seven-note scale uses every letter once', () => {
  // Not in the four keys whose textbook spelling needs an E♯, B♯, C♭ or F♭.
  const odd = ['C♯ major', 'F♯ major', 'E♭ minor', 'A♭ minor'];
  for (const key of KEYS) for (const scale of ['major', 'minor']) {
    const letters = ladder({ key, scale, low: 40 }).slice(0, 7).map((midi) => noteName(midi, { key, scale })[0]);
    assert.equal(new Set(letters).size === 7, !odd.includes(`${key} ${scale}`), `${key} ${scale}: ${letters}`);
  }
});

/** What a chord's name promises: its notes, and which of them is in the bass. */
function promised(name) {
  const [, root, kind, bass] = /^([A-G][♯♭]?)(m|5|)(?:\/([A-G][♯♭]?))?$/u.exec(name);
  const tones = { '': [0, 4, 7], m: [0, 3, 7], 5: [0, 7] }[kind].map((up) => mod12(pitch(root) + up));
  return { tones, bass: pitch(bass ?? root) };
}

test('every chord is what its name says, in every key, scale and shape', () => {
  everySetting(({ key, scale, low }) => {
    for (const shape of SHAPES) for (const midi of ladder({ key, scale, low, chords: true })) {
      const { name, notes } = chord(midi, { key, scale, shape }), { tones, bass } = promised(name);
      const where = `${name} [${notes}] on ${midi} in ${key} ${scale}, ${shape}`;
      assert.equal(notes[0], midi, where); // wider is higher: the bass is always the rung's own note
      assert.equal(mod12(notes[0]), bass, where);
      assert.deepEqual([...new Set(notes.map(mod12))].sort(), [...new Set(tones)].sort(), where);
      notes.forEach((note, i) => { if (i) assert.ok(note > notes[i - 1], where); });
    }
  });
});

test('chords stay inside the scale they belong to', () => {
  for (const key of KEYS) for (const [scale, full] of [['minorPent', 'minor'], ['minor', 'minor'], ['majorPent', 'major'], ['major', 'major']]) {
    const steps = SCALES[full].steps, tonic = KEYS.indexOf(key);
    for (const midi of ladder({ key, scale, low: 40, chords: true })) {
      for (const note of chord(midi, { key, scale, shape: 'pad' }).notes) assert.ok(steps.includes(mod12(note - tonic)), `${key} ${scale} ${midi}`);
    }
  }
});

test('the chords of the usual keys are the usual chords', () => {
  const all = (key, scale) => ladder({ key, scale, low: 40, chords: true }).map((midi) => chord(midi, { key, scale, shape: 'strum' }).name).join(' ');
  assert.equal(all('C', 'major'), 'C Dm Em F G Am G/B C Dm');
  assert.equal(all('A', 'minor'), 'Am G/B C Dm Em F G Am G/B');
  assert.equal(all('E', 'minor'), 'Em D/F♯ G Am Bm C D Em D/F♯');
  assert.equal(all('A', 'minorPent'), 'Am C Dm Em G Am C Dm');
  assert.equal(all('G', 'majorPent'), 'G Am Bm D Em G Am Bm');
  assert.equal(all('E', 'blues'), 'Em G Am B♭ Bm D Em G Am');
  assert.equal(all('C', 'chromatic').split(' ').slice(0, 5).join(' '), 'C C♯ D E♭ E');
  assert.equal(chord(47, { key: 'C', scale: 'major', shape: 'power' }).name, 'B5');
});

test('a strum is a six-note barre chord, played tighter where it would turn shrill', () => {
  const Am = { key: 'A', scale: 'minor', shape: 'strum' };
  assert.deepEqual(chord(45, Am).notes, [45, 52, 57, 60, 64, 69]); // R 5 R 3 5 R: 577555 on a guitar
  assert.deepEqual(chord(57, Am).notes, [57, 64, 69, 72, 76, 81]);
  assert.deepEqual(chord(60, { ...Am, key: 'C' }).notes, [60, 67, 72, 75, 79, 84]);
  assert.deepEqual(chord(62, { ...Am, key: 'D' }).notes, [62, 65, 69, 74, 77, 81]); // R 3 5 R 3 5
  assert.deepEqual(chord(42, { key: 'E', scale: 'minor', shape: 'strum' }).notes, [42, 45, 50, 57, 62, 66]); // D/F♯: 200232
  everySetting(({ key, scale, low }) => {
    for (const midi of ladder({ key, scale, low, chords: true })) {
      const { notes } = chord(midi, { key, scale, shape: 'strum' });
      assert.equal(notes.length, 6);
      assert.ok(notes[5] <= Math.max(84, midi + 20), `${midi}: ${notes}`);
    }
  });
});

test('the other shapes: power, pad and roll', () => {
  const at = { key: 'A', scale: 'minor' };
  assert.deepEqual(chord(45, { ...at, shape: 'power' }), { name: 'A5', notes: [45, 52, 57] });
  assert.deepEqual(chord(45, { ...at, shape: 'pad' }), { name: 'Am', notes: [45, 48, 52, 57] });
  assert.deepEqual(chord(45, { ...at, shape: 'roll' }), { name: 'Am', notes: [45, 52, 57, 60] });
  assert.deepEqual(chord(47, { ...at, shape: 'pad' }), { name: 'G/B', notes: [47, 50, 55, 59] });
  assert.deepEqual(chord(47, { ...at, shape: 'roll' }), { name: 'G/B', notes: [47, 55, 59, 62] });
});

test('the width is shared out evenly between the rungs', () => {
  for (const count of [8, 13, 25]) {
    assert.equal(rung(0, count), 0);
    assert.equal(rung(1, count), count - 1);
    for (let i = 0; i < count; i++) assert.equal(rung((i + 0.5) / count, count), i);
  }
  assert.equal(rung(-3, 13), 0);
  assert.equal(rung(7, 13, 2), 12);
});

test('a rung only changes once its boundary is clearly passed, in both directions', () => {
  const at = (x, previous) => rung(x / 13, 13, previous);
  assert.equal(at(5.1, 4), 4);
  assert.equal(at(5.17, 4), 4);
  assert.equal(at(5.19, 4), 5);
  assert.equal(at(4.9, 5), 5);
  assert.equal(at(4.83, 5), 5);
  assert.equal(at(4.81, 5), 4);
  assert.equal(at(8.1, 3), 7, 'a long jump stops short of a boundary it has only just touched');
  assert.equal(at(2.9, 7), 3);
  assert.equal(at(0, 1), 0);
  assert.equal(at(13, 11), 12);
  assert.equal(rung(0.5, 8, 24), 4, 'the ladder may have become shorter');
  assert.equal(rung(1, 8, 24), 7);
});

test('a width that is headed further changes its rung right at the boundary, but not before it', () => {
  const at = (x, previous, headed) => rung(x / 13, 13, previous, headed / 13);
  assert.equal(at(5.01, 4, 5.3), 5);
  assert.equal(at(4.99, 4, 7), 4, 'it is not there yet');
  assert.equal(at(5.01, 4, 5.1), 4, 'it may well turn round');
  assert.equal(at(5.3, 4, 4.9), 4, 'it is on its way back');
  assert.equal(at(4.99, 5, 4.7), 4);
  assert.equal(at(5.01, 5, 3), 5);
  assert.equal(at(4.99, 5, 4.9), 5);
  assert.equal(at(13, 11, 15), 12);
  assert.equal(at(0, 1, -2), 0);
});

test('a hand trembling on a boundary plays one note, not two', () => {
  let step = 4, changes = 0;
  for (let i = 0; i < 1000; i++) {
    const next = rung((5 + 0.17 * Math.sin(i * 1.7)) / 13, 13, step);
    if (next !== step) changes++;
    step = next;
  }
  assert.equal(changes, 0);
});

test('concert pitch', () => {
  assert.equal(hz(69), 440);
  assert.equal(hz(57), 220);
  assert.ok(Math.abs(hz(60) - 261.6256) < 0.001);
});
