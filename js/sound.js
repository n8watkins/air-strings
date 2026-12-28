// The instruments: turns the events of strings.js into sound.
//
// Six of them are recordings of real ones (sounds/notes.json says what is in each file), the choir and the synth are made here.
// The way of a sound: voice -> its instrument's channel (tone, level) -> mix, room and echo -> volume -> levelling -> speakers.
import { hz } from './music.js';

/** low: the ladder starts at the first home note from here up. ring: seconds a plucked line visibly swings, about as long as it is heard. */
export const INSTRUMENTS = [
  { id: 'guitar', name: 'Spanish guitar', kind: 'plucked', low: 40, shape: 'strum', ring: 2.2 },
  { id: 'electric', name: 'Electric guitar', kind: 'plucked', low: 40, shape: 'power', ring: 3.6 },
  { id: 'bass', name: 'Bass guitar', kind: 'plucked', low: 28, shape: 'power', ring: 2.6 },
  { id: 'harp', name: 'Harp', kind: 'plucked', low: 48, shape: 'roll', ring: 2.4 },
  { id: 'violin', name: 'Violin', kind: 'held', low: 55, shape: 'pad', ring: 0.7 },
  { id: 'kalimba', name: 'Kalimba', kind: 'plucked', low: 55, shape: 'roll', ring: 1.9 },
  { id: 'choir', name: 'Choir', kind: 'held', low: 43, shape: 'pad', ring: 0.7 },
  { id: 'synth', name: 'Synth', kind: 'held', low: 45, shape: 'pad', ring: 0.7 },
];

/**
 * How each one is mixed.
 * level: makes them equally loud (all eight play the same phrase within 1.5 LU of each other). lean: dB quieter per octave
 * upwards, where high notes would jump out. eq: the channel's filters. drive: how hard it pushes its amplifier.
 * room, echo: how much of it goes there. dark, bright: how far up the softest and the hardest pluck reach, in Hz.
 * Time constants, in seconds: decay, of a plucked note by itself. next, of a note that makes way for another on its line.
 * fall, of a held note that is let go. rings: other notes of a string ring on, as if each had a string or a tine of its own.
 */
const MIX = {
  guitar: {
    level: 1.43, room: 0.22, dark: 1900, bright: 15000, decay: 0.5, next: 0.022,
    eq: [{ type: 'highpass', frequency: 70 }, { type: 'peaking', frequency: 200, Q: 1.2, gain: -2.5 }, { type: 'highshelf', frequency: 2200, gain: 4 }],
  },
  electric: {
    level: 2.04, room: 0.15, echo: 0.12, dark: 1500, bright: 8000, decay: 1.5, next: 0.012, drive: 5,
    eq: [{ type: 'highpass', frequency: 85 }, { type: 'lowshelf', frequency: 220, gain: -8 }, { type: 'peaking', frequency: 800, Q: 0.6, gain: 6 },
      { type: 'peaking', frequency: 2900, Q: 0.9, gain: -6 }],
  },
  bass: {
    level: 1, lean: 3, room: 0.08, dark: 900, bright: 5000, decay: 0.8, next: 0.028, drive: 2.5,
    eq: [{ type: 'highpass', frequency: 35 }, { type: 'lowshelf', frequency: 130, gain: -8 }, { type: 'highshelf', frequency: 330, gain: 12 }],
  },
  harp: {
    level: 1.25, lean: 1.5, room: 0.32, dark: 1600, bright: 15000, decay: 0.5, next: 1, rings: true,
    eq: [{ type: 'highpass', frequency: 90 }],
  },
  violin: {
    level: 1.23, lean: 1.5, room: 0.34, decay: 0.4, next: 0.05, fall: 0.06,
    eq: [{ type: 'highpass', frequency: 150 }, { type: 'peaking', frequency: 3200, Q: 0.8, gain: -2.5 }],
  },
  kalimba: {
    level: 1.31, room: 0.28, dark: 1800, bright: 16000, decay: 0.4, next: 1, rings: true,
    eq: [{ type: 'highpass', frequency: 130 }, { type: 'highshelf', frequency: 2000, gain: 5 }],
  },
  choir: { level: 0.175, room: 0.72, decay: 0.4, next: 0.08, fall: 0.11, eq: [{ type: 'highpass', frequency: 90 }] },
  synth: { level: 0.216, room: 0.26, echo: 0.3, decay: 0.3, next: 0.03, fall: 0.06, eq: [{ type: 'highpass', frequency: 45 }] },
};

const SOUNDS = new URL('../sounds/', import.meta.url);
const RATE = 48000; // samples per second of the recordings and of the room, whatever the speakers run at

const MOST = 28; // plucked notes in the air at once
const STEAL = 0.005; // time constant of a note that has to go to make room for another,
const DAMP = 0.03; // of the notes of a string that is taken away,
const FADE = 0.17; // and of one that snaps: gone in about half a second
const GONE = 8; // time constants until nothing is left (-70 dB)
const PATIENCE = 0.4; // s without news until a held note lets go by itself

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const blend = (a, b, t) => a + (b - a) * t;
const sweep = (a, b, t) => a * (b / a) ** t; // the same for frequencies, where equal ratios sound equally far
const jitter = (most) => (Math.random() * 2 - 1) * most;
const cents = (midi) => (midi - 69) * 100; // for the oscillators, which are all tuned to A4 = 440 Hz

/** How much of its size a note keeps on an instrument whose high notes are held back. */
const weigh = (id, midi) => 10 ** ((MIX[id].lean ?? 0) * (60 - midi) / 240);

/** For what takes a moment to work out: it is done the first time somebody asks, and kept. */
function once(make) {
  let made = null;
  return () => (made ??= make());
}

/** Samples as something that can be played, one array for each channel. */
function tape(rate, channels) {
  const buffer = new AudioBuffer({ numberOfChannels: channels.length, length: channels[0].length, sampleRate: rate });
  channels.forEach((samples, i) => buffer.copyToChannel(samples, i));
  return buffer;
}

/** Connects nodes in a row. */
const chain = (...nodes) => { nodes.reduce((from, to) => from.connect(to)); };

// ---------------------------------------------------------------------------------------------------------------------
// The recordings

/** The recorded note closest to a pitch. */
export const nearest = (takes, midi) => takes.reduce((best, take) => (Math.abs(take.midi - midi) < Math.abs(best.midi - midi) ? take : best));

/** How fast to play a recorded note to hear `midi`. */
export const speed = (take, midi) => 2 ** ((midi - take.midi - take.cents / 100) / 12);

/**
 * Finds the instant each note speaks, in the samples as this browser decoded them. An MP3 encoder puts a little silence in
 * front, and not every decoder takes out exactly that much, which moves all notes by the same few hundredths of a second.
 * Returns the notes with `start`, a hair ahead of the attack, and with everything else moved along.
 */
export function locate(samples, rate, notes) {
  const attacks = notes.map(({ at }) => {
    const from = Math.max(0, Math.round((at - 0.06) * rate)), to = Math.min(samples.length, Math.round((at + 0.12) * rate));
    let peak = 0, i = from;
    for (let k = from; k < to; k++) peak = Math.max(peak, Math.abs(samples[k]));
    while (i < to && Math.abs(samples[i]) < 0.1 * peak) i++;
    return i / rate;
  });
  const late = attacks.map((time, i) => time - notes[i].at).sort((a, b) => a - b)[notes.length >> 1] - 0.002; // 2 ms: an attack takes its time
  const shift = Math.abs(late) < 0.005 ? 0 : Math.round(late * rate) / rate;
  return notes.map((note, i) => {
    const at = note.at + shift;
    return { ...note, at, start: Math.max(at - 0.003, attacks[i] - 0.0015), loop: note.loop?.map((time) => time + shift) };
  });
}

/** Makes the end of a loop run into its beginning, so that it can go round without a tick. */
export function closeLoop(samples, rate, [from, to]) {
  const a = Math.round(from * rate), z = Math.round(to * rate), n = Math.round(0.04 * rate);
  for (let i = 0; i < n; i++) samples[z - n + i] = blend(samples[z - n + i], samples[a - n + i], i / n);
  samples.copyWithin(z, a, a + 8); // players read a little past the end to work out the points between two samples
}

// ---------------------------------------------------------------------------------------------------------------------
// The notes in the air

/**
 * Keeps track of plucked notes, and decides who gives way to whom. Pure: a note here is only
 * {string, line, instrument, midi, size, from, until}, with times in seconds, and `gone` {at, fall} once it has been let go.
 */
export function createRoster() {
  const notes = new Set();

  /** Roughly how loud a note is at a time. */
  function left({ size, from, instrument, gone }, time) {
    const since = (start) => Math.max(0, time - start);
    return size * Math.exp(-since(from) / MIX[instrument].decay) * (gone ? Math.exp(-since(gone.at) / gone.fall) : 1);
  }

  /** Lets a note go from a time on. False if it is on its way out already, and faster. */
  function release(note, time, fall) {
    const at = Math.max(time, note.from + 0.004); // one that has yet to begin is still heard for a moment
    if (note.gone?.at <= at && note.gone.fall <= fall) return false;
    note.gone = { at, fall };
    note.until = Math.min(note.until, at + GONE * fall);
    return true;
  }

  /** Takes in a new note on a string of so many lines. Returns the notes that were let go for it. */
  function join(note, now, lines) {
    const { string, line, from } = note, losers = [];
    for (const other of notes) {
      if (other.until <= now) notes.delete(other);
      // It takes the place of the last note on its line, and of lines the string no longer has.
      else if (other.string === string && (other.line === line || other.line >= lines)) {
        const [first, second] = other.from > from ? [note, other] : [other, note]; // a strum may still be on its way
        const { next, rings } = MIX[first.instrument], ringsOn = rings && first.instrument === second.instrument && first.midi !== second.midi;
        if (release(first, second.from, ringsOn ? next : Math.min(next, 0.04))) losers.push(first);
      }
    }
    const sounding = [...notes].filter((other) => other.until > from && other.gone?.fall !== STEAL);
    if (sounding.length >= MOST) {
      sounding.sort((a, b) => left(a, from) - left(b, from));
      for (const faint of sounding.slice(0, sounding.length - MOST + 1)) {
        release(faint, from, STEAL);
        losers.push(faint);
      }
    }
    notes.add(note);
    return losers;
  }

  return { notes, join, release };
}

// ---------------------------------------------------------------------------------------------------------------------
// The room

/** Repeatable random numbers, 0..1, so that the room and the singers are the same ones every time. */
function dice(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HALL = 2.4; // seconds until its last echo is gone

/**
 * What a hand clap sounds like in a small recital hall, one channel of it. In a real room echoes arrive ever more densely, with
 * the square of time, and each is weaker by as much: a few separate walls first, then a smooth wash. Walls and air take
 * the highs first, so it darkens as it fades.
 *
 * It answers a note below 1 kHz as loudly as the note itself, on average. That is where notes live, and it matters: an answer
 * that strong is out of step with some of them and would swallow them, so only a part of it is ever mixed in.
 */
export function roomEcho(seed) {
  const random = dice(seed), out = new Float32Array(HALL * RATE), low = 1 - Math.exp(-2 * Math.PI * 1000 / RATE);
  let a = 0, b = 0, c = 0, power = 0, chance = 0, open = 0, size = 0;
  for (let i = 0; i < out.length; i++) {
    if (i % 32 === 0) { // often enough for what changes this slowly
      const t = i / RATE;
      chance = Math.min(1, 9e5 * t * t / RATE);
      open = 1 - Math.exp(-2 * Math.PI * (650 + 5850 * Math.exp(-t / 0.5)) / RATE);
      size = Math.exp(-t / 0.3) * Math.min(1, (HALL - t) / 0.1);
    }
    const luck = random(), echo = luck < chance ? (luck < chance / 2 ? -1 : 1) / Math.sqrt(chance) : 0;
    a += (echo - a) * open;
    b += (a - b) * open;
    out[i] = b * size;
    c += (out[i] - c) * low;
    power += c * c;
  }
  const even = Math.sqrt(low / (2 - low) / power); // what the same lowpass leaves of the clap, over what it leaves of the echo
  for (let i = 0; i < out.length; i++) out[i] *= even;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The mixing desk

/** Two rooms out of hundreds, one for each ear: they begin softly, and no semitone rings much louder or softer in them than the others. */
const rooms = once(() => [350, 669].map(roomEcho));

/** The same echo for speakers that run at another rate: with more samples per second, each has to count for less. */
function resample(samples, rate) {
  if (rate === RATE) return samples;
  const out = new Float32Array(Math.floor((samples.length - 1) * rate / RATE));
  for (let i = 0; i < out.length; i++) {
    const at = i * RATE / rate, k = Math.floor(at);
    out[i] = blend(samples[k], samples[k + 1], at - k) * RATE / rate;
  }
  return out;
}

const PROBE = 1e-3; // a steady level sent through the compressor to read its gain
const REACH = 8; // how far over full scale the limiter still bends the wave instead of cutting it

/** Leaves everything below 0.7 alone and bends what is above it, so that nothing ever gets past 0.94 (-0.5 dBFS). */
const limit = (x) => {
  const over = Math.abs(x) - 0.7;
  return over <= 0 ? x : Math.sign(x) * (0.7 + 0.24 * Math.tanh(over / 0.24));
};

const curve = (length, f) => Float32Array.from({ length }, (_, i) => f(2 * i / (length - 1) - 1));

function createDesk(ctx) {
  const mix = new GainNode(ctx), volume = new GainNode(ctx, { gain: 0 }), analyser = new AnalyserNode(ctx, { fftSize: 2048 });

  const room = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 240 }); // a rumbling room is a muddy one
  const hall = tape(ctx.sampleRate, rooms().map((samples) => resample(samples, ctx.sampleRate)));
  chain(room, new ConvolverNode(ctx, { buffer: hall, disableNormalization: true }), mix);

  // An echo that swings from left to right and gets duller every time.
  const echo = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 2800, channelCount: 1, channelCountMode: 'explicit' });
  const left = new DelayNode(ctx, { delayTime: 0.31 }), right = new DelayNode(ctx, { delayTime: 0.31 });
  const sides = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
  chain(echo, left, right, new GainNode(ctx, { gain: 0.4 }), echo);
  left.connect(sides, 0, 0);
  right.connect(sides, 0, 1);
  chain(sides, mix);

  // The levelling. A compressor holds its input back by 6 ms, which would make every pluck late. So this one only listens: a
  // steady probe on its second channel comes out carrying the gain it wants, and that is laid on the real signal without delay.
  const ear = new ChannelMergerNode(ctx, { numberOfInputs: 2 }), probe = new ConstantSourceNode(ctx, { offset: PROBE });
  const compressor = new DynamicsCompressorNode(ctx, { threshold: -20, knee: 20, ratio: 4, attack: 0.005, release: 0.2 });
  const heard = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 }), wanted = new GainNode(ctx, { gain: 1 / PROBE / REACH });
  const levelled = new GainNode(ctx, { gain: 0 });
  volume.connect(ear, 0, 0);
  probe.connect(ear, 0, 1);
  probe.start();
  chain(ear, compressor, heard);
  heard.connect(wanted, 1);
  wanted.connect(levelled.gain);

  const limiter = new WaveShaperNode(ctx, { curve: curve(8193, (x) => limit(x * REACH)) });
  mix.connect(analyser);
  chain(mix, volume, levelled, limiter, ctx.destination);

  const channels = new Map();
  /** Where an instrument's voices go in. */
  function channel(id) {
    if (!channels.has(id)) {
      const { level, eq, drive, room: far, echo: again } = MIX[id];
      const input = new GainNode(ctx), output = new GainNode(ctx, { gain: level });
      const amplifier = drive ? [new WaveShaperNode(ctx, { curve: curve(4097, (x) => Math.tanh(x * drive) / drive) })] : [];
      chain(input, ...eq.map((options) => new BiquadFilterNode(ctx, options)), ...amplifier, output, mix);
      chain(output, new GainNode(ctx, { gain: far }), room);
      if (again) chain(output, new GainNode(ctx, { gain: again }), echo);
      channels.set(id, input);
    }
    return channels.get(id);
  }

  return { analyser, volume: volume.gain, channel };
}

// ---------------------------------------------------------------------------------------------------------------------
// The choir's mouths

const TILT = 1.2; // the harmonics of vocal cords fall off as n ** -TILT, before the mouth shapes them

/** The vowels a widening string sings through: where each resonance of the mouth is (Hz), how strong (dB) and how wide (Hz). */
const VOWELS = [
  { at: [330, 700, 2700, 3500, 4600], db: [0, -14, -32, -38, -50], wide: [60, 70, 150, 180, 220] }, // oo
  { at: [460, 820, 2800, 3500, 4600], db: [0, -9, -24, -30, -46], wide: [70, 80, 120, 150, 200] }, // oh
  { at: [780, 1180, 2850, 3600, 4700], db: [0, -5, -18, -25, -42], wide: [80, 90, 120, 150, 200] }, // ah
];

/** What singers sing with: the way a voice wanders, 20 s of it at 8 kHz, and a second of breath for each ear. */
const lungs = once(() => {
  const random = dice(11);
  // Vibrato that never quite repeats itself, over a slow drift. It is made of whole turns, so it can go round.
  const slow = () => {
    const parts = Array.from({ length: 6 }, () => ({ turns: 2 + Math.floor(random() * 16), phase: random() * 2 * Math.PI }));
    return (x) => parts.reduce((sum, { turns, phase }) => sum + Math.sin(turns * x + phase), 0) / 2.4;
  };
  const drift = slow(), hurry = slow(), depth = slow(), steps = 2000;
  const points = Array.from({ length: steps + 1 }, (_, i) => {
    const x = 2 * Math.PI * i / steps;
    return (1 + 0.25 * depth(x)) * Math.sin(108 * x + 1.6 * hurry(x)) + 0.25 * drift(x);
  });
  const sway = new Float32Array(160000), each = sway.length / steps;
  for (let i = 0; i < sway.length; i++) sway[i] = blend(points[Math.floor(i / each)], points[Math.floor(i / each) + 1], i / each % 1);
  return { sway, breath: [0, 1].map(() => Float32Array.from({ length: RATE }, () => random() * 2 - 1)) };
});

/** The five resonances of a mouth that is as open as the string is wide, on somebody who sings this note. */
export function mouth(width, midi) {
  const x = clamp(width) * (VOWELS.length - 1), i = Math.min(VOWELS.length - 2, Math.floor(x)), t = x - i;
  const from = VOWELS[i], to = VOWELS[i + 1], note = hz(midi);
  const short = blend(0.86, 1.02, clamp((midi - 50) / 18)); // women have shorter throats than men, which moves everything up
  // High notes lie above where the lowest resonance would be, and singers open up until it fits.
  const lowest = Math.max(note, sweep(from.at[0], to.at[0], t) * short);
  return VOWELS[0].at.map((_, k) => {
    const at = k ? Math.max(lowest * (1 + 0.25 * k), sweep(from.at[k], to.at[k], t) * short) : lowest;
    const wide = Math.max(blend(from.wide[k], to.wide[k], t), 0.25 * note);
    return { at, q: at / wide, gain: 10 ** (blend(from.db[k], to.db[k], t) / 20) * (at / lowest) ** TILT };
  });
}

/**
 * How loud a note gets in such a mouth. Harmonics hit a resonance or miss it: without evening that out some notes would shout.
 * And the higher a note, the fewer of them there are for the ear to add up: above D4 it needs a little more to seem as loud.
 */
export function carry(resonances, midi) {
  let power = 0;
  for (let n = 1; n <= 40; n++) {
    const f = n * hz(midi);
    let re = 0, im = 0;
    resonances.forEach(({ at, q, gain }, k) => { // the same filters as in resonator(), as complex numbers
      const x = f / at, c = 1 - x * x, d = x / q, size = (k % 2 ? 1 : -1) * gain / (c * c + d * d);
      re += size * (k ? d * d : c / q);
      im += size * (k ? d * c : -d / q);
    });
    power += (re * re + im * im) / n ** (2 * TILT) * (1 + 1.5 / (1 + (1700 / f) ** 2)); // ears favour the higher ones
  }
  return Math.sqrt(power) * 10 ** (-Math.max(0, midi - 62) / 100);
}

// ---------------------------------------------------------------------------------------------------------------------
// The engine

/** Pass an OfflineAudioContext as `context` to render without speakers. Otherwise nothing sounds until unlock(). */
export function createSound({ context = null } = {}) {
  let ctx = null, desk = null;
  let loudness = 0.8;
  let opened = 0; // when the context was made, by the page's clock

  function open(made) {
    ctx = made;
    desk = createDesk(ctx);
    opened = performance.now();
    desk.volume.setTargetAtTime(loudness ** 2, ctx.currentTime, 0.02);
  }

  // ---- loading ----
  const loads = new Map(); // instrument id -> promise
  const recordings = {}; // instrument id -> {buffer, gain, takes}
  const isMade = (id) => id === 'choir' || id === 'synth'; // these need no recordings
  let book = null; // promise of notes.json

  async function get(file) {
    const answer = await fetch(new URL(file, SOUNDS));
    if (!answer.ok) throw new Error(`${file}: ${answer.status}`);
    return answer;
  }

  async function record(id) {
    book ??= get('notes.json').then((answer) => answer.json()).catch((error) => { book = null; throw error; });
    const { file, gain, notes } = (await book)[id];
    const bytes = await (await get(file)).arrayBuffer();
    const buffer = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes);
    const samples = buffer.getChannelData(0), takes = locate(samples, RATE, notes);
    for (const { loop } of takes) if (loop) closeLoop(samples, RATE, loop);
    recordings[id] = { buffer, gain, takes };
    rooms(); // now, so that the first click doesn't have to wait for them
  }

  async function load(id) {
    const instrument = INSTRUMENTS.find((one) => one.id === id);
    if (!instrument) throw new Error(`There is no instrument called ${id}.`);
    if (id === 'choir') lungs(); // now, so that the first note doesn't have to wait for them
    if (isMade(id)) return;
    if (!loads.has(id)) {
      loads.set(id, record(id).catch((cause) => {
        loads.delete(id); // so that it can be tried again
        throw new Error(`The recordings of the ${instrument.name} didn't load: ${cause.message}`, { cause });
      }));
    }
    await loads.get(id);
  }

  const loaded = (id) => isMade(id) || id in recordings;

  // ---- time ----
  let frame = null;
  /** Now, and the same now for all events of one frame: the clock can tick between two strings of a strum. */
  function clock() {
    if (frame === null) {
      frame = ctx.currentTime;
      queueMicrotask(() => { frame = null; });
    }
    return frame;
  }

  /** A time that is not over yet. The speakers don't wait while the page puts a voice together, and what is asked for too late begins at once. */
  const ahead = (time) => Math.max(time, ctx.currentTime);

  // ---- voices ----

  /** The way out for one voice: a gain to let go with, a place between the speakers, and the sources that stop with it. */
  function outlet(to, place, size = 1) {
    const amp = new GainNode(ctx, { gain: size }), pan = new StereoPannerNode(ctx, { pan: clamp(place, -1, 1) }), sources = new Set();
    chain(amp, pan, to);
    return {
      input: amp,
      amp: amp.gain,
      pan: pan.pan,
      add(source) {
        sources.add(source);
        source.onended = () => {
          sources.delete(source);
          if (!sources.size) pan.disconnect();
        };
      },
      /** Retires one source, while the others play on. */
      drop(source, at) {
        sources.delete(source);
        source.stop(at);
      },
      stop(at) { for (const source of sources) source.stop(at); },
    };
  }

  const roster = createRoster();
  const held = new Map(); // string id -> what it sings

  /** Makes heard that a note has been let go. */
  function fade({ out, until, gone: { at, fall } }) {
    out.amp.setTargetAtTime(0, at, fall);
    out.stop(until);
  }

  function letGo(note, fall) {
    if (roster.release(note, clock(), fall)) fade(note);
  }

  function pluck({ string, line = 0, midi, instrument, velocity, delay = 0, pan = 0, at = 0.5, width = 0.5 }) {
    if (!loaded(instrument)) return;
    const now = clock(), from = now + delay, lines = string.lines?.length || 1;
    // The lines of a chord are not each hit as hard as one line alone.
    const size = velocity ** 1.2 * lines ** -0.3 * weigh(instrument, midi) * (1 + jitter(0.06));
    const out = outlet(instrument === 'choir' ? openMouth(midi).input : desk.channel(instrument), 0.6 * pan + 0.1 * (line - (lines - 1) / 2));
    const note = { string: string.id, line, instrument, midi, size, from, until: from, gone: null, out };
    PLUCKS[instrument](note, { velocity, at, width });
    roster.join(note, now, lines).forEach(fade);
  }

  /** A plucked recording. Harder is louder and brighter, and so is closer to an end of the string. */
  function recorded(note, { velocity, at }) {
    const { buffer, gain, takes } = recordings[note.instrument], { dark, bright, drive } = MIX[note.instrument], { from } = note;
    const take = nearest(takes, note.midi), playbackRate = speed(take, note.midi + jitter(0.012));
    const length = take.at + take.length - take.start, lasts = length / playbackRate;
    const edge = Math.abs(2 * at - 1), top = sweep(dark, bright, clamp((velocity - 0.3) / 0.7)) * 2 ** (edge - 0.3 + jitter(0.15));
    const source = new AudioBufferSourceNode(ctx, { buffer, playbackRate }), size = new GainNode(ctx, { gain: 0 });
    size.gain.setValueAtTime(0, from);
    size.gain.linearRampToValueAtTime(note.size * gain, from + 0.001);
    if (drive) size.gain.setTargetAtTime(0, from + 0.62 * lasts, 0.09 * lasts); // an amplifier is still loud when the recording ends
    chain(source, new BiquadFilterNode(ctx, { type: 'lowpass', Q: -5, frequency: clamp(top, 3 * hz(note.midi), 20000) }), size, note.out.input);
    note.out.add(source);
    source.start(from, take.start, length);
    note.until = from + lasts;
    note.bend = (midi, now) => source.playbackRate.setTargetAtTime(speed(take, midi), now, 0.025);
  }

  // ---- the violin ----

  /** Starts a recorded violin note that lasts for as long as anyone wants. */
  function bow(take, midi, from, offset, to) {
    const [loopStart, loopEnd] = take.loop;
    const source = new AudioBufferSourceNode(ctx, { buffer: recordings.violin.buffer, playbackRate: speed(take, midi), loop: true, loopStart, loopEnd });
    source.connect(to);
    source.start(from, offset);
    return source;
  }

  /** One stroke of the bow, about 0.8 s: it swells and dies. */
  function stroke(note, { velocity }) {
    const { gain, takes } = recordings.violin, take = nearest(takes, note.midi), { from } = note, size = note.size * gain;
    const swell = new GainNode(ctx, { gain: 0 });
    swell.gain.setValueAtTime(0, from);
    swell.gain.linearRampToValueAtTime(size * (0.3 + 0.4 * velocity), from + 0.015);
    swell.gain.linearRampToValueAtTime(size, from + 0.2);
    swell.gain.setTargetAtTime(0, from + 0.42, 0.11);
    swell.connect(note.out.input);
    note.out.add(bow(take, note.midi + jitter(0.012), from, take.start, swell));
    note.until = from + 1.3;
    note.out.stop(note.until);
  }

  function violin(out) {
    const { gain, takes } = recordings.violin, lines = [];
    const tone = new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 2300 });
    tone.connect(out.input);

    /** Lets a line sound from another recording. */
    function use(line, take, midi, now, offset, rise) {
      const fade = new GainNode(ctx, { gain: 0 });
      fade.gain.setTargetAtTime(gain, now, rise);
      fade.connect(line.side);
      Object.assign(line, { take, fade: fade.gain, source: bow(take, midi, now, offset, fade) });
      out.add(line.source);
    }

    /** Legato: the pitch slides over like a finger on the string, and the bow does not stop. */
    function slide(line, midi, now) {
      const here = line.to + (line.from - line.to) * Math.exp((line.since - now) / line.ease);
      const ease = Math.abs(midi - line.to) < 0.9 ? 0.03 : 0.015; // following a hand, or a finger coming down on the next note
      Object.assign(line, { from: here, to: midi, since: now, ease });
      line.source.playbackRate.setTargetAtTime(speed(line.take, midi), now, ease);
      const best = nearest(takes, midi);
      if (Math.abs(best.midi - midi) + 0.3 > Math.abs(line.take.midi - midi)) return;
      // Too far for this recording: hand over to the next one, past its attack, while both make the same slide.
      line.fade.setTargetAtTime(0, now, 0.022);
      out.drop(line.source, now + GONE * 0.022);
      use(line, best, here, now, best.at + 0.18, 0.014);
      line.source.playbackRate.setTargetAtTime(speed(best, midi), now, ease);
    }

    return ({ notes, width }, now) => {
      tone.gain.setTargetAtTime(blend(-4, 0, width), now, 0.08);
      notes.forEach((midi, i) => {
        if (lines[i]) {
          if (Math.abs(midi - lines[i].to) > 0.005) slide(lines[i], midi, now);
          return;
        }
        const side = new StereoPannerNode(ctx, { pan: 0.25 * (i - (notes.length - 1) / 2) }), take = nearest(takes, midi);
        side.connect(tone);
        lines[i] = { side, from: midi, to: midi, since: now, ease: 1 };
        use(lines[i], take, midi, now, take.start, 0.0005);
      });
      return blend(0.85, 1, width) * weigh('violin', notes[0]);
    };
  }

  // ---- the choir ----
  let chest = null;
  /** What all singers share: the sound of their vocal cords, how a voice wanders, breath, and the open mouths of short notes. */
  function voices() {
    if (chest) return chest;
    const imag = Float32Array.from({ length: 80 }, (_, n) => (n ? n ** -TILT : 0)), { sway, breath } = lungs();
    const cords = new PeriodicWave(ctx, { imag, disableNormalization: true });
    chest = { cords, sway: tape(8000, [sway]), breath: tape(RATE, breath), mouths: new Map() };
    return chest;
  }

  /** The resonances of a mouth as filters, side by side. `shape` moves them to those of another vowel. */
  function resonator(to) {
    const input = new GainNode(ctx);
    const parts = VOWELS[0].at.map((_, k) => {
      const filter = new BiquadFilterNode(ctx, { type: k ? 'bandpass' : 'lowpass' }), gain = new GainNode(ctx, { gain: 0 });
      for (const param of [filter.frequency, filter.Q]) param.automationRate = 'k-rate'; // plenty for a mouth, and far cheaper
      chain(input, filter, gain, to);
      return { at: filter.frequency, q: filter.Q, gain: gain.gain };
    });
    let isNew = true;
    function shape(resonances, scale, size, now) {
      resonances.forEach(({ at, q, gain }, k) => {
        // The lowest is a lowpass, so that notes below it come through. That kind takes its q in dB, and is q times as loud where it peaks.
        const goal = { at: at * scale, q: k ? q : 20 * Math.log10(q), gain: (k % 2 ? 1 : -1) * gain * size / (k ? 1 : q) };
        for (const name of ['at', 'q', 'gain']) {
          if (isNew) parts[k][name].setValueAtTime(goal[name], now);
          else parts[k][name].setTargetAtTime(goal[name], now, 0.05);
        }
      });
      isNew = false;
    }
    return { input, shape };
  }

  /** One singer, with a pitch, a vibrato and a place in the row of their own, who slides up into the first note. Returns how to move on to another. */
  function singer({ midi, from, size, rise, off, place, to, out }) {
    const { cords, sway } = voices(), lag = 0.5 * rise * Math.random(), ease = 0.035 + jitter(0.01);
    const voice = new OscillatorNode(ctx, { periodicWave: cords, frequency: 440 });
    const wander = new AudioBufferSourceNode(ctx, { buffer: sway, loop: true, playbackRate: 1 + jitter(0.11) });
    const depth = new GainNode(ctx, { gain: 4 }), amp = new GainNode(ctx, { gain: 0 });
    voice.detune.setValueAtTime(cents(midi) + off - 70 + jitter(30), from);
    voice.detune.setTargetAtTime(cents(midi) + off, from, 0.04 + jitter(0.01));
    depth.gain.setTargetAtTime(20 + jitter(6), from + 0.4 + jitter(0.15), 0.3); // vibrato takes a moment to come in
    amp.gain.setTargetAtTime(size * (1 + jitter(0.15)), from + lag, rise);
    chain(wander, depth, voice.detune);
    chain(voice, amp, new StereoPannerNode(ctx, { pan: place }), to);
    voice.start(ahead(from) + Math.random() / hz(midi)); // or they would all begin in step, as one loud voice
    wander.start(from, 20 * Math.random());
    out.add(voice);
    out.add(wander);
    return (next, now) => voice.detune.setTargetAtTime(cents(next) + off, now + lag, ease);
  }

  /** Several singers on one note, spread evenly around its pitch so that together they are in tune. Low voices need more room to blend. */
  function row(count, { midi, from, rise, to, out }) {
    const apart = 13 + 0.4 * Math.max(0, 62 - midi); // cents
    return Array.from({ length: count }, (_, i) => singer({
      midi, from, rise, out,
      size: 1 / Math.sqrt(count),
      off: apart * (2 * i / (count - 1) - 1),
      place: 0.7 * (2 * (i * 5 % count) / (count - 1) - 1), // neighbours in pitch stand apart
      to: to[i % to.length],
    }));
  }

  function choir(out) {
    const lines = [], mouths = [resonator(out.input), resonator(out.input)], to = mouths.map((one) => one.input);
    const air = new AudioBufferSourceNode(ctx, { buffer: voices().breath, loop: true }), breath = new GainNode(ctx, { gain: 0.1 });
    chain(air, breath, to[0]);
    out.add(air);
    let sung = ''; // what the mouths are shaped for
    return ({ notes, width }, now) => {
      if (!sung) {
        air.start(now);
        breath.gain.setTargetAtTime(0.03, now, 0.1); // a little more of it at the start
      }
      const wanted = [width, ...notes].map((x) => x.toFixed(2)).join();
      if (wanted !== sung) {
        sung = wanted;
        const resonances = mouth(width, notes.reduce((a, b) => a + b) / notes.length);
        const loud = Math.hypot(...notes.map((midi) => carry(resonances, midi))) / Math.sqrt(notes.length);
        mouths[0].shape(resonances, 0.97, 1 / loud, now); // two kinds of people
        mouths[1].shape(resonances, 1.05, 1 / loud, now);
      }
      notes.forEach((midi, i) => {
        if (!lines[i]) lines[i] = { midi, singers: row(notes.length > 1 ? 3 : 7, { midi, from: now, rise: 0.035, to, out }) };
        else if (Math.abs(midi - lines[i].midi) > 0.005) {
          lines[i].midi = midi;
          for (const sing of lines[i].singers) sing(midi, now);
        }
      });
      return blend(0.8, 1, width);
    };
  }

  /** Short notes share a few open mouths, one for each kind of singer: the resonances are the costly part. */
  function openMouth(midi) {
    const { mouths } = voices(), kind = 6 * Math.round(midi / 6);
    if (!mouths.has(kind)) {
      const { input, shape } = resonator(desk.channel('choir')), resonances = mouth(1, kind);
      shape(resonances, 1, 1, clock());
      mouths.set(kind, { input, resonances });
    }
    return mouths.get(kind);
  }

  /** A short sung “ah”. */
  function ah(note) {
    const { midi, from, out } = note, swell = new GainNode(ctx, { gain: 0 });
    swell.gain.setTargetAtTime(note.size / carry(openMouth(midi).resonances, midi), from, 0.015);
    swell.gain.setTargetAtTime(0, from + 0.32, 0.12);
    swell.connect(out.input);
    row(roster.notes.size > 10 ? 2 : 3, { midi, from, rise: 0.012, to: [swell], out });
    note.until = from + 1.3;
    out.stop(note.until);
  }

  // ---- the synth ----

  /** Saws a few hundredths of a semitone apart, half of them left and half right, over a softer one an octave below. */
  function saws(count, { midi, from, to, out, follow = [] }) {
    const sides = [-0.75, 0.75].map((pan) => new StereoPannerNode(ctx, { pan }));
    for (const side of sides) side.connect(to);
    const add = (type, frequency, off, gain, into) => {
      const wave = new OscillatorNode(ctx, { type, frequency, detune: cents(midi) + off });
      for (const pitch of follow) pitch.connect(wave.detune);
      chain(wave, new GainNode(ctx, { gain }), into);
      wave.start(ahead(from) + Math.random() / hz(midi)); // or they would all begin with the same edge
      out.add(wave);
    };
    for (let i = 0; i < count; i++) {
      const off = 2 * i / (count - 1) - 1;
      add('sawtooth', 440, 19 * off * Math.abs(off) ** 0.3, off ? 0.7 / Math.sqrt(count - 1) : 0.5, off ? sides[i % 2] : to);
    }
    add('triangle', 220, 0, 0.32, to);
  }

  /** A steep lowpass that sings a little where it cuts. */
  function steep(frequency, to) {
    const filters = [-3, 7].map((Q) => new BiquadFilterNode(ctx, { type: 'lowpass', frequency, Q }));
    chain(...filters, to);
    return { input: filters[0], cuts: filters.map((one) => one.frequency), lifts: filters.map((one) => one.detune) };
  }

  const cutoff = (width) => sweep(520, 7000, width);

  function synth(out, { width: first }, start) {
    const lines = [], { input, cuts, lifts } = steep(cutoff(first), out.input);
    for (const lift of lifts) { // every new note opens with a bite
      lift.setValueAtTime(1200, start);
      lift.setTargetAtTime(0, start, 0.12);
    }
    const wobble = new OscillatorNode(ctx, { frequency: 5.2 }), vibrato = new GainNode(ctx, { gain: 0 });
    vibrato.gain.setTargetAtTime(7, start + 0.5, 0.3);
    wobble.connect(vibrato);
    wobble.start(start);
    out.add(wobble);
    return ({ notes, width }, now) => {
      for (const cut of cuts) cut.setTargetAtTime(cutoff(width), now, 0.05);
      notes.forEach((midi, i) => {
        if (lines[i]) {
          lines[i].glide.setTargetAtTime(cents(midi) - lines[i].from, now, 0.024); // there in about 70 ms
          return;
        }
        const glide = new ConstantSourceNode(ctx, { offset: 0 });
        glide.start(now);
        out.add(glide);
        saws(notes.length > 1 ? 3 : 7, { midi, from: now, to: input, out, follow: [glide, vibrato] });
        lines[i] = { glide: glide.offset, from: cents(midi) };
      });
      return blend(1.15, 0.8, width); // an open filter is loud enough by itself
    };
  }

  /** The synth's pluck: its filter snaps shut. */
  function blip(note, { velocity, width }) {
    const { midi, out } = note, from = ahead(note.from), swell = new GainNode(ctx, { gain: 0 });
    const open = cutoff(blend(width, 1, 0.5)) * (0.5 + 0.8 * velocity), { input, cuts } = steep(open, swell);
    for (const cut of cuts) cut.setTargetAtTime(Math.max(300, 1.2 * hz(midi)), from, 0.09);
    swell.gain.setTargetAtTime(1.25 * note.size, from, 0.002);
    swell.gain.setTargetAtTime(0, from + 0.05, 0.2);
    swell.connect(out.input);
    saws(roster.notes.size > 10 ? 2 : 3, { midi, from, to: input, out });
    note.until = from + 1.4;
    out.stop(note.until);
  }

  // ---- held notes ----

  const PLUCKS = { guitar: recorded, electric: recorded, bass: recorded, harp: recorded, kalimba: recorded, violin: stroke, choir: ah, synth: blip };
  const HELD = { violin, choir, synth };

  /**
   * One update of a held string. Its release is always already scheduled, PATIENCE from the last update: when the updates stop
   * it lets go by itself, even if they stopped because the whole page froze.
   */
  function hold(event) {
    const { string, notes, instrument, level, pan } = event, now = clock();
    if (!(instrument in HELD) || !loaded(instrument)) return;
    let one = held.get(string.id);
    if (one && (one.instrument !== instrument || one.lines !== notes.length || now > one.until)) {
      rest(event);
      one = null;
    }
    const isNew = !one;
    if (isNew) {
      const out = outlet(desk.channel(instrument), 0.5 * pan, 0);
      one = { instrument, lines: notes.length, out, until: 0, update: HELD[instrument](out, event, now) };
      held.set(string.id, one);
    }
    const { out } = one, { fall } = MIX[instrument], size = one.update(event, now) * level * notes.length ** -0.33;
    out.amp.cancelScheduledValues(now);
    if (isNew) out.amp.setValueAtTime(size, now);
    else out.amp.setTargetAtTime(size, now, 0.05);
    out.amp.setTargetAtTime(0, now + PATIENCE, fall);
    out.pan.setTargetAtTime(0.5 * pan, now, 0.05);
    one.until = now + PATIENCE + GONE * fall;
    out.stop(one.until);
  }

  function rest({ string }, fall) {
    const one = held.get(string.id);
    if (!one) return;
    const now = clock(), time = fall ?? MIX[one.instrument].fall;
    held.delete(string.id);
    one.out.amp.cancelScheduledValues(now);
    one.out.amp.setTargetAtTime(0, now, time);
    one.out.stop(now + GONE * time);
  }

  function bend({ string, midi }) {
    for (const note of roster.notes) if (note.string === string.id && !note.gone) note.bend?.(midi, clock());
  }

  function end({ string, kept, removed }) {
    if (kept) return;
    rest({ string }, removed ? DAMP : undefined);
    for (const note of roster.notes) {
      if (note.string === string.id && (removed || !MIX[note.instrument].rings)) letGo(note, removed ? DAMP : FADE);
    }
  }

  const HEAR = { pluck, hold, rest, bend, end };

  // ---- staying awake ----

  /** Asks for the sound (back). Browsers refuse until there has been a click, and phones while there is a call. */
  async function wake() {
    if (ctx.state !== 'running') await ctx.resume().catch(() => {});
  }

  /** Whether there is any point in playing. What is played while the context sleeps would all sound at once when it wakes up. */
  function isAwake() {
    if (!ctx) return false;
    if (context || ctx.state === 'running') return true;
    wake();
    return performance.now() - opened < 300; // just switched on: the first note can wait for the speakers
  }

  async function unlock() {
    if (context) return;
    if (!ctx) {
      if (navigator.audioSession) navigator.audioSession.type = 'playback'; // or an iPhone's mute switch silences the page
      open(new AudioContext({ latencyHint: 'interactive' }));
      ctx.addEventListener('statechange', wake); // a call has ended, the headphones are back
      document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
    }
    await wake();
  }

  // ---- for the picture ----
  const scope = new Float32Array(2048); // the last 43 ms

  function look() {
    if (ctx) desk.analyser.getFloatTimeDomainData(scope);
    return scope;
  }

  if (context) open(context);

  return {
    unlock,
    load,
    loaded,
    play(event) { if (isAwake()) HEAR[event.type]?.(event); },
    setVolume(volume) {
      loudness = clamp(volume);
      if (ctx) desk.volume.setTargetAtTime(loudness ** 2, ctx.currentTime, 0.02);
    },
    /** Lets go of everything, quickly. */
    silence() {
      if (!ctx) return;
      for (const id of [...held.keys()]) rest({ string: { id } }, DAMP);
      for (const note of roster.notes) letGo(note, DAMP);
    },
    /** How loud it is now, 0..1, whatever the volume. */
    level: () => Math.min(1, 4 * Math.sqrt(look().reduce((sum, x) => sum + x * x, 0) / scope.length)),
    /** Fills an array with the latest stretch of the wave, whatever the volume. */
    wave(out) { out.set(look().subarray(Math.max(0, scope.length - out.length))); },
    /** How many samples of it make a second: whatever the speakers run at. */
    rate: () => ctx?.sampleRate ?? RATE,
  };
}
