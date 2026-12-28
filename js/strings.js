// The string between two hands: pinched into being, pulled to a note, pinned in the air, plucked, kept.
// Pure: no DOM, no audio. update() turns hands into events for sound.js and keeps the strings for stage.js to draw.
//
// Lengths of the hand kind are in palms (one palm = hand.size), so it plays the same near the camera and far from it.
import { SCALES, chord, noteName, rung } from './music.js';

const MOST_KEPT = 16;
const FADE = 600; // ms an ended string stays in `fading`

const REACH = 0.9; // palms: a pinch this near a free end takes hold of it
const CLEAR = 0.6; // of hand.gap: fingers seen this far apart twice have let go,
const UNSURE = 130; // others once they have been open for this many ms: a shaky picture can show a pinch open that is not
const HANG = 800; // ms a string stays when the camera has lost every hand on it. A held note fades away in that time
const SETTLE = 200; // ms until a hand that turns up has shown whether it is pinching
const LET_GO = 300; // ms that letting go may take: fingers that part and then open, a second hand that follows the first
const ARM = 150; // ms before a hand that just let go can pluck,
const LEAVE = 500; // or if nobody holds the string any more: hands sink away from what they put in the air, often right through it,
const AWAY = 1.1; // or palms it has to move from that end

// Arms float. Nobody holds a string to the millimetre, and that must not change its note: only a pull does. A float soon turns
// round and a pull goes on, so what counts is where the string will be in a moment, at the pace it has.
const MOMENT = 100; // ms over which its pace is taken,
const AHEAD = 2; // and how many of them we look ahead
const STIR = 0.22; // palms from the middle of where it floated: a string about to be this far from there is being pulled,
const STILL = 0.03; // until it is about to stay within this many palms of where it is
const WIDE = 0.24; // palms: no rung is narrower than this. Arms float as far as that, so on a small screen the ladder ends early
const RECENT = 30; // pictures that tell how much the camera makes a hand tremble,
const SHAKES = 2; // and how many times that much never counts as a move

const SLIP = 0.014; // of the stage height: how far a line is pushed before it slips off the finger
const AGAIN = 60; // ms before the same finger can sound the same line again: nobody picks faster, only a glitch does
const HARD = 18; // palms per second across the string: a full strum, close to 2 m/s
const FAST = 2.5; // full pulls per second: a pull as loud as it gets

const RUN = 6; // most notes one frame's pull can play
const STRUM = 16; // ms between the lines of a strummed chord
const RIPPLE = 7; // ms at least between two lines crossed by one swipe, so that their order can be heard
const LATE = 100; // ms at most between a swipe and its last line

const FIRST = 0.6, LAST = 0.3, SLIDING = 0.45; // velocities: a new string, a snapping one, the fresh plucks along a slide

const HELD = { a: 'heldA', b: 'heldB' }, OTHER = { a: 'heldB', b: 'heldA' };
const inHand = (str) => str.heldA !== null || str.heldB !== null;
const inBothHands = (str) => str.heldA !== null && str.heldB !== null;

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const apart = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
const copy = (p) => ({ x: p.x, y: p.y });
const middle = (list) => [...list].sort((p, q) => p - q)[list.length >> 1];
/** Moves a value towards a goal; after `time` ms it has gone two thirds of the way. */
const ease = (value, goal, dt, time) => value + (goal - value) * (1 - Math.exp(-dt / time));

const palmOf = (hand, stage) => (hand.size > 0 ? hand.size : Math.min(0.1 * stage.w, 0.16 * stage.h));

/** The string's own axes: x along it from a, y to its side (downwards, for a string that runs left to right). */
function axisOf({ a, b }, before) {
  const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
  // Two ends on one spot have no direction: keep the one they had.
  if (length < 1) return { a: copy(a), b: copy(b), length, x: before?.x ?? 1, y: before?.y ?? 0 };
  return { a: copy(a), b: copy(b), length, x: dx / length, y: dy / length };
}

/** A point seen from the string: s runs 0..1 from a to b, d is px to its side. */
function seenFrom(axis, p) {
  const dx = p.x - axis.a.x, dy = p.y - axis.a.y;
  return { s: (dx * axis.x + dy * axis.y) / Math.max(1, axis.length), d: dy * axis.x - dx * axis.y };
}

/** The pitch of a width on a scale without steps: true in the middle of every rung, sliding between them. */
function slidePitch(ladder, width) {
  const x = clamp(width * ladder.length - 0.5, 0, ladder.length - 1), i = Math.floor(x);
  return ladder[i] + (x - i) * ((ladder[i + 1] ?? ladder[i]) - ladder[i]);
}

/** What we remember of a hand from one frame to the next. */
const newHand = (now) => ({
  since: now, // when it turned up, -Infinity once it was taken for a hand that the camera had lost
  lost: 0, // for how many ms the camera has not seen it
  pinching: false, begins: false, // whether it is pinching, and whether that began in this frame
  used: false, // this pinch took hold of something, so it cannot make a string
  hold: null, // {str, end}
  opened: null, // when it was first seen open while it still holds something
  parted: null, // when its fingers came apart, null while they are together
  wait: null, // {str, from, until}: it just let go of an end, and its opening fingers must not pluck
  tip: null, pinch: null, at: now, // where the camera last saw it, and when
  pace: { x: 0, y: 0 }, // px per ms
  bends: Array(RECENT).fill(0), // px: how far off an even move each of the last pictures was. The middle one is mostly the camera's doing
  by: '', // what it plucks with: 'tip' or 'pinch'
  touches: new WeakMap(), // string -> which side of each of its lines the finger is on, and when it last sounded it
  due: 0, // when the last line of its swipe sounds
});

/** What the player hears a string as: its rung, or its pitch if it slides. */
const note = (str) => (str.own.glides ? str.lines[0].midi : str.step);

const panAt = (str, at, stage) => clamp((str.a.x + (str.b.x - str.a.x) * at) / Math.max(1, stage.w) * 2 - 1, -1, 1);

const sameSetup = (p, q) => p.instrument.id === q.instrument.id && p.key === q.key && p.scale === q.scale && !p.chords === !q.chords
  && p.ladder.length === q.ladder.length && p.ladder.every((midi, i) => midi === q.ladder[i]);

export function createStrings() {
  const hands = new Map(); // hand id -> newHand()
  let made = 0;
  let last = 0; // time of the last update
  let clock = 0; // the same, carried on by animate()

  const self = { live: null, kept: [], fading: [], update, animate, rescale, clear, removeLast };
  const strings = () => (self.live ? [self.live, ...self.kept] : [...self.kept]);

  /** One frame of hands in, what there is to hear out. */
  function update({ hands: tracked, now, stage, opts }) {
    const seen = stage.w > 0 && stage.h > 0 ? tracked : []; // a page that is hidden has no size, and no place for hands
    const here = new Map(seen.map((hand) => [hand.id, hand]));
    const frame = { now, dt: clamp(now - last, 1, 250), stage, opts, seen, here, events: [] };
    clock = last = now;
    for (const str of strings()) for (const line of str.lines) line.dent = null;

    for (const [id, memo] of hands) {
      const hand = here.get(id);
      memo.lost = hand && !hand.coasting ? 0 : memo.lost + frame.dt;
      if (memo.hold && hasLetGo(hand, memo, frame)) letGo(memo, frame);
      if (!hand && !memo.hold) hands.delete(id);
    }

    for (const hand of seen) {
      if (!hands.has(hand.id)) hands.set(hand.id, newHand(now));
      const memo = hands.get(hand.id);
      memo.begins = hand.pinching && !memo.pinching;
      memo.pinching = hand.pinching;
      if (hand.gap < CLEAR) memo.parted = null;
      else memo.parted ??= now;
      if (!hand.pinching) memo.used = memo.hold !== null;
    }
    grab(frame);
    for (const hand of seen) comeBack(hand, frame);
    if (!self.live) {
      const [one, two] = seen.filter((hand) => hand.pinching && !hand.coasting && !hands.get(hand.id).used);
      if (two) make(one, two, frame);
    }

    for (const hand of seen) {
      const memo = hands.get(hand.id), { hold } = memo;
      if (hold && !parts(hand, memo, now)) hold.str[hold.end] = copy(hand.pinch);
    }
    for (const str of strings()) {
      const { own } = str;
      own.axis = axisOf(str, own.axis);
      if (inHand(str)) {
        own.inPlay = true;
        follow(str, frame);
      } else if (own.inPlay) finish(str, frame);
    }

    for (const hand of seen) {
      const memo = hands.get(hand.id);
      if (memo.hold) memo.touches = new WeakMap();
      else swipe(hand, memo, frame);
      if (!hand.coasting) watch(hand, memo, frame);
    }
    for (const str of strings()) str.own.was = str.own.axis;
    dropFaded();
    return frame.events;
  }

  // ---- taking hold and letting go ----

  function take(hand, str, end) {
    const memo = hands.get(hand.id);
    memo.hold = { str, end };
    memo.opened = null;
    memo.parted = -Infinity; // these fingers may still be closing
    memo.used = true; // until it opens, this pinch cannot make a string as well
    str[HELD[end]] = hand.id;
    str[end] = copy(hand.pinch);
  }

  const ends = () => strings().flatMap((str) => ['a', 'b'].map((end) => ({ str, end, holder: str[HELD[end]] })));

  /** Whether a hand turned up after the camera lost the one that has hold of an end. Then it is that hand, under a new name. */
  const isBack = (memo, holder, { here }) => holder !== null && !here.has(holder) && hands.get(holder).at < memo.since;

  /** A pinch that has just begun takes the nearest free end within reach. A hand that is back takes its own, wherever it is now. */
  function grab(frame) {
    const { seen, here, stage } = frame, options = [];
    for (const hand of seen) {
      const memo = hands.get(hand.id);
      if (!hand.pinching || memo.used) continue;
      for (const { str, end, holder } of ends()) {
        const back = isBack(memo, holder, frame), distance = apart(hand.pinch, str[end]);
        if (back || (memo.begins && distance <= REACH * palmOf(hand, stage))) options.push({ hand, str, end, back, distance });
      }
    }
    for (const { hand, str, end, back } of options.sort((p, q) => q.back - p.back || p.distance - q.distance)) {
      const memo = hands.get(hand.id), holder = str[HELD[end]];
      if (memo.hold || here.has(holder)) continue;
      hands.delete(holder); // the camera lost it: nobody else can be there now
      const before = apart(str.a, str.b);
      take(hand, str, end);
      str.own.palm = palmOf(hand, stage);
      str.own.opened = null;
      if (back) {
        memo.since = -Infinity;
        str.own.trail += apart(str.a, str.b) - before; // it did not get there in one frame
      } else settle(str);
    }
  }

  /** A hand that is back but stays open has let go while nobody saw it. */
  function comeBack(hand, frame) {
    const memo = hands.get(hand.id);
    if (hand.pinching || hand.gap < CLEAR || frame.now - memo.since < SETTLE) return;
    const mine = ends().filter(({ holder }) => isBack(memo, holder, frame));
    if (!mine.length) return;
    const { holder } = mine.reduce((p, q) => (apart(hand.pinch, q.str[q.end]) < apart(hand.pinch, p.str[p.end]) ? q : p));
    letGo(hands.get(holder), frame);
    memo.since = -Infinity;
  }

  /** Whether a hand on a string has let go for certain. One that the camera lost has not, as long as the other one holds on. */
  function hasLetGo(hand, memo, { now, here }) {
    const { str, end } = memo.hold;
    if (!hand) return memo.lost > HANG && !here.has(str[OTHER[end]]);
    if (hand.pinching) memo.opened = null;
    else memo.opened ??= now;
    return memo.opened !== null && (now - memo.opened >= UNSURE || (now > memo.opened && hand.gap >= CLEAR));
  }

  /**
   * Whether a hand on a string is letting go, or may be. By the time that is certain it is often on its way elsewhere, but the
   * end has to stay where it was let go. So the end of a string at rest waits from the moment the fingers part. If the hand gets
   * out of reach, it was a pull, too quick for the camera to see the fingers well.
   */
  const parts = (hand, { hold: { str, end }, parted }, now) => !hand.pinching
    || (parted !== null && now - parted < LET_GO && !str.own.pulled && apart(hand.pinch, str[end]) < REACH * str.own.palm);

  /** The end stays where the pinch last was, not where the opening fingers go. */
  function letGo(memo, { now }) {
    const { str, end } = memo.hold, { own } = str;
    memo.hold = null;
    memo.wait = { str, from: copy(str[end]), until: now + ARM };
    str[HELD[end]] = null;
    if (!inHand(str)) return;
    settle(str);
    // The other hand may be on its way to letting go as well: remember the string as it was.
    own.opened = { a: copy(str.a), b: copy(str.b), now, step: str.step };
  }

  /** Takes down where the camera sees a hand. What is left of its move once an even one is taken out is mostly the camera's. */
  function watch(hand, memo, { now, dt }) {
    if (memo.pinch) {
      const time = Math.max(dt, now - memo.at), pace = { x: (hand.pinch.x - memo.pinch.x) / time, y: (hand.pinch.y - memo.pinch.y) / time };
      memo.bends = [...memo.bends.slice(1), apart(pace, memo.pace) * time / 2];
      memo.pace = pace;
    }
    Object.assign(memo, { tip: copy(hand.tip), pinch: copy(hand.pinch), at: now });
  }

  function make(one, two, frame) {
    const { now, stage, opts } = frame;
    const [left, right] = one.pinch.x <= two.pinch.x ? [one, two] : [two, one];
    const sizes = [one.size, two.size].filter((size) => size > 0);
    const palm = sizes.length ? sizes.reduce((p, q) => p + q) / sizes.length : Infinity;
    const min = clamp(0.55 * palm, 20, Math.max(20, 0.07 * stage.w));
    const max = Math.max(4 * min, Math.min(0.84 * stage.w, 13.5 * palm));
    const str = {
      id: ++made, a: null, b: null, heldA: null, heldB: null, kept: false, born: now, endedAt: null,
      instrument: '', lines: [], label: '', range: { min, max }, count: 0, step: 0, width: 0, tonic: [],
      own: { // for this file only
        setup: null, // the instrument, ladder and scale it plays: a kept string holds on to these
        ladder: [], // as much of that ladder as there is room for
        palm: palmOf({ size: palm < Infinity ? palm : 0 }, stage), // of the hands that took hold of it last
        axis: null, was: null, // its axes now, and at the last update
        raw: 0, speed: 0, // width before clamping, and how fast it changes, in full pulls per second
        pulled: false, // or at rest, with the note it has
        shake: 0, // px that the camera alone makes it longer or shorter
        trail: 0, going: 0, // the length it had a moment ago, and how much longer it will be in a moment
        mean: 0, calm: 0, // the middle of the lengths it had since it came to rest, and for how many ms that has been
        opened: null, // the string as it was when the first of its two hands opened
        inPlay: true,
        glides: false, // whether its pitch follows the width without steps
        heard: null, // the rung (or, sliding, the pitch) that was last sounded, null if it has yet to be
        bent: 0, // the pitch the last pluck was bent to
        due: 0, // when the last pluck that was scheduled sounds
        down: true, // which way the next strum goes
        sounding: false, level: 0.75, // a held instrument's
        hits: [], // per line: a pluck that has been scheduled but does not sound yet
      },
    };
    take(left, str, 'a');
    take(right, str, 'b');
    settle(str);
    str.own.axis = str.own.was = axisOf(str);
    measure(str);
    self.live = str;
    frame.events.push({ type: 'start', string: str });
    setUp(str, opts);
  }

  /** Both hands are off it: it stays in the air, or it snaps. */
  function finish(str, frame) {
    const { own } = str, { now, opts, events } = frame, stays = str.kept || opts.keep;
    own.inPlay = false;
    if (stays && own.opened && now - own.opened.now <= LET_GO) {
      // One gesture: what the second hand did while the first was already open is not part of the tune.
      Object.assign(str, { a: copy(own.opened.a), b: copy(own.opened.b) });
      own.axis = axisOf(str, own.axis);
      measure(str);
      voice(str, own.opened.step);
      own.heard = note(str);
    }
    own.opened = null;
    hush(str, events);
    if (stays && own.axis.length > str.range.min) {
      for (const { wait } of hands.values()) if (wait?.str === str) wait.until = now + LEAVE;
      if (str.kept) return;
      if (self.kept.length >= MOST_KEPT) end(self.kept.find((old) => !inHand(old)) ?? self.kept[0], frame, true);
      str.kept = true;
      self.live = null;
      self.kept.push(str);
      events.push({ type: 'end', string: str, kept: true, removed: false });
      return;
    }
    if (own.setup.instrument.kind === 'plucked') strum(str, LAST, frame);
    end(str, frame, str.kept);
  }

  function end(str, { now, events }, removed) {
    hush(str, events);
    for (const memo of hands.values()) if (memo.hold?.str === str) Object.assign(memo, { hold: null, used: false });
    str.own.inPlay = false;
    str.heldA = str.heldB = null;
    str.endedAt = now;
    if (self.live === str) self.live = null;
    self.kept = self.kept.filter((other) => other !== str);
    self.fading.push(str);
    events.push({ type: 'end', string: str, kept: false, removed });
  }

  // ---- from width to note ----

  function measure(str) {
    const { own, range } = str;
    own.raw = (own.axis.length - range.min) / (range.max - range.min);
    str.width = clamp(own.raw);
  }

  /** Gives a string its instrument and its ladder, and finds its place on that ladder. The string itself does not move. */
  function setUp(str, { instrument, ladder, key, scale, chords }) {
    const { own, range } = str;
    const before = [str.instrument, ...str.lines.map((line) => line.midi)].join(), wasHeard = own.heard === note(str);
    own.setup = { instrument, ladder, key, scale, chords: !!chords };
    own.ladder = ladder.slice(0, Math.max(5, Math.floor((range.max - range.min) / (WIDE * own.palm))));
    own.opened = null; // a rung on the old ladder means nothing on this one
    // A plucked chord cannot be bent as one, so on a scale without steps it climbs by semitones.
    own.glides = SCALES[scale].steps === null && (instrument.kind === 'held' || !chords);
    str.instrument = instrument.id;
    str.count = own.ladder.length;
    str.tonic = own.ladder.flatMap((midi, i) => ((midi - ladder[0]) % 12 === 0 ? [i] : []));
    voice(str, rung(str.width, str.count));
    const after = [str.instrument, ...str.lines.map((line) => line.midi)].join();
    own.heard = wasHeard && before === after ? note(str) : null; // null: let the player hear what it has become
  }

  /** Puts the string on a rung: its label, and the note of every line. */
  function voice(str, step) {
    const { own } = str, { ladder } = own, { key, scale, chords, instrument } = own.setup;
    const root = ladder[step], off = own.glides ? slidePitch(ladder, str.width) - root : 0;
    const { name, notes } = chords ? chord(root, { key, scale, shape: instrument.shape }) : { name: noteName(root, { key, scale }), notes: [root] };
    if (str.lines.length !== notes.length) {
      // Low notes on the upper side, as on a guitar held normally.
      const gap = clamp(0.13 * own.palm, 8, 16), middle = (notes.length - 1) / 2;
      str.lines = notes.map((midi, i) => ({ midi, offset: (i - middle) * gap, amp: 0, hitAt: 0, at: 0.5, dent: null }));
      own.hits = notes.map(() => null);
    }
    notes.forEach((midi, i) => { str.lines[i].midi = midi + off; });
    str.step = step;
    str.label = name;
  }

  /** A string in the hand: its note follows its length, and the change is heard. */
  function follow(str, frame) {
    const { own } = str, { dt, opts, events } = frame;
    if (str === self.live && !sameSetup(own.setup, opts)) {
      if (opts.instrument.id !== str.instrument) hush(str, events);
      setUp(str, opts);
    }

    const before = own.raw;
    measure(str);
    own.speed = ease(own.speed, Math.abs(own.raw - before) / dt * 1000, dt, 40);
    // When one hand has just opened, the other one may be about to. Until then the string waits, and then goes by where it is.
    if (own.opened && frame.now - own.opened.now < LET_GO) own.trail = own.axis.length;
    else {
      pull(str, frame);
      if (own.glides || own.pulled) voice(str, place(str));
    }

    const plucked = own.setup.instrument.kind === 'plucked', breath = plucked ? 0 : breathOf(str, opts);
    if (breath > 0) hold(str, breath, frame);
    else {
      hush(str, events);
      if (plucked || str.kept) sound(str, frame); // retuning one end of a kept violin string should be heard, too
      else own.heard = note(str);
    }
  }

  /** Lays a string to rest at its present length. */
  function settle(str) {
    const length = apart(str.a, str.b);
    Object.assign(str.own, { pulled: false, trail: length, going: 0, mean: length, calm: 0 });
  }

  /** Tells a string that is being pulled from one that merely floats with the arms that hold it. */
  function pull(str, { dt }) {
    const { own } = str, { length } = own.axis;
    own.shake = SHAKES * Math.hypot(...[str.heldA, str.heldB].map((id) => middle(hands.get(id)?.bends ?? [0])));
    own.trail = ease(own.trail, length, dt, MOMENT);
    const come = length - own.trail; // in the last moment
    own.going = AHEAD * Math.sign(come) * Math.max(0, Math.abs(come) - own.shake);
    own.pulled = own.pulled ? Math.abs(own.going) > STILL * own.palm : Math.abs(length + own.going - own.mean) > STIR * own.palm + own.shake;
    own.calm = own.pulled ? 0 : own.calm + dt;
    own.mean = own.pulled ? length : own.mean + (length - own.mean) * dt / own.calm;
  }

  /** The rung a string that is being pulled has come to. */
  const place = ({ own, range, count, step, width }) => rung(width, count, step, width + own.going / (range.max - range.min));

  /** What there is of a held note, 0..1: all of it while both ends are held, and less and less once the camera has lost a hand. */
  function breathOf(str, { resting }) {
    if (!inBothHands(str) || resting) return 0;
    return clamp(1 - (Math.max(hands.get(str.heldA).lost, hands.get(str.heldB).lost) / HANG) ** 2);
  }

  /** A held instrument sounds for as long as both ends are held, a little louder while they move. */
  function hold(str, breath, { dt, stage, events }) {
    const { own } = str;
    const moved = (apart(own.axis.a, own.was.a) + apart(own.axis.b, own.was.b)) / 2;
    const goal = 0.75 + 0.25 * clamp(moved / dt * 1000 / own.palm / 6);
    own.level = Math.min(breath, own.sounding ? ease(own.level, goal, dt, goal > own.level ? 80 : 250) : 0.75);
    own.sounding = true;
    own.heard = note(str);
    events.push({ type: 'hold', string: str, notes: str.lines.map((line) => line.midi), level: own.level, width: str.width, pan: panAt(str, 0.5, stage), instrument: str.instrument });
  }

  function hush(str, events) {
    if (!str.own.sounding) return;
    str.own.sounding = false;
    events.push({ type: 'rest', string: str });
  }

  /** Plucks whatever note changes the pull has brought since the last ones that were heard. */
  function sound(str, frame) {
    const { own } = str, { now, dt, events } = frame;
    const isNew = own.heard === null;
    const velocity = isNew ? FIRST : 0.45 + 0.55 * clamp(own.speed / FAST) ** 0.8;
    if (isNew || own.glides || str.lines.length > 1) {
      const changed = isNew || (own.glides ? Math.abs(note(str) - own.heard) > 2 : note(str) !== own.heard);
      // One strum at a time: chords passed while it still runs through the lines are skipped, the one landed on is not.
      if (changed && now >= own.due) strum(str, own.glides && !isNew ? SLIDING : velocity, frame);
      else if (own.glides && own.setup.instrument.kind === 'plucked' && Math.abs(note(str) - own.bent) > 0.01) {
        own.bent = note(str);
        events.push({ type: 'bend', string: str, midi: own.bent });
      }
      return;
    }
    const steps = str.step - own.heard, count = Math.min(RUN, Math.abs(steps));
    if (!count) return;
    const gap = Math.min(dt, LATE) / count, start = busyFor(str, now);
    for (let i = 0; i < count; i++) {
      const midi = own.ladder[str.step - Math.sign(steps) * (count - 1 - i)];
      strike(str, 0, { midi, velocity, delay: start + i * gap }, frame);
    }
    own.heard = str.step;
  }

  function strum(str, velocity, frame) {
    const { own } = str, count = str.lines.length, start = busyFor(str, frame.now);
    for (let i = 0; i < count; i++) strike(str, own.down ? i : count - 1 - i, { velocity, delay: start + i * STRUM }, frame);
    own.down = !own.down;
    own.heard = note(str);
  }

  /** ms until plucks that are on their way have sounded: what sounds last must be what the string shows. */
  const busyFor = (str, now) => Math.max(0, str.own.due + RIPPLE - now);

  /** Sounds one line, `delay` ms from now. */
  function strike(str, i, { midi = str.lines[i].midi, velocity, delay = 0, at = 0.5 }, { now, stage, events }) {
    const { own } = str;
    events.push({ type: 'pluck', string: str, line: i, midi, velocity, delay: delay / 1000, at, pan: panAt(str, at, stage), width: str.width, instrument: str.instrument });
    own.due = Math.max(own.due, now + delay);
    if (own.glides) own.heard = own.bent = note(str);
    own.hits[i] = { time: now + delay, velocity, at };
    if (delay === 0) land(str, i);
  }

  // ---- plucking ----

  /** A hand that holds nothing plays with its index fingertip, or with the pinch itself, like a pick. */
  function swipe(hand, memo, frame) {
    const { now, stage } = frame, palm = palmOf(hand, stage);
    const dt = Math.max(frame.dt, now - memo.at); // a hand that was lost for a few frames has been moving through all of them
    if (memo.wait) {
      // Fingers that have just let go are still opening, right across the string they held.
      if (now < memo.wait.until && apart(hand.tip, memo.wait.from) < AWAY * palm) { memo.touches = new WeakMap(); return; }
      memo.wait = null;
    }
    const by = hand.pinching ? 'pinch' : 'tip';
    if (memo.by !== by) memo.touches = new WeakMap();
    memo.by = by;

    const slip = SLIP * stage.h, hits = [];
    for (const str of strings()) {
      const { was, axis } = str.own;
      if (axis.length < 24) { memo.touches.delete(str); continue; } // too short to have sides
      // Seen from the string, so it makes no difference whether the finger crosses the string or the string the finger.
      const to = seenFrom(axis, hand[by]), from = memo[by] ? seenFrom(was, memo[by]) : to;
      let touch = memo.touches.get(str);
      if (touch?.sides.length !== str.lines.length) {
        touch = { sides: str.lines.map((line) => (from.d < line.offset ? -1 : 1)), last: str.lines.map(() => -Infinity) };
        memo.touches.set(str, touch);
      }
      const rim = Math.min(0.2 * palm / axis.length, 0.1); // the knot at each end cannot be plucked
      const onString = (s) => s > rim && s < 1 - rim;
      const speed = Math.abs(to.d - from.d) / dt * 1000 / palm;

      str.lines.forEach((line, i) => {
        const side = touch.sides[i]; // the side the finger is on, until the line slips off it
        const depth = side * (line.offset - to.d);
        if (depth <= 0) return;
        if (depth < slip) {
          if (onString(to.s)) line.dent = { s: to.s, d: to.d - line.offset };
          else touch.sides[i] = -side; // it went round the end
          return;
        }
        touch.sides[i] = -side;
        const before = side * (line.offset - from.d);
        const f = before < slip ? (slip - before) / (depth - before) : 0; // how far into the frame it slipped off
        const s = from.s + (to.s - from.s) * f;
        if (!onString(s) || now - touch.last[i] < AGAIN) return;
        touch.last[i] = now;
        hits.push({ str, i, f, at: s, velocity: 0.35 + 0.65 * clamp(speed / HARD) ** 0.85 });
      });
    }

    hits.sort((p, q) => p.f - q.f);
    const gap = Math.min(RIPPLE, LATE / hits.length);
    for (const { str, i, f, at, velocity } of hits) {
      const next = Math.max(0, memo.due + gap - now); // also keeps a swipe in order that runs on from the last frame
      const delay = clamp((f - hits[0].f) * dt, next, LATE);
      strike(str, i, { velocity, delay, at }, frame);
      if (str.own.heard !== note(str)) str.own.heard = null; // it mixed with the last strum: the chord the string lands on must sound
      memo.due = now + delay;
    }
  }

  // ---- between hand frames ----

  function land(str, i) {
    const { time, velocity, at } = str.own.hits[i];
    Object.assign(str.lines[i], { hitAt: time, amp: velocity, at });
    str.own.hits[i] = null;
  }

  /** Call once per animation frame, dt in seconds: lets the lines ring down, and swell with a held note. */
  function animate(dt) {
    clock += dt * 1000;
    for (const str of [...strings(), ...self.fading]) {
      const { hits, sounding, level, setup } = str.own;
      const decay = Math.exp(-3 * dt / (setup.instrument.ring || 1.5)); // a twentieth is left when the ring time is up
      str.lines.forEach((line, i) => {
        if (hits[i] && hits[i].time <= clock) land(str, i);
        else if (sounding) line.amp = ease(line.amp, level, dt, 0.07);
        else line.amp = line.amp < 0.002 ? 0 : line.amp * decay;
      });
    }
    dropFaded();
  }

  function dropFaded() {
    self.fading = self.fading.filter((str) => clock - str.endedAt < FADE);
  }

  /** The window changed size: every string keeps its place on the stage, and its note. */
  function rescale(kx, ky) {
    if (![kx, ky].every((k) => k > 0 && k < Infinity)) return; // it was hidden, or is back again: the strings stay where they were
    for (const str of strings()) {
      const { own, range } = str, before = own.axis.length;
      for (const end of [str.a, str.b]) { end.x *= kx; end.y *= ky; }
      own.axis = own.was = axisOf(str, own.axis);
      own.opened = null;
      settle(str);
      const k = before > 1 ? own.axis.length / before : kx;
      str.range = { min: range.min * k, max: range.max * k };
      own.palm *= k;
    }
    // The strings moved, the fingers did not: that is not a stroke.
    for (const memo of hands.values()) Object.assign(memo, { tip: null, pinch: null, touches: new WeakMap() });
  }

  /** Takes every string away. Hands that are still pinching may make a new one at once. */
  function clear(now) {
    const events = [];
    for (const str of strings()) end(str, { now, events }, true);
    hands.clear();
    return events;
  }

  /** Takes away the string that was kept last. */
  function removeLast(now) {
    const events = [];
    if (self.kept.length) end(self.kept[self.kept.length - 1], { now, events }, true);
    return events;
  }

  return self;
}
