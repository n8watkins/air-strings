import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { SCALES, chord, hz, ladder } from '../js/music.js';
import { INSTRUMENTS, carry, closeLoop, createRoster, createSound, locate, mouth, nearest, roomEcho, speed } from '../js/sound.js';

const SOUNDS = new URL('../sounds/', import.meta.url);
const book = JSON.parse(readFileSync(new URL('notes.json', SOUNDS)));
const RATE = 48000;

// ---- the instruments ----

test('the eight instruments, in the order of the buttons', () => {
  assert.deepEqual(INSTRUMENTS.map((i) => i.id), ['guitar', 'electric', 'bass', 'harp', 'violin', 'kalimba', 'choir', 'synth']);
  assert.deepEqual(INSTRUMENTS.filter((i) => i.kind === 'held').map((i) => i.id), ['violin', 'choir', 'synth']);
  for (const { name, kind, low, shape, ring } of INSTRUMENTS) {
    assert.ok(name && ['plucked', 'held'].includes(kind) && low > 20 && ring > 0);
    assert.ok(['strum', 'power', 'roll', 'pad'].includes(shape));
  }
});

test('every recording is there, and close to every note it has to play', () => {
  for (const { id, low, shape } of INSTRUMENTS.filter((i) => i.id in book)) {
    assert.ok(existsSync(new URL(book[id].file, SOUNDS)), book[id].file);
    const reach = id === 'kalimba' ? 15 : 7; // semitones: it has few notes, and stands being stretched
    for (let key = 0; key < 12; key++) for (const scale of Object.keys(SCALES)) {
      const single = ladder({ key, scale, low }), strummed = ladder({ key, scale, low, chords: true }).flatMap((midi) => chord(midi, { key, scale, shape }).notes);
      for (const midi of [...single, ...strummed]) assert.ok(Math.abs(nearest(book[id].notes, midi).midi - midi) <= reach, `${id} ${midi}`);
    }
  }
});

test('a recorded note is played at the speed that puts it in tune', () => {
  const take = { midi: 60, cents: 10 }; // it was recorded 10 cents sharp
  assert.ok(Math.abs(speed(take, 72) * hz(60.1) - hz(72)) < 1e-9);
  assert.equal(nearest([{ midi: 40 }, { midi: 45 }, { midi: 48 }], 46.4).midi, 45);
  assert.equal(nearest([{ midi: 40 }, { midi: 45 }, { midi: 48 }], 99).midi, 48);
});

// ---- the decoded recordings ----

/** Notes that get going within 2 ms and die away, in a file whose decoder put everything `late` seconds too late. */
function fakeFile(ats, late) {
  const samples = new Float32Array(RATE * 4);
  for (const at of ats) for (let i = 0; i < RATE * 0.5; i++) {
    const t = i / RATE;
    samples[Math.round((at + late) * RATE) + i] = Math.min(1, t / 0.002) * Math.exp(-4 * t) * Math.sin(2 * Math.PI * 220 * t);
  }
  return samples;
}

test('notes are found wherever the decoder has put them', () => {
  const notes = [0.103, 1.2, 2.4].map((at) => ({ midi: 57, at, length: 0.5, cents: 0, loop: [at + 0.2, at + 0.4] }));
  for (const late of [0, 0.025, 0.05, -0.012]) {
    const found = locate(fakeFile(notes.map((n) => n.at), late), RATE, notes);
    found.forEach(({ start, at, loop }, i) => {
      const attack = notes[i].at + late;
      assert.ok(start <= attack + 0.001 && start >= attack - 0.004, `${late}: starts ${((start - attack) * 1000).toFixed(1)} ms after the attack`);
      assert.ok(Math.abs(at - attack) < 0.002, `${late}: moved to ${at}`);
      assert.ok(Math.abs(loop[1] - loop[0] - 0.2) < 1e-9 && Math.abs(loop[0] - at - 0.2) < 1e-9, 'the loop moves along');
      const steps = (loop[0] - notes[i].loop[0]) * RATE;
      assert.ok(Math.abs(steps - Math.round(steps)) < 1e-6, 'by whole samples');
    });
  }
});

test('a loop goes round without a step', () => {
  // A tone whose loop is a third of a turn out: the end does not fit the beginning.
  const samples = Float32Array.from({ length: RATE }, (_, i) => Math.sin(2 * Math.PI * 300 * i / RATE)), from = 0.4, to = 0.8 + 1 / 900;
  const a = Math.round(from * RATE), z = Math.round(to * RATE), jump = () => Math.abs(samples[z - 1] - samples[a - 1]);
  assert.ok(jump() > 0.5);
  closeLoop(samples, RATE, [from, to]);
  assert.ok(jump() < 0.03, `still ${jump()}`);
  for (let i = 0; i < 8; i++) assert.equal(samples[z + i], samples[a + i]);
  for (let i = z - 2400; i < z; i++) assert.ok(Math.abs(samples[i + 1] - samples[i]) < 0.05, 'no step within the blend either');
});

// ---- who gives way to whom ----

const note = (string, line, midi, from, more = {}) => ({ string, line, midi, from, instrument: 'guitar', size: 0.5, until: from + 4, gone: null, ...more });

test('a new note on a line takes the place of the old one, and of nothing else', () => {
  const roster = createRoster(), old = note(1, 0, 40, 0), neighbour = note(1, 1, 47, 0), stranger = note(2, 0, 40, 0);
  for (const one of [old, neighbour, stranger]) assert.deepEqual(roster.join(one, 0, 6), []);
  assert.deepEqual(roster.join(note(1, 0, 43, 0.5), 0.45, 6), [old]);
  assert.equal(old.gone.at, 0.5, 'when the new one sounds, not when it was asked for');
  assert.ok(old.gone.fall < 0.05 && old.until < 1);
  assert.ok(!neighbour.gone && !stranger.gone);
});

test('a harp string rings on when the next note is another one, and stops when it is plucked again', () => {
  const fall = (midi, more) => {
    const roster = createRoster(), first = note(1, 0, 60, 0, { instrument: 'harp' });
    roster.join(first, 0, 1);
    roster.join(note(1, 0, midi, 0.1, more), 0.1, 1);
    return first.gone.fall;
  };
  assert.ok(fall(62, { instrument: 'harp' }) >= 0.5);
  assert.ok(fall(60, { instrument: 'harp' }) < 0.05);
  assert.ok(fall(62, { instrument: 'guitar' }) < 0.05, 'or when the string has become a guitar');
});

test('a chord that becomes a single line leaves no lines behind', () => {
  const roster = createRoster();
  for (let line = 0; line < 6; line++) roster.join(note(1, line, 40 + 5 * line, 0), 0, 6);
  assert.deepEqual(roster.join(note(1, 0, 45, 1), 1, 1).map((one) => one.line), [0, 1, 2, 3, 4, 5]);
});

test('a note that is plucked while a strum is on its way makes way for the strum', () => {
  const roster = createRoster(), strum = note(1, 0, 40, 0.08), early = note(1, 0, 40, 0.01);
  roster.join(strum, 0, 1);
  assert.deepEqual(roster.join(early, 0.01, 1), [early]);
  assert.equal(early.gone.at, 0.08);
  assert.equal(strum.gone, null);
});

test('letting go twice never slows a note down', () => {
  const roster = createRoster(), one = note(1, 0, 40, 0);
  assert.ok(roster.release(one, 1, 0.17));
  assert.ok(roster.release(one, 1.1, 0.03), 'faster is fine');
  assert.ok(!roster.release(one, 1.2, 0.17));
  assert.equal(one.gone.fall, 0.03);
  assert.ok(one.until < 1.4);
});

test('when there are too many, the faintest goes', () => {
  const roster = createRoster();
  for (let i = 0; i < 28; i++) assert.deepEqual(roster.join(note(i, 0, 40, 0, { size: i === 17 ? 0.1 : 0.5 }), 0, 1), []);
  assert.deepEqual(roster.join(note(99, 0, 40, 0.2), 0.2, 1).map((one) => one.string), [17]);
});

test('however wildly it is played, 28 notes sound at once at most, and none is forgotten', () => {
  const roster = createRoster(), all = [];
  let seed = 1;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let now = 0; now < 20; now += 0.03) {
    const sounding = all.filter((one) => one.from <= now && one.until > now);
    assert.ok(sounding.filter((one) => one.gone?.fall !== 0.005).length <= 28, `${sounding.length} at ${now}`);
    for (const one of sounding) assert.ok(roster.notes.has(one));
    assert.ok(roster.notes.size < 80);
    for (let k = Math.floor(random() * 12); k > 0; k--) { // in no particular order
      const lines = random() < 0.5 ? 1 : 6, line = Math.floor(random() * lines), midi = 40 + Math.floor(random() * 30);
      const one = note(Math.floor(random() * 17), line, midi, now + random() * 0.1, { size: random(), instrument: random() < 0.5 ? 'guitar' : 'harp' });
      all.push(one);
      roster.join(one, now, lines);
    }
  }
});

// ---- the room ----

test('the room is a room: quiet at first, dense later, dark at the end, and gone after 2.4 s', () => {
  const sides = [350, 669].map(roomEcho);
  for (const out of sides) {
    const energy = (from, to) => out.subarray(from * RATE, to * RATE).reduce((sum, x) => sum + x * x, 0);
    const answers = Array.from({ length: 40 }, (_, k) => { // to a steady tone of this pitch
      const turn = 2 * Math.PI * hz(52 + k * 0.8) / RATE;
      return out.reduce((sum, x, i) => sum + x * Math.cos(turn * i), 0) ** 2 + out.reduce((sum, x, i) => sum + x * Math.sin(turn * i), 0) ** 2;
    });
    const answer = answers.reduce((p, q) => p + q) / answers.length;
    assert.ok(answer > 0.6 && answer < 1.6, `as loud as the note, on average: ${answer}`);
    const all = energy(0, 2.4);
    assert.ok(energy(0, 0.01) < 0.01 * all, 'the walls are a few metres away');
    let loudest = 0;
    for (let t = 0; t < 0.2; t += 0.001) loudest = Math.max(loudest, energy(t, t + 0.001));
    assert.ok(loudest < 0.05 * all, 'no single echo sticks out');
    const fall = 10 * Math.log10(energy(0.2, 0.3) / energy(1.2, 1.3));
    assert.ok(fall > 25 && fall < 40, `${fall} dB in a second`);
    const rough = (from, to) => { let sum = 0; for (let i = from * RATE; i < to * RATE; i++) sum += (out[i + 1] - out[i]) ** 2; return sum / energy(from, to); };
    assert.ok(rough(1, 1.2) < 0.5 * rough(0.05, 0.15), 'the highs go first');
    assert.ok(Math.abs(out.at(-1)) < 1e-6);
  }
  const power = (out) => out.reduce((sum, x) => sum + x * x, 0);
  assert.ok(Math.abs(sides[0].reduce((sum, x, i) => sum + x * sides[1][i], 0)) < 0.1 * Math.sqrt(power(sides[0]) * power(sides[1])), 'left and right differ');
  assert.deepEqual(roomEcho(350), sides[0], 'and it is the same room every time');
});

// ---- the choir ----

test('the mouth opens from oo through oh to ah', () => {
  const near = (value, wanted) => assert.ok(Math.abs(value / wanted - 1) < 0.15, `${value.toFixed(0)} Hz, not ${wanted}`);
  // What phoneticians measured: men (Peterson and Barney 1952) and the usual tables for sung vowels.
  const [oo, oh, ah] = [0, 0.5, 1].map((width) => mouth(width, 45).map(({ at }) => at));
  near(oo[0], 300); near(oo[1], 600);
  near(oh[0], 400); near(oh[1], 750);
  near(ah[0], 690); near(ah[1], 1060);
  for (const midi of [43, 60, 83]) {
    let before = 0;
    for (let width = 0; width <= 1; width += 0.05) {
      const resonances = mouth(width, midi);
      assert.ok(resonances[0].at >= before && resonances[0].at >= hz(midi) - 1e-6);
      before = resonances[0].at;
      for (let k = 1; k < 5; k++) assert.ok(resonances[k].at > resonances[k - 1].at, 'in order');
      assert.ok(resonances.every(({ q, gain }) => q > 0.5 && gain > 0));
      assert.ok(carry(resonances, midi) > 0.1 && carry(resonances, midi) < 10);
    }
  }
});

// ---- what is asked of the browser ----

/**
 * Just enough of the Web Audio API to see which sources the engine starts and stops, and when. Nothing sounds. Its clock moves
 * on by `tick` with every node that is built, as the real one does while a slow page is busy.
 */
function pretend(t, tick = 0) {
  const ctx = { currentTime: 1, sampleRate: RATE, destination: {} }, sources = [];
  class Param {
    constructor(value) { this.value = value; }
  }
  for (const name of ['setValueAtTime', 'linearRampToValueAtTime', 'setTargetAtTime', 'cancelScheduledValues']) {
    Param.prototype[name] = (...numbers) => assert.ok(numbers.every(Number.isFinite), `${name}(${numbers})`);
  }
  class Node {
    constructor(_, options = {}) {
      Object.assign(this, options);
      for (const name of ['gain', 'pan', 'frequency', 'detune', 'Q', 'playbackRate', 'offset']) this[name] = new Param(options[name]);
      ctx.currentTime += tick;
    }
    connect(to) { return to; }
    disconnect() {}
  }
  class Source extends Node {
    start(at, offset, length) { sources.push(Object.assign(this, { at, late: ctx.currentTime - at, end: length ? at + length / this.playbackRate.value : Infinity })); }
    stop(at) { this.end = at; }
  }
  class Buffer {
    constructor({ length }) { this.samples = new Float32Array(length); }
    getChannelData() { return this.samples; }
    copyToChannel() {}
  }
  const made = { AudioBuffer: Buffer, PeriodicWave: Node, OfflineAudioContext: class { decodeAudioData = () => new Buffer({ length: 80 * RATE }); } };
  for (const name of ['Gain', 'StereoPanner', 'BiquadFilter', 'Convolver', 'Delay', 'ChannelMerger', 'ChannelSplitter', 'DynamicsCompressor', 'WaveShaper', 'Analyser']) made[`${name}Node`] = Node;
  for (const name of ['Oscillator', 'AudioBufferSource', 'ConstantSource']) made[`${name}Node`] = Source;
  Object.assign(globalThis, made);
  t.after(() => { for (const name of Object.keys(made)) delete globalThis[name]; });
  t.mock.method(globalThis, 'fetch', async (url) => new Response(readFileSync(url)));
  return { ctx, sources };
}

test('voices that share a note never all begin at once, however busy the page is', async (t) => {
  const { ctx, sources } = pretend(t, 0.004), sound = createSound({ context: ctx }), string = { id: 1, lines: [{}] };
  for (const instrument of ['choir', 'synth']) {
    for (const event of [{ type: 'pluck', line: 0, midi: 60, velocity: 1 }, { type: 'hold', notes: [60], level: 1, width: 0.5, pan: 0 }]) {
      sources.length = 0;
      sound.play({ ...event, string, instrument });
      const voices = sources.filter((source) => source.periodicWave || source.type);
      assert.ok(voices.length >= 3);
      for (const { late } of voices) assert.ok(late <= 0, `${instrument}, ${event.type}: asked for ${(late * 1000).toFixed(1)} ms ago`);
      sound.play({ type: 'rest', string });
    }
  }
});

test('whatever begins to sound also ends, even if no more events come', async (t) => {
  const { ctx, sources } = pretend(t), sound = createSound({ context: ctx });
  sources.length = 0; // the desk's own never stops
  assert.equal(sound.rate(), ctx.sampleRate);
  await Promise.all(INSTRUMENTS.map(({ id }) => sound.load(id)));
  let seed = 5;
  const random = (most) => Math.floor((seed = seed * 16807 % 2147483647) / 2147483647 * most);
  for (let i = 0; i < 4000; i++) {
    const id = random(9), lines = id % 2 ? 1 : 4, string = { id, lines: Array(lines).fill({}) }, midi = 45 + random(40);
    const instrument = INSTRUMENTS[(id + Math.floor(i / 500)) % 8].id; // every string changes it now and then
    const kind = ['hold', 'hold', 'hold', 'hold', 'pluck', 'pluck', 'pluck', 'bend', 'rest', 'end'][random(10)];
    sound.play({
      type: kind, string, instrument, midi, notes: string.lines.map((_, k) => midi + 4 * k), line: random(lines), pan: 0, width: random(10) / 10,
      level: 0.8, velocity: 0.3 + random(8) / 10, delay: random(10) / 100, kept: random(2) === 1, removed: random(2) === 1,
    });
    ctx.currentTime += random(30) / 1000;
    await null; // the next frame
  }
  assert.ok(sources.length > 2000);
  for (const { end } of sources) assert.ok(end < ctx.currentTime + 15, `still sounds ${end - ctx.currentTime} s later`);
});

// ---- without speakers ----

test('nothing breaks where there is no sound yet', async () => {
  const sound = createSound(), string = { id: 1, lines: [{}] }, wave = new Float32Array(512).fill(1);
  sound.setVolume(0.5);
  for (const event of [{ type: 'start', string }, { type: 'pluck', string, line: 0, midi: 60, velocity: 1, delay: 0, at: 0.5, pan: 0, width: 0, instrument: 'synth' },
    { type: 'hold', string, notes: [60], level: 1, width: 0, pan: 0, instrument: 'choir' }, { type: 'bend', string, midi: 61 }, { type: 'rest', string }, { type: 'end', string, kept: false, removed: false }, { type: 'nonsense' }]) sound.play(event);
  sound.silence();
  sound.wave(wave);
  assert.equal(sound.level(), 0);
  assert.equal(sound.rate(), RATE);
  assert.ok(wave.every((x) => x === 0));
  assert.ok(sound.loaded('choir') && sound.loaded('synth') && !sound.loaded('guitar'));
  await sound.load('choir');
  await assert.rejects(sound.load('banjo'), /banjo/);
});

test('recordings that do not load say so, once for all who asked, and can be asked for again', async (t) => {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => { asked.push(String(url)); return { ok: false, status: 503 }; });
  const sound = createSound();
  const answers = await Promise.allSettled([sound.load('guitar'), sound.load('guitar'), sound.load('harp')]);
  assert.deepEqual(answers.map((a) => a.status), ['rejected', 'rejected', 'rejected']);
  assert.match(answers[0].reason.message, /Spanish guitar.*503/);
  assert.match(answers[2].reason.message, /Harp/);
  assert.equal(asked.length, 1, 'one list of notes for everybody');
  assert.ok(!sound.loaded('guitar'));
  await assert.rejects(sound.load('guitar'), /Spanish guitar/);
  assert.equal(asked.length, 2);
});
