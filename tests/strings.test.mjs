import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ladder, rung } from '../js/music.js';
import { createStrings } from '../js/strings.js';

const STAGE = { w: 1440, h: 900 };
const PALM = 100;
const SLIP = 0.014 * STAGE.h;

const INSTRUMENTS = {
  guitar: { id: 'guitar', kind: 'plucked', low: 40, shape: 'strum', ring: 3 },
  bass: { id: 'bass', kind: 'plucked', low: 28, shape: 'power', ring: 2 },
  harp: { id: 'harp', kind: 'plucked', low: 48, shape: 'roll', ring: 4 },
  violin: { id: 'violin', kind: 'held', low: 55, shape: 'pad', ring: 0.4 },
  choir: { id: 'choir', kind: 'held', low: 48, shape: 'pad', ring: 0.8 },
};

function choose({ instrument = 'guitar', key = 9, scale = 'minorPent', chords = false, keep = false, resting = false } = {}) {
  const chosen = INSTRUMENTS[instrument];
  return { key, scale, chords, keep, resting, instrument: chosen, ladder: ladder({ key, scale, chords, low: chosen.low }) };
}

/** Repeatable random numbers, 0..1. */
function dice(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Everything that must hold after every single frame, whatever the hands did. */
function watchdog(strings) {
  const books = new Map(); // string id -> what became of it
  let now = 0;

  const finite = (value, path) => {
    if (typeof value === 'number') assert.ok(Number.isFinite(value), `${path} is ${value}`);
    else if (Array.isArray(value)) value.forEach((item, i) => finite(item, `${path}[${i}]`));
    else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) if (key !== 'own') finite(item, `${path}.${key}`);
  };
  const share = (value, what) => assert.ok(value >= 0 && value <= 1, `${what} is ${value}`);

  function hear(events, time = now) {
    now = time;
    for (const event of events) {
      const { type, string } = event;
      finite(event, type);
      if (type === 'start') {
        assert.ok(!books.has(string.id), 'a string starts once');
        books.set(string.id, { sounding: false, ended: false, lines: new Map(), step: -1, since: now });
        continue;
      }
      const book = books.get(string.id);
      assert.ok(book, `${type} before start`);
      assert.ok(!book.ended, `${type} after the end`);
      if (type === 'pluck') {
        const { line, midi, velocity, delay, at, pan, width, instrument } = event;
        share(velocity, 'velocity');
        share(at, 'at');
        share(width, 'width');
        assert.ok(velocity > 0.2 && Math.abs(pan) <= 1 && delay >= 0 && delay <= 0.3, `delay ${delay}`);
        assert.ok(Number.isInteger(line) && line >= 0 && line < string.lines.length);
        assert.equal(instrument, string.instrument);
        const before = book.lines.get(line);
        if (!before || before.time <= now + delay * 1000) book.lines.set(line, { time: now + delay * 1000, midi });
      } else if (type === 'hold') {
        book.sounding = true;
        share(event.level, 'level');
        assert.equal(event.notes.length, string.lines.length);
      } else if (type === 'rest') {
        assert.ok(book.sounding, 'only what sounds can rest');
        book.sounding = false;
      } else if (type === 'end') {
        book.sounding = false;
        if (!event.kept) book.ended = true;
      } else assert.equal(type, 'bend');
    }
  }

  function look(hands, stage, opts, events) {
    const { live, kept, fading } = strings, holders = [];
    assert.ok(kept.length <= 16);
    assert.ok(fading.length <= 80);
    if (live) assert.ok(live.heldA !== null || live.heldB !== null, 'a live string is in somebody’s hand');
    for (const str of live ? [live, ...kept] : kept) {
      finite(str, `string ${str.id}`);
      assert.equal(str.kept, str !== live);
      assert.equal(str.endedAt, null);
      assert.ok(str.label && str.lines.length && str.count > 0);
      assert.ok(str.step >= 0 && str.step < str.count);
      assert.ok(str.range.min > 0 && str.range.max > str.range.min);
      share(str.width, 'width');
      assert.ok(Math.abs(str.lines.reduce((sum, line) => sum + line.offset, 0)) < 1e-6, 'lines are centred');
      for (const line of str.lines) {
        share(line.amp, 'amp');
        if (line.dent) assert.ok(line.dent.s > 0 && line.dent.s < 1 && Math.abs(line.dent.d) <= 0.014 * stage.h, 'a dent is small');
      }
      for (const id of [str.heldA, str.heldB]) {
        if (id === null) continue;
        holders.push(id);
        const hand = hands.find((other) => other.id === id);
        assert.ok(hand?.pinching && !hand.busy, `${id} holds an end`);
      }
      const holds = events.filter((event) => event.type === 'hold' && event.string === str).length;
      const sings = INSTRUMENTS[str.instrument].kind === 'held' && str.heldA !== null && str.heldB !== null && !opts.resting;
      assert.equal(holds, sings ? 1 : 0, 'a held instrument sounds exactly while both ends are held');

      // What was plucked last is what the string shows, once a strum has had the time to run through.
      const book = books.get(str.id);
      if (book.step !== str.step || book.label !== str.label) Object.assign(book, { step: str.step, label: str.label, since: now });
      const settled = now - book.since > 200 && opts.scale !== 'slide' && INSTRUMENTS[str.instrument].kind === 'plucked';
      if (str === live && settled) str.lines.forEach((line, i) => assert.equal(book.lines.get(i)?.midi, line.midi, `${str.label}, line ${i}`));
    }
    assert.equal(new Set(holders).size, holders.length, 'one hand holds one end');
  }

  return { hear, look, books };
}

/**
 * Somebody with two hands in front of a camera: thirty shaky frames a second, fingers that take a moment to open.
 * Every step returns the events it caused. A hand is placed by its pinch point, poke() places its index fingertip.
 */
function player({ noise = 1.2, seed = 1, stage = STAGE, ...settings } = {}) {
  const random = dice(seed), strings = createStrings(), dog = watchdog(strings), hands = new Map();
  const shake = () => noise * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  let now = 5000, opts = choose(settings);

  const reach = (hand) => 0.45 * hand.size * hand.open; // how far the index fingertip is above the pinch point
  function see([id, hand]) {
    if (hand.lost > 0) return { ...hand.seen, coasting: true };
    const x = hand.x + shake(), y = hand.y + shake(), tip = { x, y: y - reach(hand) + (hand.tipOff ?? 0) };
    // Once a hand has let go, the point between its fingers wanders off, for they do not part evenly.
    const off = hand.pinching ? 0 : 0.2 * hand.size * hand.open, pinch = { x: x + off, y: y - off };
    return (hand.seen = { id, pinch, tip, thumb: { x, y }, pinching: hand.pinching, gap: hand.open, size: hand.noSize ? undefined : hand.size, points: [], coasting: false, busy: !!hand.busy });
  }

  function frame(ms = 1000 / 30) {
    now += ms;
    for (const hand of hands.values()) {
      hand.open = hand.pinching && !hand.parting ? 0 : Math.min(1, hand.open + 0.4);
      if (hand.lost !== undefined) hand.lost--;
    }
    const seen = [...hands].filter(([, hand]) => !hand.gone).map(see);
    const events = strings.update({ hands: seen, now, stage, opts });
    dog.hear(events, now);
    dog.look(seen, stage, opts, events);
    for (let i = 0; i < 2; i++) strings.animate(ms / 2000);
    return events;
  }

  const self = {
    strings, dog, frame,
    get now() { return now; },
    get live() { return strings.live; },
    hand: (id) => hands.get(id),
    change(next) { Object.assign(settings, next); opts = choose(settings); },
    resize(w, h) { strings.rescale(w / stage.w, h / stage.h); stage = { w, h }; },
    show(id, x, y, more = {}) { hands.set(id, { x, y, size: PALM, pinching: false, open: 1, ...more }); return self; },
    wait(ms) { const events = []; for (let t = 0; t < ms - 1; t += 1000 / 30) events.push(...frame()); return events; },
    /** Moves hands to where they are asked to be, the way arms do: gently away, fast in the middle, gently there. */
    move(goals, ms) {
      const count = Math.max(1, Math.round(ms * 30 / 1000)), events = [];
      const moves = Object.entries(goals).map(([id, [x, y]]) => ({ hand: hands.get(id), x, y })).map((m) => ({ ...m, x0: m.hand.x, y0: m.hand.y }));
      for (let i = 1; i <= count; i++) {
        const t = i / count, s = t * t * t * (10 - 15 * t + 6 * t * t);
        for (const { hand, x0, y0, x, y } of moves) Object.assign(hand, { x: x0 + (x - x0) * s, y: y0 + (y - y0) * s });
        events.push(...frame());
      }
      return events;
    },
    poke(id, [x, y], ms) { return self.move({ [id]: [x, y + reach(hands.get(id))] }, ms); },
    pinch(...ids) { for (const id of ids) hands.get(id).pinching = true; return frame(); },
    open(...ids) { for (const id of ids) hands.get(id).pinching = false; return frame(); },
    /** Pinches both hands around the middle and pulls them until the string is `length` long. */
    pull(length, { x = 700, y = 450, ms = 700 } = {}) {
      self.show('a', x - 40, y).show('b', x + 40, y);
      return [...self.pinch('a', 'b'), ...self.move({ a: [x - length / 2, y], b: [x + length / 2, y] }, ms), ...self.wait(200)];
    },
    /** One stroke of a fingertip through the string, from above or from below. */
    stroke(id, { x = 700, y = 450, from = -90, to = 90, ms = 100 } = {}) {
      const hand = hands.get(id);
      Object.assign(hand, { x, y: y + from + reach(hand) });
      hands.get(id).gone = true; // it gets there without crossing anything
      frame();
      hand.gone = false;
      frame();
      return self.poke(id, [x, y + to], ms);
    },
  };
  return self;
}

const of = (events, type) => events.filter((event) => event.type === type);
const midis = (events) => of(events, 'pluck').map((event) => event.midi);
const near = (actual, expected, tolerance, what = '') => assert.ok(Math.abs(actual - expected) <= tolerance, `${what} ${actual} is not within ${tolerance} of ${expected}`);
/** Where a string of this length is on its ladder. */
const rungAt = (str, length) => Math.min(str.count - 1, Math.max(0, Math.floor((length - str.range.min) / (str.range.max - str.range.min) * str.count)));
/** The length at the middle of a rung. */
const lengthOf = (str, step) => str.range.min + (step + 0.5) / str.count * (str.range.max - str.range.min);

// ---- a string is made ----

test('pinching with both hands makes a string, wherever they are', () => {
  const p = player();
  p.show('right', 900, 300).show('left', 420, 500);
  assert.deepEqual(p.wait(300), []);
  assert.deepEqual(p.pinch('right'), [], 'one pinch is not enough');
  assert.equal(p.live, null);
  const events = p.pinch('left');
  assert.deepEqual(events.map((event) => event.type), ['start', 'pluck']);
  assert.equal(p.live.heldA, 'left', 'a is the end on the left');
  assert.equal(p.live.heldB, 'right');
  near(p.live.a.x, 420, 5);
  near(p.live.b.y, 300, 5);
  assert.equal(p.live.kept, false);
  assert.equal(p.live.endedAt, null);
  assert.equal(p.live.born, p.now);
  assert.equal(p.live.step, rungAt(p.live, Math.hypot(480, 200)));
});

test('the range is frozen when the string is made', () => {
  const range = (size, stage) => {
    const p = player({ stage });
    p.show('a', 0.4 * stage.w, 300, { size }).show('b', 0.6 * stage.w, 300, { size });
    p.pinch('a', 'b');
    const made = { ...p.live.range };
    p.hand('a').size *= 1.5;
    p.wait(300);
    assert.deepEqual(p.live.range, made, 'and does not follow the hand size');
    return made;
  };
  const is = (made, min, max) => { near(made.min, min, 1e-9, 'min'); near(made.max, max, 1e-9, 'max'); };
  is(range(100, STAGE), 55, 0.84 * 1440);
  is(range(60, STAGE), 33, 810); // across the room: 13.5 palms
  is(range(250, STAGE), 0.07 * 1440, 0.84 * 1440); // close up: a string that starts short
  assert.equal(range(60, { w: 280, h: 600 }).min, 20);
  const none = player();
  none.show('a', 500, 300, { noSize: true }).show('b', 900, 300, { noSize: true });
  none.pinch('a', 'b');
  is(none.live.range, 0.07 * 1440, 0.84 * 1440); // without hand sizes it goes by the stage
});

// ---- pulling ----

test('pulling plays every note of the ladder in order, pushing plays them back down', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const p = player({ seed }), notes = choose().ladder;
    assert.deepEqual(midis(p.pull(1250, { ms: 2000 })), notes);
    assert.equal(p.live.step, notes.length - 1);
    assert.equal(p.live.width, 1);
    assert.equal(p.live.label, 'D');
    assert.deepEqual(p.live.tonic, [0, 5, 10]);
    assert.deepEqual(midis(p.move({ a: [680, 450], b: [720, 450] }, 2000)), notes.slice(0, -1).reverse());
    assert.equal(p.live.label, 'A');
  }
});

test('a hand that only shakes plays nothing', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const p = player({ seed, noise: 2.5 });
    p.pull(300 + seed * 60);
    assert.ok(midis(p.wait(3000)).length <= 1, `seed ${seed}`);
  }
});

test('arms that float do not change the note of a string at rest, a small pull does', () => {
  for (const ms of [100, 200, 300, 400, 600, 900, 1300]) {
    const p = player({ noise: 0 });
    p.pull(250);
    const { range, count } = p.live, rungs = (n) => range.min + n / count * (range.max - range.min);
    const pullTo = (n, time) => p.move({ b: [p.hand('a').x + rungs(n), 450] }, time);
    pullTo(5.1, ms); // just past the boundary, where the old note still holds
    p.wait(300);
    assert.equal(p.live.step, 4);
    assert.deepEqual([...pullTo(5.2, 1500), ...pullTo(5.1, 1500), ...pullTo(5.2, 300)], [], `pulled there in ${ms} ms`);
    assert.deepEqual(midis(pullTo(5.35, 200)), [choose().ladder[5]]);
  }
});

test('while a string is pulled its note follows at once, in the very frame that crosses a boundary', () => {
  for (const scale of ['minorPent', 'chromatic']) for (const speed of [40, 100, 250, 1000]) { // px per second
    const p = player({ scale, noise: 0 });
    p.pull(300);
    p.hand('b').x += 40; // awake
    p.frame();
    for (let length = 340, step; length < 700; length += speed / 30) {
      p.hand('b').x = p.hand('a').x + length;
      step = p.live.step;
      p.frame();
      assert.equal(p.live.step, rung(p.live.width, p.live.count, step), `${scale} at ${speed} px/s, ${length}`);
    }
  }
});

test('however slow the pull, each note sounds before the hands reach the middle of its rung', () => {
  for (const scale of ['minorPent', 'chromatic']) for (const speed of [15, 40, 120]) { // px per second
    const p = player({ scale, noise: 0.3 });
    p.pull(300);
    const { step } = p.live;
    for (let length = 300; length < 620; length += speed / 30) {
      p.hand('b').x = p.hand('a').x + length;
      p.frame();
      assert.ok(p.live.width * p.live.count - p.live.step < 1.5, `${scale} at ${speed} px/s, ${length}`);
    }
    assert.ok(p.live.step > step + 2);
  }
});

test('a fast pull is a glissando: every rung passed in a frame, spread over that frame', () => {
  const p = player({ noise: 0 });
  p.pull(200);
  const from = p.live.step;
  Object.assign(p.hand('b'), { x: p.hand('a').x + lengthOf(p.live, from + 4) });
  const events = of(p.frame(40), 'pluck');
  assert.deepEqual(events.map((e) => e.midi), choose().ladder.slice(from + 1, from + 5));
  events.forEach((e, i) => near(e.delay, i * 0.01, 1e-9, 'delay'));
  assert.ok(events.every((e) => e.velocity > 0.9));
});

test('a jump over the whole ladder plays the last six notes only', () => {
  const p = player({ noise: 0 }), notes = choose().ladder;
  p.pull(60);
  Object.assign(p.hand('b'), { x: p.hand('a').x + 1300 });
  assert.deepEqual(midis(p.frame()), notes.slice(-6));
  Object.assign(p.hand('b'), { x: p.hand('a').x + 30 });
  assert.deepEqual(midis(p.frame()), notes.slice(0, 6).reverse());
});

test('a glissando over uneven frames still sounds in order', () => {
  const p = player({ noise: 0 });
  p.pull(60);
  let time = 0;
  for (const [ms, step] of [[90, 4], [16, 7], [16, 9], [33, 12]]) {
    Object.assign(p.hand('b'), { x: p.hand('a').x + lengthOf(p.live, step) });
    for (const event of of(p.frame(ms), 'pluck')) {
      const at = p.now + event.delay * 1000;
      assert.ok(at > time, `${at} after ${time}`);
      time = at;
    }
  }
});

test('the faster the pull, the harder the plucks', () => {
  const loudest = (ms) => { const p = player(); const events = of(p.pull(1000, { ms }), 'pluck').slice(1); return Math.max(...events.map((e) => e.velocity)); };
  const slow = loudest(6000), medium = loudest(1500), fast = loudest(350);
  assert.ok(slow >= 0.45 && slow < 0.65, `slow ${slow}`);
  assert.ok(medium > slow + 0.05 && medium < fast, `medium ${medium}`);
  assert.ok(fast > 0.95 && fast <= 1, `fast ${fast}`);
});

// ---- chords ----

test('chords: a neck of six lines, low notes on the upper side, evenly spaced around the middle', () => {
  const gapOf = (size) => {
    const p = player({ chords: true });
    p.show('a', 500, 400, { size }).show('b', 800, 400, { size });
    p.pinch('a', 'b');
    const { lines } = p.live;
    assert.equal(lines.length, 6);
    lines.forEach((line, i) => { if (i) assert.ok(line.midi > lines[i - 1].midi && line.offset > lines[i - 1].offset); });
    assert.ok(lines[0].offset < 0);
    near(lines[0].offset + lines[5].offset, 0, 1e-9);
    return lines[1].offset - lines[0].offset;
  };
  near(gapOf(100), 13, 1e-9);
  near(gapOf(40), 8, 1e-9);
  near(gapOf(200), 16, 1e-9);
  const single = player();
  single.pull(300);
  assert.deepEqual(single.live.lines.map((line) => line.offset), [0]);
});

test('chords strum: down and up in turn, 16 ms from line to line', () => {
  const p = player({ chords: true, noise: 0 });
  const strums = [p.pull(100)];
  for (const step of [1, 2, 3]) strums.push([...p.move({ b: [p.hand('a').x + lengthOf(p.live, step), 450] }, 300), ...p.wait(200)]);
  assert.deepEqual(strums.map((events) => of(events, 'pluck').map((e) => e.line).join('')), ['012345', '543210', '012345', '543210']);
  for (const events of strums) of(events, 'pluck').forEach((e, i) => near(e.delay, i * 0.016, 1e-9));
  assert.equal(p.live.label, 'Em');
  assert.deepEqual(midis(strums[3]).reverse(), p.live.lines.map((line) => line.midi));
});

test('a sweep over many chords does not pile them up, and always strums the one it lands on', () => {
  for (const ms of [80, 150, 300, 700]) {
    const p = player({ chords: true });
    p.pull(60);
    const events = of([...p.move({ a: [100, 450], b: [1330, 450] }, ms), ...p.wait(200)], 'pluck');
    assert.ok(events.length <= 6 * (ms / 80 + 2), `${events.length} plucks in ${ms} ms`);
    assert.deepEqual(events.slice(-6).map((e) => e.midi).sort((x, y) => x - y), p.live.lines.map((line) => line.midi));
  }
});

test('a finger that plucks a chord in passing does not hide the one the string lands on', () => {
  const p = player({ chords: true, noise: 0 });
  p.pull(300);
  const { step } = p.live, x = (n) => p.hand('a').x + lengthOf(p.live, n);
  p.show('c', 700, 250);
  p.move({ b: [x(step + 1), 450] }, 200);
  p.wait(200);
  p.poke('c', [600, 380], 33);
  p.hand('b').x = x(step + 2); // strums
  p.frame();
  p.hand('b').x = x(step + 3); // too soon for a strum of its own, but the finger plucks this chord
  const passing = p.poke('c', [600, 520], 33);
  assert.equal(p.live.step, step + 3);
  assert.equal(passing.length, 6);
  p.hand('b').x = x(step + 2);
  assert.deepEqual(midis(p.wait(300)).sort((q, r) => q - r), p.live.lines.map((line) => line.midi));
});

// ---- held instruments ----

test('a held instrument sounds while both ends are held, a little louder when they move', () => {
  const p = player({ instrument: 'violin', noise: 0.5 });
  const start = p.pull(400, { ms: 500 });
  assert.equal(start[0].type, 'start');
  assert.equal(of(start, 'pluck').length, 0);
  assert.equal(of(start, 'hold').length, start.length - 1);
  assert.deepEqual([...new Set(of(start, 'hold').map((e) => e.notes[0]))], choose({ instrument: 'violin' }).ladder.slice(0, p.live.step + 1));
  assert.ok(Math.max(...of(start, 'hold').map((e) => e.level)) > 0.85);
  const still = of(p.wait(1500), 'hold');
  assert.equal(still.length, 45);
  near(still.at(-1).level, 0.75, 0.04, 'level at rest');
  const levels = of(p.move({ a: [300, 450], b: [1100, 450] }, 600), 'hold').map((e) => e.level);
  levels.forEach((level, i) => { if (i) near(level, levels[i - 1], 0.1, 'it swells, it does not jump'); });
  p.wait(1500);
  p.hand('b').x -= 100;
  near(p.frame()[0].level, 0.75, 0.1, 'not even when a hand does');
});

test('a held instrument rests when one hand opens, and sings again when it is taken back', () => {
  const p = player({ instrument: 'violin' });
  p.pull(500);
  assert.deepEqual(p.open('a').map((e) => e.type), ['rest']);
  assert.deepEqual(p.wait(600), []);
  assert.deepEqual(p.move({ b: [1100, 450] }, 400), [], 'moving the other hand is silent');
  const [again] = p.pinch('a');
  assert.equal(again.type, 'hold');
  assert.equal(again.notes[0], p.live.lines[0].midi);
  assert.deepEqual(p.open('a', 'b').map((e) => e.type), ['rest', 'end'], 'no pluck when it ends');
});

test('while resting, a held instrument is silent', () => {
  const p = player({ instrument: 'choir', resting: true });
  assert.deepEqual(p.pull(500).map((e) => e.type), ['start']);
  p.change({ resting: false });
  assert.equal(p.frame()[0].type, 'hold');
  p.change({ resting: true });
  assert.deepEqual(p.frame().map((e) => e.type), ['rest']);
  assert.deepEqual(p.wait(300), []);
});

// ---- one hand opens ----

test('the end of the hand that opens stays where the pinch was, and so does the note', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const p = player({ seed });
    p.pull(300 + 67 * seed);
    const { step } = p.live, at = p.hand('a').x;
    p.open('a');
    assert.equal(p.live.heldA, null);
    assert.equal(p.live.heldB, 'b');
    // The other hand never keeps quite still while this one opens.
    const events = p.move({ a: [at - 20, 380], b: [p.hand('b').x + 18, 460] }, 300);
    near(p.live.a.x, at, 4);
    near(p.live.a.y, 450, 4);
    assert.deepEqual(events, [], `seed ${seed}`);
    assert.equal(p.live.step, step);
  }
});

test('an end stays where the fingers parted, even if it takes a while until that counts as letting go', () => {
  for (let seed = 1; seed <= 5; seed++) {
    const p = player({ seed });
    p.pull(400 + 50 * seed);
    const { step } = p.live, { x } = p.live.a;
    p.hand('a').parting = true;
    assert.deepEqual([...p.wait(66), ...p.move({ a: [x + 110, 380] }, 200)], [], `seed ${seed}`);
    assert.deepEqual(p.open('a'), []);
    near(p.live.a.x, x, 4);
    near(p.live.a.y, 450, 4);
    assert.equal(p.live.step, step);
  }
});

test('an end only waits for a moment, and is there again when the fingers meet', () => {
  const p = player({ noise: 0 });
  p.pull(400);
  const a = p.hand('a');
  a.parting = true;
  p.wait(66);
  p.move({ a: [470, 450] }, 200);
  near(p.live.a.x, 500, 1, 'it waits');
  a.parting = false;
  p.frame();
  near(p.live.a.x, 470, 1, 'and is there again');
  p.wait(300);
  a.parting = true; // somebody who pinches loosely
  p.wait(66);
  p.move({ a: [440, 450] }, 200);
  near(p.live.a.x, 470, 1);
  p.wait(200);
  near(p.live.a.x, 440, 1, 'it does not wait for ever');
});

test('fingers that look open do not hold up a pull, whether it is fast or slow', () => {
  const follows = (p, px) => { for (let i = 0; i < 8; i++) { p.hand('a').x -= px; p.frame(); near(p.live.a.x, p.hand('a').x, 0.01, `${px} px a frame`); } };
  const fast = player({ noise: 0 });
  fast.pull(400);
  Object.assign(fast.hand('a'), { parting: true, open: 0.6 }); // blurred in the very first frame of a quick pull
  follows(fast, 40);
  const slow = player({ noise: 0 });
  slow.pull(400);
  follows(slow, 5);
  Object.assign(slow.hand('a'), { parting: true, open: 0.6 });
  follows(slow, 5);
});

test('a new string follows at once, though the smoothed fingers have yet to meet', () => {
  const strings = createStrings(), opts = choose();
  const hand = (id, x, pinching, gap) => ({ id, pinch: { x, y: 450 }, tip: { x, y: 420 }, thumb: { x, y: 450 }, pinching, gap, size: 100, points: [], coasting: false, busy: false });
  let now = 1000;
  for (const [x, pinching, gap] of [[640, false, 1], [640, false, 1], [640, true, 0.9], [636, true, 0.8], [632, true, 0.7], [628, true, 0.3]]) {
    strings.update({ hands: [hand('a', x, pinching, gap), hand('b', 760, pinching, gap)], now: now += 33, stage: STAGE, opts });
    if (pinching) assert.equal(strings.live.a.x, x);
  }
});

test('the hand that still pinches frets: moving it changes the note', () => {
  const p = player();
  p.pull(400);
  p.open('a');
  const before = p.live.step, events = p.move({ b: [p.hand('b').x + 300, 450] }, 500);
  assert.equal(p.live.step, rungAt(p.live, 700));
  assert.deepEqual(midis(events), choose().ladder.slice(before + 1, p.live.step + 1));
});

test('a pinned end is taken back by a pinch within 0.9 palms of it, and by nothing else', () => {
  const tries = (dx, dy) => {
    const p = player({ noise: 0 });
    p.pull(600);
    p.open('a');
    p.wait(300);
    p.move({ a: [400 + dx, 450 + dy] }, 200);
    const { step } = p.live, events = p.pinch('a');
    if (p.live.heldA !== 'a') {
      near(p.live.a.x, 400, 1);
      p.move({ a: [400, 450] }, 300);
      assert.equal(p.live.heldA, null, 'a pick that comes by later does not take it either');
      return false;
    }
    near(p.live.a.x, 400 + dx, 1, 'the end comes to the fingers');
    assert.deepEqual(events, [], 'taking it is silent');
    assert.equal(p.live.step, step);
    return true;
  };
  assert.equal(tries(0, 0), true);
  assert.equal(tries(-85, 0), true);
  assert.equal(tries(50, 70), true);
  assert.equal(tries(-95, 0), false);
  assert.equal(tries(70, 70), false);
});

test('while one hand holds a pinned string, no other string is made', () => {
  const p = player();
  p.pull(600);
  const { id } = p.live;
  p.open('a');
  p.wait(200);
  p.move({ a: [700, 700] }, 300);
  p.pinch('a');
  p.wait(500);
  assert.equal(p.live.id, id);
  assert.equal(p.live.heldA, null);
});

// ---- plucking ----

/** A string with its left end pinned and a free hand 'a', parked away from it. */
function pinned(settings) {
  const p = player(settings);
  p.pull(600);
  p.open('a');
  p.wait(300);
  p.move({ a: [420, 700] }, 200);
  return p;
}

test('a finger pushes the line, and it sounds once it slips off', () => {
  const p = pinned({ noise: 0 });
  p.stroke('a', { from: -60, to: -2, ms: 200 });
  assert.equal(p.live.lines[0].dent, null);
  let pushed = 0;
  for (let y = -1; y < SLIP; y += 2) {
    assert.deepEqual(p.poke('a', [700, 450 + y], 33), [], `${y} px`);
    const { dent } = p.live.lines[0];
    if (y <= 0) { assert.equal(dent, null); continue; }
    near(dent.d, y, 0.01);
    near(dent.s, 0.5, 0.01);
    pushed = dent.d;
  }
  assert.ok(pushed > 10);
  const events = p.poke('a', [700, 450 + SLIP + 1], 33);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'pluck');
  assert.equal(events[0].midi, p.live.lines[0].midi);
  near(events[0].at, 0.5, 0.01);
  assert.ok(events[0].velocity >= 0.35 && events[0].velocity < 0.5, `a soft push: ${events[0].velocity}`);
  assert.equal(p.live.lines[0].dent, null);
  assert.deepEqual(p.poke('a', [700, 520], 200), [], 'and only once');
});

test('a finger that touches the line and goes back leaves it silent', () => {
  const p = pinned({ noise: 0 });
  p.stroke('a', { to: 8 });
  assert.ok(p.live.lines[0].dent);
  assert.deepEqual(p.poke('a', [700, 380], 200), []);
  assert.equal(p.live.lines[0].dent, null);
});

test('every stroke sounds once, down and up, slow and fast, with a shaking hand', () => {
  for (const ms of [33, 66, 100, 200, 500]) for (const seed of [1, 2, 3]) {
    const p = pinned({ seed, noise: 2.5 });
    assert.equal(p.stroke('a', { ms }).length, 1, `down in ${ms} ms`);
    for (let i = 0; ms > 33 && i < 6; i++) assert.equal(p.poke('a', [700, i % 2 ? 540 : 360], ms).length, 1, `there and back in ${ms} ms`);
  }
});

test('a finger trembling on the string does not rattle', () => {
  let plucks = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const p = pinned({ seed, noise: 3 });
    plucks += p.stroke('a', { to: 0 }).length + p.wait(3000).length;
  }
  assert.ok(plucks <= 3, `${plucks} in 30 s`);
});

test('a glitch that throws the fingertip across and back sounds at most once', () => {
  const p = pinned({ noise: 0 });
  p.stroke('a', { from: -80, to: -60 });
  p.hand('a').y += 200;
  const there = p.frame();
  p.hand('a').y -= 200;
  assert.equal([...there, ...p.frame(), ...p.wait(200)].length, 1);
});

test('the harder the stroke, the louder the pluck', () => {
  const velocity = (ms) => pinned({ noise: 0 }).stroke('a', { from: -150, to: 150, ms })[0].velocity;
  const levels = [3000, 1000, 500, 330, 200].map(velocity);
  levels.forEach((level, i) => { if (i) assert.ok(level > levels[i - 1] + 0.04, levels.join()); });
  assert.ok(levels[0] >= 0.35 && levels[0] < 0.46, `soft: ${levels[0]}`);
  assert.equal(levels[4], 1, 'hard');
});

test('six lines crossed in one frame strum in order, inside that frame', () => {
  for (const down of [true, false]) {
    const p = pinned({ chords: true, noise: 0 });
    const events = p.stroke('a', down ? { from: -120, to: 120, ms: 33 } : { from: 120, to: -120, ms: 33 });
    assert.equal(events.map((e) => e.line).join(''), down ? '012345' : '543210');
    assert.equal(events[0].delay, 0, 'the first at once');
    events.forEach((e, i) => { if (i) assert.ok(e.delay - events[i - 1].delay >= 0.0069, 'far enough apart to hear the order'); });
    assert.ok(events[5].delay < 0.04);
    assert.deepEqual(events.map((e) => e.midi), events.map((e) => p.live.lines[e.line].midi));
  }
});

test('with a slow camera a strum keeps its real speed', () => {
  const p = pinned({ chords: true, noise: 0 });
  p.stroke('a', { from: -61, to: -60 });
  p.hand('a').y += 120;
  const events = p.frame(100); // 120 px in 100 ms, over lines that are 13 px apart
  assert.equal(events.map((e) => e.line).join(''), '012345');
  events.forEach((e, i) => near(e.delay * 1000, i * 13 / 1.2, 0.5, 'delay'));
});

test('a slow strum takes its own time, and its lines keep their order from frame to frame', () => {
  for (const ms of [100, 200, 400]) {
    const p = pinned({ chords: true });
    const sounded = [];
    p.stroke('a', { from: -100, to: -80 });
    for (let i = 1, count = Math.round(ms / 33); i <= count; i++) {
      for (const e of p.poke('a', [700, 370 + 160 * i / count], 33)) sounded.push({ line: e.line, time: p.now + e.delay * 1000 });
    }
    assert.equal(sounded.map((s) => s.line).join(''), '012345', `${ms} ms`);
    sounded.forEach((s, i) => { if (i) assert.ok(s.time > sounded[i - 1].time); });
    near(sounded[5].time - sounded[0].time, ms * 65 / 160, 45, 'how long it takes');
  }
});

test('beyond its ends there is no string to pluck', () => {
  const p = pinned({ noise: 0 }); // from 400 to 1000
  for (const x of [330, 390, 405, 995, 1010, 1100]) assert.deepEqual(p.stroke('a', { x }), [], `at ${x}`);
  for (const x of [440, 700, 960]) assert.equal(p.stroke('a', { x }).length, 1, `at ${x}`);
  // Round the end and back: it is on the other side now, and nothing sounded.
  p.stroke('a', { x: 300 });
  assert.deepEqual(p.poke('a', [700, 540], 200), []);
  assert.equal(p.poke('a', [700, 360], 100).length, 1);
  // The same close by: a finger that comes in along the string, just below it, has not pushed it down.
  p.stroke('a', { x: 300, to: 6 });
  p.poke('a', [700, 456], 300);
  assert.equal(p.live.lines[0].dent, null);
  assert.deepEqual(p.poke('a', [700, 540], 200), []);
});

test('a string shorter than a finger is wide spins around, and plucks nobody far away', () => {
  const p = pinned(), random = dice(7);
  for (let turn = 0; turn < 40; turn++) {
    p.move({ a: [400 + 150 * Math.cos(turn), 480 + 150 * Math.sin(turn)] }, 100);
    for (let i = 0; i < 10; i++) {
      Object.assign(p.hand('b'), { x: 400 + 20 * (random() - 0.5), y: 450 + 20 * (random() - 0.5) });
      assert.ok(of(p.frame(), 'pluck').every((e) => e.at === 0.5));
    }
  }
});

test('a string that is swept across a still finger is plucked, too', () => {
  const p = pinned({ noise: 0 });
  p.stroke('a', { from: 60, to: 58 });
  const byFinger = of(p.move({ b: [1000, 750] }, 200), 'pluck').filter((e) => e.at !== 0.5);
  assert.equal(byFinger.length, 1);
  near(byFinger[0].at, 0.45, 0.1, 'where');
  assert.ok(byFinger[0].velocity > 0.55, `as hard as the string came: ${byFinger[0].velocity}`);
});

test('a hand that pinches elsewhere plucks with its pinch, like a pick', () => {
  const p = pinned({ noise: 0 });
  p.move({ a: [700, 600] }, 200);
  assert.deepEqual(p.pinch('a'), []);
  p.wait(200);
  const [event, ...more] = p.move({ a: [700, 330] }, 150);
  assert.equal(event.type, 'pluck');
  assert.deepEqual(more, []);
  assert.equal(p.live.heldA, null);
  p.hand('a').tipOff = -80; // the pinch goes back down to the string, but only the tip gets to the other side
  p.move({ a: [700, 430] }, 100);
  p.hand('a').tipOff = 80;
  assert.deepEqual(p.wait(200), []);
});

test('opening fingers do not pluck the string they let go of', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const p = player({ seed });
    p.pull(700);
    p.open('a');
    // The fingertip springs up from the end, falls right across the string and comes to rest below it.
    const events = [...p.move({ a: [420, 560] }, 100), ...p.wait(400)];
    assert.deepEqual(events, [], `seed ${seed}`);
    assert.equal(p.stroke('a').length, 1, 'later it does');
  }
});

test('a hand that lets go and strikes at once is not held back', () => {
  const p = player({ noise: 0 });
  p.pull(700);
  p.move({ a: [350, 450] }, 33);
  p.open('a');
  const events = [...p.move({ a: [470, 330] }, 66), ...p.move({ a: [560, 620] }, 66)];
  assert.ok(p.now < 6200 && of(events, 'pluck').length === 1, `${events.length} within 150 ms`);
});

test('a stroke the camera lost sight of halfway still sounds', () => {
  const p = pinned({ noise: 0 });
  p.stroke('a', { from: -100, to: -60, ms: 66 });
  p.hand('a').lost = 4;
  const lost = p.wait(100);
  Object.assign(p.hand('a'), { y: p.hand('a').y + 200, lost: 0 });
  const back = p.wait(33);
  assert.deepEqual(lost, []);
  assert.equal(back.length, 1);
  assert.ok(back[0].velocity < 1, 'as fast as it really was');
});

// ---- the end ----

test('letting go snaps the string with a last soft pluck, and it fades', () => {
  const p = player();
  p.pull(500);
  const str = p.live, events = p.open('a', 'b');
  assert.deepEqual(events.map((e) => e.type), ['pluck', 'end']);
  assert.ok(events[0].velocity <= 0.35);
  assert.equal(events[0].midi, str.lines[0].midi);
  assert.deepEqual([events[1].kept, events[1].removed], [false, false]);
  assert.equal(p.live, null);
  assert.deepEqual(p.strings.fading, [str]);
  assert.equal(str.endedAt, p.now);
  p.wait(400);
  assert.deepEqual(p.strings.fading, [str]);
  p.wait(300);
  assert.deepEqual(p.strings.fading, []);
});

test('letting go in the middle of a strum: the last soft one comes after it', () => {
  const p = player({ chords: true, noise: 0 });
  p.pull(300);
  p.hand('b').x = p.hand('a').x + lengthOf(p.live, p.live.step + 1);
  const when = (events) => of(events, 'pluck').map((e) => p.now + e.delay * 1000);
  const strum = when(p.frame()), last = when(p.open('a', 'b'));
  assert.deepEqual([strum.length, last.length], [6, 6]);
  assert.ok(Math.min(...last) > Math.max(...strum), `${last} after ${strum}`);
});

test('it ends when the second hand opens, however long that takes', () => {
  const p = player();
  p.pull(500);
  assert.deepEqual(of(p.open('b'), 'end'), []);
  p.wait(2000);
  assert.ok(p.live);
  assert.equal(of(p.open('a'), 'end').length, 1);
  assert.equal(p.live, null);
});

test('a hand the camera loses for a moment holds on, one that is gone has let go', () => {
  const p = player();
  p.pull(500);
  p.hand('a').lost = 9;
  assert.deepEqual(of(p.wait(260), 'end'), []);
  assert.equal(p.live.heldA, 'a');
  p.wait(300);
  assert.equal(p.live.heldA, 'a');
  p.hand('a').gone = true;
  p.frame();
  assert.equal(p.live.heldA, null);
  near(p.live.a.x, 450, 4);
  p.hand('b').gone = true;
  assert.equal(of(p.frame(), 'end').length, 1);
});

test('a hand that was lost while holding, and comes back still pinching, takes its end again from further away', () => {
  const back = (after, distance) => {
    const p = player({ noise: 0 });
    p.pull(500);
    p.hand('a').gone = true;
    p.wait(after);
    Object.assign(p.hand('a'), { gone: false, x: 450 - distance });
    p.wait(66);
    return p.live.heldA;
  };
  assert.equal(back(700, 180), 'a');
  assert.equal(back(700, 220), null);
  assert.equal(back(4000, 180), null, 'not for ever');
  assert.equal(back(4000, 80), 'a', 'after that it is a pinch like any other');
});

// ---- keeping strings ----

test('keep: a string that is let go of stays in the air and can be plucked', () => {
  const p = player({ keep: true });
  p.pull(500);
  const str = p.live, events = p.open('a', 'b');
  assert.deepEqual(events.map((e) => [e.type, e.kept, e.removed]), [['end', true, false]], 'without a sound');
  assert.equal(p.live, null);
  assert.deepEqual(p.strings.kept, [str]);
  assert.equal(str.kept, true);
  p.wait(3000);
  assert.deepEqual(p.strings.kept, [str]);
  const [pluck] = p.stroke('a');
  assert.equal(pluck.string, str);
  assert.equal(pluck.instrument, 'guitar');
});

test('keep: hands that sink away through the string they put in the air leave it silent', () => {
  const p = player({ keep: true, noise: 0.5 });
  p.pull(600);
  p.open('a', 'b');
  p.move({ a: [420, 480], b: [980, 480] }, 200); // the open fingertips are over the string now
  assert.deepEqual(p.move({ a: [430, 560], b: [970, 560] }, 200), []);
  p.wait(200);
  assert.equal(p.poke('a', [430, 380], 100).length, 1, 'a moment later they can play there');
  // Whoever goes for the middle of the string means it.
  const q = player({ keep: true, noise: 0.5 });
  q.pull(600);
  q.open('a', 'b');
  assert.equal(q.move({ a: [600, 420] }, 200).length + q.move({ a: [620, 600] }, 100).length, 1);
});

test('two hands opening one after the other are one gesture: the string stays as it was when it began', () => {
  for (const [gap, holds] of [[33, true], [200, true], [500, false]]) {
    const p = player({ keep: true, noise: 0 });
    p.pull(500);
    const { step, label } = p.live, str = p.live;
    p.open('a');
    p.move({ b: [p.hand('b').x + 150, 450] }, gap);
    p.open('b');
    near(str.b.x, holds ? 950 : 1100, 1, `after ${gap} ms`);
    assert.equal(str.step === step && str.label === label, holds);
  }
});

test('a string that was put back the way it was stays silent when it is taken again', () => {
  const p = player({ keep: true, noise: 0 });
  p.pull(500);
  const { step } = p.live, str = p.live;
  p.open('a');
  assert.ok(midis(p.move({ b: [p.hand('b').x + 150, 450] }, 100)).length > 0);
  assert.deepEqual(p.open('b').map((e) => e.type), ['end']);
  assert.equal(str.step, step);
  p.wait(300);
  p.move({ a: [450, 450] }, 200);
  assert.deepEqual(p.pinch('a'), []);
  assert.equal(str.heldA, 'a');
});

test('keep: a string shorter than the lowest note is not kept', () => {
  const p = player({ keep: true });
  p.pull(40);
  assert.deepEqual(p.open('a', 'b').map((e) => e.type), ['pluck', 'end']);
  assert.deepEqual(p.strings.kept, []);
});

/** Leaves strings in the air one below the other, each `length` long. */
function harp(p, count, { length = 400, gap = 45, y = 120 } = {}) {
  const ends = [];
  for (let i = 0; i < count; i++) {
    // Close to other ends a pinch would take one of those: start in the clear and carry the string there.
    p.show('a', 690, 850).show('b', 750, 850);
    p.pinch('a', 'b');
    p.move({ a: [700 - length / 2, y + i * gap], b: [700 + length / 2, y + i * gap] }, 300);
    ends.push(...of(p.open('a', 'b'), 'end'));
    p.hand('a').gone = p.hand('b').gone = true;
    p.frame();
    p.hand('a').gone = p.hand('b').gone = false;
  }
  return ends;
}

test('keep: sixteen strings, then the oldest goes', () => {
  const p = player({ keep: true });
  harp(p, 15);
  assert.equal(p.strings.kept.length, 15);
  harp(p, 1, { y: 795 });
  assert.equal(p.strings.kept.length, 16);
  const [first, second] = p.strings.kept;
  const ends = harp(p, 1, { y: 60 });
  assert.deepEqual(ends.map((e) => [e.kept, e.removed]), [[false, true], [true, false]]);
  assert.equal(ends[0].string, first);
  assert.equal(p.strings.kept.length, 16);
  assert.equal(p.strings.kept[0], second);
});

test('one swipe across a harp plays every string in order', () => {
  const p = player({ keep: true, noise: 0 });
  harp(p, 6, { y: 300 });
  p.show('a', 420, 850);
  p.wait(100);
  for (const ms of [33, 100, 300]) {
    const sounded = [];
    p.stroke('a', { y: 410, from: -160, to: -150 });
    const count = Math.round(ms / 33);
    for (let i = 1; i <= count; i++) for (const e of p.poke('a', [700, 260 + 320 * i / count], 33)) sounded.push([e.string.id, p.now + e.delay * 1000]);
    assert.deepEqual(sounded.map(([id]) => id), p.strings.kept.map((str) => str.id), `${ms} ms`);
    sounded.forEach(([, time], i) => { if (i) assert.ok(time > sounded[i - 1][1]); });
  }
});

test('a pinch at the end of a kept string takes that end instead of making a string, and retunes it', () => {
  const p = player({ keep: true });
  p.pull(500);
  const [str, low] = [p.live, p.live.step];
  p.open('a', 'b');
  p.wait(300);
  p.move({ a: [430, 480], b: [900, 750] }, 200);
  assert.deepEqual(p.pinch('a', 'b'), []);
  assert.equal(p.live, null, 'the other pinch makes nothing on its own');
  assert.equal(str.heldA, 'a');
  const events = p.move({ a: [200, 450] }, 500);
  assert.equal(str.step, rungAt(str, 750));
  assert.deepEqual(midis(events), choose().ladder.slice(low + 1, str.step + 1));
  assert.deepEqual(p.open('a'), []);
  assert.deepEqual(p.strings.kept, [str]);
  near(str.a.x, 200, 4);
});

test('the nearest end wins, and one pinch takes one end', () => {
  const p = player({ keep: true, noise: 0 });
  harp(p, 2, { gap: 60, y: 300 });
  const [upper, lower] = p.strings.kept;
  p.show('a', 500, 340);
  p.wait(200);
  p.pinch('a');
  assert.deepEqual([upper.heldA, lower.heldA], [null, 'a']);
  p.show('b', 500, 345);
  p.wait(200);
  p.pinch('b');
  assert.deepEqual([upper.heldA, lower.heldA], ['b', 'a'], 'the second hand gets the other one');
});

test('a pinch that took hold of something cannot also make a string until it opens', () => {
  const p = player({ keep: true });
  p.pull(500);
  p.open('a', 'b');
  p.wait(300);
  p.pinch('a'); // takes the left end
  p.move({ b: [1000, 750] }, 200);
  p.pinch('b');
  p.wait(300);
  assert.equal(p.live, null);
  p.strings.removeLast(p.now); // now nobody holds anything
  p.hand('b').pinching = false;
  p.wait(200);
  p.pinch('b');
  assert.ok(p.live, 'the app took the string away, so the pinch is free again');
});

test('how far a string can be jogged without a sound depends on the hand that holds it now', () => {
  for (const [size, notes] of [[PALM, 1], [2 * PALM, 0]]) {
    const p = player({ keep: true, noise: 0 });
    p.pull(400);
    const { a, range, count, step } = p.live;
    p.move({ b: [a.x + range.min + (step + 0.97) / count * (range.max - range.min), 450] }, 300);
    p.wait(300);
    p.open('a', 'b');
    p.wait(600);
    const hand = p.hand('b');
    hand.size = size;
    assert.deepEqual(p.pinch('b'), []);
    p.wait(200);
    assert.equal(of(p.move({ b: [hand.x + 0.4 * PALM, 450] }, 300), 'pluck').length, notes);
  }
});

test('kept strings hold on to their instrument, scale and range', () => {
  const p = player({ keep: true });
  p.pull(500);
  const str = p.live;
  p.open('a', 'b');
  const before = { range: { ...str.range }, label: str.label, count: str.count, instrument: str.instrument };
  p.change({ instrument: 'violin', key: 4, scale: 'major', chords: true });
  p.wait(300);
  assert.deepEqual({ range: str.range, label: str.label, count: str.count, instrument: str.instrument }, before);
  p.pinch('a');
  const events = p.move({ a: [250, 450] }, 400);
  assert.ok(events.length && events.every((e) => e.type === 'pluck' && e.instrument === 'guitar' && choose().ladder.includes(e.midi)));
  assert.equal(str.lines.length, 1);
});

test('pushing the ends of a kept string together removes it', () => {
  const p = player({ keep: true });
  p.pull(400);
  const str = p.live;
  p.open('a', 'b');
  p.wait(300);
  p.pinch('a');
  p.move({ a: [870, 450] }, 400);
  assert.deepEqual(p.strings.kept, [str], 'not before it is let go');
  const events = p.open('a');
  assert.deepEqual(of(events, 'end').map((e) => [e.kept, e.removed]), [[false, true]]);
  assert.deepEqual(p.strings.kept, []);
  assert.deepEqual(p.strings.fading, [str]);
});

test('a kept violin string sings while both ends are held, and is heard while one end is retuned', () => {
  const p = player({ keep: true, instrument: 'violin' });
  p.pull(500);
  const str = p.live;
  assert.deepEqual(p.open('a', 'b').map((e) => e.type), ['rest', 'end']);
  p.wait(300);
  p.pinch('a');
  assert.ok(of(p.move({ a: [250, 450] }, 400), 'pluck').length > 0);
  p.move({ b: [str.b.x, str.b.y] }, 100);
  assert.deepEqual(p.pinch('b').map((e) => e.type), ['hold']);
  assert.deepEqual(p.open('b').map((e) => e.type), ['rest']);
});

// ---- buttons ----

test('a pinch that pressed a button is nobody’s string until it opens', () => {
  const p = player();
  p.show('a', 500, 450).show('b', 900, 450);
  p.hand('b').busy = true;
  p.pinch('a', 'b');
  assert.deepEqual(p.wait(300), []);
  p.hand('b').busy = false; // even if the page forgets to say so
  assert.deepEqual(p.wait(300), []);
  p.open('b');
  p.wait(200);
  assert.equal(p.pinch('b')[0].type, 'start');
});

test('a busy hand neither plucks nor takes hold', () => {
  const p = pinned({ noise: 0 });
  p.move({ a: [420, 480] }, 200);
  p.hand('a').busy = true;
  assert.deepEqual(p.pinch('a'), []);
  assert.equal(p.live.heldA, null);
  assert.deepEqual([...p.move({ a: [700, 600] }, 200), ...p.move({ a: [700, 300] }, 100)], []);
});

// ---- changing the settings ----

test('a live string takes on new settings where it is', () => {
  const p = player({ noise: 0 });
  p.pull(500);
  const str = p.live, before = { a: { ...str.a }, b: { ...str.b }, range: str.range, width: str.width };
  const same = () => assert.deepEqual({ a: str.a, b: str.b, range: str.range, width: str.width }, before);
  p.change({}); // the same choices in a new object
  assert.deepEqual(p.wait(200), []);

  p.change({ key: 4, scale: 'major' });
  const [pluck, ...more] = p.frame();
  assert.deepEqual(more, []);
  assert.equal(pluck.midi, choose({ key: 4, scale: 'major' }).ladder[rungAt(str, 500)]);
  assert.equal(p.live, str);
  same();

  p.change({ chords: true });
  assert.equal(of(p.wait(200), 'pluck').length, 6);
  assert.equal(str.lines.length, 6);
  same();

  p.change({ instrument: 'harp', chords: false });
  assert.deepEqual(p.wait(200).map((e) => [e.type, e.instrument]), [['pluck', 'harp']]);
  assert.equal(str.lines.length, 1);
  same();
});

test('new settings that leave the note as it was are silent', () => {
  const p = player({ noise: 0 });
  p.pull(80);
  p.change({ scale: 'major' }); // both ladders start on A
  assert.deepEqual(p.wait(200), []);
  assert.equal(p.live.count, choose({ scale: 'major' }).ladder.length);
});

test('new settings do not swallow a chord that was still waiting for its strum', () => {
  const p = player({ chords: true, noise: 0 });
  p.pull(300);
  const { count } = p.live;
  p.hand('b').x = p.hand('a').x + lengthOf(p.live, count - 2);
  assert.equal(midis(p.frame()).length, 6);
  p.hand('b').x = p.hand('a').x + lengthOf(p.live, count - 1);
  assert.deepEqual(p.frame(), [], 'too soon');
  p.change({ scale: 'blues' }); // ends on the same chord
  const { label } = p.live;
  assert.deepEqual(midis(p.wait(200)).sort((q, r) => q - r), p.live.lines.map((line) => line.midi));
  assert.equal(p.live.label, label);
});

test('switching instruments leaves no note hanging', () => {
  const p = player({ instrument: 'violin', noise: 0 });
  p.pull(500);
  p.change({ instrument: 'choir' });
  assert.deepEqual(p.frame().map((e) => [e.type, e.instrument]), [['rest', undefined], ['hold', 'choir']]);
  p.change({ instrument: 'guitar' });
  assert.deepEqual(p.frame().map((e) => [e.type, e.instrument]), [['rest', undefined], ['pluck', 'guitar']]);
  p.change({ instrument: 'violin' });
  assert.deepEqual(p.frame().map((e) => [e.type, e.instrument]), [['hold', 'violin']]);
  p.change({ instrument: 'violin', chords: true });
  const [hold] = p.frame();
  assert.equal(hold.type, 'hold');
  assert.equal(hold.notes.length, 4);
});

// ---- the slide scale ----

test('slide, plucked: one pluck, then the pitch bends with the width, freshly plucked every two semitones', () => {
  const p = player({ scale: 'slide' });
  const events = p.pull(1000, { ms: 2500 });
  assert.equal(events[1].type, 'pluck');
  let pitch = events[1].midi, plucked = pitch, fresh = 0;
  for (const event of events.slice(2)) {
    near(event.midi, pitch, 1.2, 'no jumps');
    assert.ok(event.midi > pitch - 0.3, 'upwards');
    pitch = event.midi;
    if (event.type === 'pluck') {
      assert.ok(event.midi - plucked > 2 && event.velocity <= 0.5, `${event.midi - plucked}`);
      plucked = event.midi;
      fresh++;
    } else assert.ok(event.type === 'bend' && Math.abs(event.midi - plucked) <= 2);
  }
  near(fresh, (pitch - events[1].midi) / 2.4, 2, 'fresh plucks');
  near(p.live.lines[0].midi, pitch, 0.1);
  near(pitch, choose({ scale: 'slide' }).ladder[0] + (1000 - 55) / (1209.6 - 55) * 25 - 0.5, 0.3);
});

test('slide, held: the pitch follows continuously', () => {
  const p = player({ scale: 'slide', instrument: 'choir', noise: 0 });
  const notes = of(p.pull(900, { ms: 1500 }), 'hold').map((e) => e.notes[0]);
  notes.forEach((midi, i) => { if (i) assert.ok(midi >= notes[i - 1] && midi - notes[i - 1] < 1.5); });
  assert.ok(notes.filter((midi) => midi % 1 > 0.05 && midi % 1 < 0.95).length > 10, 'between the notes as well');
  p.change({ chords: true });
  const [{ notes: chord }] = p.frame();
  assert.deepEqual(chord.map((midi) => Math.round((midi - chord[0]) * 1e6) / 1e6), [0, 4, 7, 12], 'a whole chord slides');
});

test('slide with plucked chords climbs by semitones', () => {
  const p = player({ scale: 'slide', chords: true, noise: 0 });
  const events = p.pull(800, { ms: 3000 });
  assert.equal(of(events, 'bend').length, 0);
  assert.ok(of(events, 'pluck').every((e) => Number.isInteger(e.midi)));
  assert.equal(p.live.step, rungAt(p.live, 800));
});

// ---- between hand frames ----

test('a line rings down in the time its instrument takes', () => {
  const p = player({ noise: 0 });
  p.pull(500);
  p.open('a');
  p.wait(300);
  p.stroke('a', { from: -200, to: 200, ms: 66 });
  const [line] = p.live.lines, loud = line.amp;
  assert.ok(loud > 0.8);
  for (let i = 0; i < 90; i++) p.strings.animate(1 / 60);
  near(line.amp / loud, Math.exp(-1.5), 0.01, 'half the ring time');
  for (let i = 0; i < 400; i++) p.strings.animate(1 / 60);
  assert.equal(line.amp, 0);
});

test('a line only starts to swing when its pluck sounds', () => {
  const strings = createStrings(), opts = choose({ chords: true });
  const hand = (id, x) => ({ id, pinch: { x, y: 450 }, tip: { x, y: 450 }, thumb: { x, y: 450 }, pinching: true, gap: 0, size: 100, points: [], coasting: false, busy: false });
  strings.update({ hands: [hand('a', 500), hand('b', 900)], now: 1000, stage: STAGE, opts });
  const swinging = () => strings.live.lines.filter((line) => line.amp > 0).length;
  assert.equal(swinging(), 1);
  strings.animate(0.02);
  assert.equal(swinging(), 2);
  strings.animate(0.02);
  assert.equal(swinging(), 3);
  for (let i = 0; i < 4; i++) strings.animate(0.016);
  assert.equal(swinging(), 6);
  strings.live.lines.forEach((line, i) => near(line.hitAt, 1000 + 16 * i, 1e-6));
});

test('a held string swings as loud as it sounds', () => {
  const p = player({ instrument: 'violin' });
  p.pull(500);
  p.wait(500);
  near(p.live.lines[0].amp, 0.77, 0.05);
  p.open('a');
  p.wait(500);
  assert.ok(p.live.lines[0].amp < 0.05);
});

test('when the window changes size, strings keep their place and their note', () => {
  const p = player({ keep: true, noise: 0 });
  p.pull(460);
  p.open('a', 'b');
  const [str] = p.strings.kept, { step, label } = str;
  p.wait(300);
  p.resize(0.5 * STAGE.w, 0.8 * STAGE.h);
  assert.deepEqual([str.a, str.b], [{ x: 235, y: 360 }, { x: 465, y: 360 }]);
  Object.assign(p.hand('a'), { x: 240, y: 700 });
  p.wait(100);
  p.move({ a: [240, 362] }, 200);
  assert.deepEqual(p.pinch('a'), []);
  p.move({ a: [100, 360] }, 300);
  assert.ok(str.step > step);
  p.move({ a: [235, 360] }, 300);
  assert.deepEqual([str.step, str.label], [step, label]);
});

test('when the window changes size, a string in the hands does not sound', () => {
  const p = player({ noise: 0 });
  p.pull(400);
  const { step, range, count } = p.live;
  p.move({ b: [p.hand('a').x + range.min + (step + 1.1) / count * (range.max - range.min), 450] }, 300);
  p.wait(300);
  p.move({ b: [p.hand('b').x + 9, 450] }, 1000); // it floated over the boundary while at rest
  p.resize(0.8 * STAGE.w, 0.8 * STAGE.h);
  for (const id of ['a', 'b']) { p.hand(id).x *= 0.8; p.hand(id).y *= 0.8; }
  Object.assign(p.hand('a'), { parting: true, open: 1 }); // and that very moment a hand lets go
  assert.deepEqual(p.wait(300), []);
  assert.deepEqual(p.open('a'), []);
});

test('a hidden page has no size: it falls silent, and what was kept is still there when it is back', () => {
  for (const instrument of ['guitar', 'violin']) {
    const p = player({ keep: true, noise: 0, instrument });
    p.pull(500);
    const str = p.live, { a, b, step } = str, range = { ...str.range };
    p.resize(0, 0);
    assert.deepEqual(p.wait(100).map((event) => event.type), instrument === 'violin' ? ['rest', 'end'] : ['end']);
    p.resize(STAGE.w, STAGE.h);
    p.open('a', 'b');
    assert.deepEqual([p.strings.kept[0], str.a, str.b, str.step, str.range], [str, a, b, step, range]);
  }
  const p = player({ noise: 0 }); // right on the left edge, and snapping while the page is away
  p.show('a', 0, 300).show('b', 0, 600);
  p.pinch('a', 'b');
  p.resize(0, 0);
  assert.ok(Math.abs(of(p.frame(), 'pluck')[0].pan) <= 1);
});

test('a page that opens hidden makes its first string when it has a size', () => {
  const p = player({ noise: 0, stage: { w: 0, h: 0 } });
  p.show('a', 660, 450).show('b', 740, 450);
  p.pinch('a', 'b');
  assert.equal(p.live, null);
  p.resize(STAGE.w, STAGE.h);
  p.frame();
  const other = player({ noise: 0 });
  other.show('a', 660, 450).show('b', 740, 450);
  other.pinch('a', 'b');
  assert.deepEqual(p.live.range, other.live.range);
});

// ---- taking strings away ----

test('clear takes everything away, removeLast the string kept last', () => {
  const p = player({ keep: true });
  harp(p, 3, { gap: 100, y: 200 });
  const [one, two, three] = p.strings.kept;
  assert.deepEqual(p.strings.removeLast(p.now).map((e) => [e.type, e.string, e.removed]), [['end', three, true]]);
  assert.deepEqual(p.strings.kept, [one, two]);
  p.pull(500, { y: 700 });
  const events = p.strings.clear(p.now);
  assert.equal(events.length, 3);
  assert.ok(events.every((e) => e.type === 'end' && e.removed && !e.kept));
  assert.deepEqual([p.live, p.strings.kept.length], [null, 0]);
  assert.deepEqual(p.strings.clear(p.now), []);
  assert.deepEqual(p.strings.removeLast(p.now), []);
  // With mouse or touch the two hands on the page never open, and must get their string back.
  assert.equal(p.frame()[0].type, 'start');
});

test('clear forgets the hands: a new one may go by the name of one that pressed a button', () => {
  const p = player();
  p.show('a', 500, 450, { busy: true }).show('b', 900, 450);
  p.pinch('a', 'b');
  p.strings.clear(p.now); // that button turned the camera off, and now the page's own hands are here
  p.hand('a').busy = false;
  assert.equal(p.frame()[0].type, 'start');
});

test('clear stops a held note', () => {
  const p = player({ instrument: 'choir' });
  p.pull(500);
  assert.deepEqual(p.strings.clear(p.now).map((e) => e.type), ['rest', 'end']);
});

// ---- mouse and touch: two hands that always pinch, and a pointer ----

test('a third hand plucks a string that two hands hold', () => {
  const p = player({ noise: 0 });
  p.pull(600);
  p.show('finger 1', 700, 800, { open: 0 });
  p.frame();
  assert.equal(p.stroke('finger 1').length, 1);
  assert.equal(p.stroke('finger 1', { from: 80, to: -80 }).length, 1);
});

// ---- anything at all ----

test('no hands, however wild, can break it', () => {
  let frames = 0, started = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const random = dice(seed), pick = (list) => list[Math.floor(random() * list.length)], chance = (p) => random() < p;
    const strings = createStrings(), dog = watchdog(strings), hands = new Map();
    const calm = random(); // some runs are nearly human, some are pure noise
    let stage = { ...STAGE }, now = 1000, settings = {}, opts = choose({ keep: chance(0.6) });

    for (let i = 0; i < 500; i++, frames++) {
      now += pick([1, 8, 16, 33, 33, 33, 34, 66, 100, 400]);
      if (chance(0.02)) {
        settings = { instrument: pick(Object.keys(INSTRUMENTS)), key: Math.floor(random() * 12), scale: pick(['minorPent', 'majorPent', 'blues', 'minor', 'major', 'chromatic', 'slide']), chords: chance(0.4), keep: chance(0.7), resting: chance(0.2) };
        opts = choose(settings);
      }
      if (chance(0.005)) {
        const next = chance(0.3) ? { w: 0, h: 0 } : { w: 320 + Math.floor(random() * 2000), h: 300 + Math.floor(random() * 1200) };
        strings.rescale(next.w / stage.w, next.h / stage.h);
        stage = next;
      }
      if (chance(0.002)) dog.hear(strings.clear(now), now);
      if (chance(0.004)) dog.hear(strings.removeLast(now), now);

      for (const id of ['a', 'b', 'c', 'd']) {
        const hand = hands.get(id);
        if (!hand) {
          if (chance(id < 'c' ? 0.2 : 0.02)) hands.set(id, { x: random() * stage.w, y: random() * stage.h, vx: 0, vy: 0, size: 30 + random() * 200, pinching: chance(0.6), busy: false, coasting: false });
          continue;
        }
        if (chance(0.01)) { hands.delete(id); continue; }
        hand.coasting = chance(0.05);
        if (hand.coasting) continue;
        if (chance(0.04 * (1 - calm))) Object.assign(hand, { x: random() * stage.w * 1.4 - 0.2 * stage.w, y: random() * stage.h });
        hand.vx = 0.9 * hand.vx + (random() - 0.5) * 60;
        hand.vy = 0.9 * hand.vy + (random() - 0.5) * 60;
        hand.x += hand.vx;
        hand.y += hand.vy;
        if (hand.x < 0 || hand.x > stage.w) hand.vx = -hand.vx;
        if (hand.y < 0 || hand.y > stage.h) hand.vy = -hand.vy;
        if (chance(0.06)) hand.pinching = !hand.pinching;
        if (chance(0.06)) hand.loose = !hand.loose;
        if (!hand.pinching) hand.busy = false;
        else if (chance(0.01)) hand.busy = true;
        if (chance(0.02) && hands.has('a')) Object.assign(hand, { x: hands.get('a').x, y: hands.get('a').y }); // on the same spot
      }
      const seen = [...hands].map(([id, hand]) => ({
        id, pinch: { x: hand.x, y: hand.y }, tip: { x: hand.x, y: hand.y - (hand.pinching ? 0 : 0.4 * hand.size) }, thumb: { x: hand.x, y: hand.y },
        pinching: hand.pinching, gap: hand.pinching && !hand.loose ? 0 : 1, size: hand.size, points: [], coasting: hand.coasting, busy: hand.busy,
      }));
      const events = strings.update({ hands: seen, now, stage, opts });
      assert.ok(events.length < 250);
      dog.hear(events, now);
      dog.look(seen, stage, opts, events);
      for (let k = Math.floor(random() * 3); k > 0; k--) strings.animate(random() * 0.05);
    }

    // Everybody leaves. Nothing may go on sounding.
    dog.hear(strings.update({ hands: [], now: now + 33, stage, opts }), now + 33);
    assert.equal(strings.live, null);
    for (const [id, book] of dog.books) assert.equal(book.sounding, false, `string ${id} of run ${seed}`);
    dog.hear(strings.clear(now + 66), now + 66);
    for (const [id, book] of dog.books) assert.equal(book.ended, true, `string ${id} of run ${seed}`);
    strings.animate(0.7);
    assert.deepEqual([strings.kept.length, strings.fading.length], [0, 0]);
    started += dog.books.size;
  }
  assert.equal(frames, 30000);
  assert.ok(started > 500, `${started} strings`);
});
