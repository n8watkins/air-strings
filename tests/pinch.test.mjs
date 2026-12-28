import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandFilter, toStage } from '../js/pinch.js';

// Two real hands, measured on photos: 21 landmarks in palm sizes around the middle of the palm.
const OPEN = [[0.14, 0.7], [0.39, 0.45], [0.51, 0.09], [0.56, -0.22], [0.63, -0.47], [0.18, -0.3], [0.17, -0.72], [0.16, -0.97], [0.15, -1.18],
  [0.02, -0.27], [-0.07, -0.7], [-0.12, -0.97], [-0.17, -1.19], [-0.12, -0.16], [-0.25, -0.54], [-0.3, -0.79], [-0.33, -1.01], [-0.23, 0.02],
  [-0.37, -0.23], [-0.45, -0.41], [-0.5, -0.59]];
const PINCH = [[0.09, 0.73], [0.29, 0.49], [0.38, 0.18], [0.29, -0.12], [0.15, -0.28], [0.22, -0.23], [0.2, -0.61], [0.21, -0.49], [0.21, -0.28],
  [0.05, -0.27], [0.03, -0.79], [0.05, -1.07], [0.06, -1.32], [-0.1, -0.2], [-0.17, -0.65], [-0.19, -0.91], [-0.2, -1.13], [-0.25, -0.02],
  [-0.36, -0.33], [-0.41, -0.53], [-0.45, -0.71]];
// And two that are easily mixed up: a hand that points down with the thumb lying along the finger, measured from a webcam, and
// a pinch with straight fingers, as if holding a sheet of paper, measured from a rendered hand.
const POINT = [[-0.05, -0.13], [-0.3, 0.15], [-0.37, 0.55], [-0.31, 0.92], [-0.2, 1.17], [-0.4, 0.14], [-0.36, 0.6], [-0.35, 0.87], [-0.34, 1.04],
  [-0.11, 0.05], [0.01, 0.69], [-0.03, 0.71], [-0.06, 0.57], [0.17, -0.02], [0.3, 0.62], [0.15, 0.57], [0.06, 0.4], [0.38, -0.04],
  [0.46, 0.42], [0.36, 0.4], [0.32, 0.27]];
const FLAT = [[0.44, 0.65], [-0.11, 0.62], [-0.45, 0.44], [-0.8, 0.33], [-1.15, 0.26], [-0.27, -0.03], [-0.67, -0.09], [-0.94, -0.02], [-1.16, 0.04],
  [-0.18, -0.14], [-0.62, -0.31], [-0.95, -0.29], [-1.22, -0.19], [-0.05, -0.22], [-0.5, -0.43], [-0.84, -0.36], [-1.1, -0.24], [0.06, -0.26],
  [-0.34, -0.34], [-0.61, -0.28], [-0.83, -0.2]];

const VIEW = { w: 1280, h: 720, vw: 1280, vh: 720, mirror: false }; // stage pixels are picture pixels
const SHAKE = 0.003; // how much a landmark shakes, as a part of the frame

/** Numbers that look random but are the same on every run. */
function dice(seed) {
  const even = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { even, bell: () => Math.sqrt(-2 * Math.log(1 - even())) * Math.cos(2 * Math.PI * even()) };
}

/** A hand between two poses (t = 0: from, 1: to). */
const between = (from, to, t) => from.map((p, k) => p.map((v, i) => v + (to[k][i] - v) * t));
const mirrored = (pose) => pose.map(([x, y]) => [-x, y]);

/** What the tracker would say about a hand whose palm is at x, y (in picture pixels) and palm pixels large. */
function sighting(pose, x, y, palm, { random, shake = SHAKE, view = VIEW, side = 'Left', score = 0.95 } = {}) {
  const points = new Float32Array(63), noise = () => (random ? random.bell() * shake : 0);
  pose.forEach(([a, b], k) => { points[3 * k] = (x + a * palm) / view.vw + noise(); points[3 * k + 1] = (y + b * palm) / view.vh + noise(); });
  return { points, side, score };
}

/** Feeds a filter one frame after another. frame(seconds, i) returns the sightings. */
function play(seconds, frame, { fps = 30, view = VIEW, filter = createHandFilter() } = {}) {
  return Array.from({ length: Math.round(seconds * fps) }, (_, i) => ({ t: i / fps, hands: filter.update({ raw: frame(i / fps, i), now: 1000 + (i * 1000) / fps, view }) }));
}

/** Where the pinch point of a pose is, in palm sizes from the middle of the palm. */
const middle = (pose) => [0, 1].map((i) => (pose[4][i] + pose[8][i]) / 2);

/** How far apart thumb and index tip are, in palm sizes. */
function apart(pose) {
  const span = (i, j) => Math.hypot(pose[i][0] - pose[j][0], pose[i][1] - pose[j][1]);
  return span(4, 8) / Math.max(span(0, 5), span(0, 17), span(0, 9), 1.25 * span(5, 17));
}

/** The hand between pinching and open whose fingers are this far apart. */
function parted(ratio) {
  let low = 0, high = 1;
  for (let i = 0; i < 20; i++) {
    const t = (low + high) / 2;
    if (apart(between(PINCH, OPEN, t)) < ratio) low = t;
    else high = t;
  }
  return between(PINCH, OPEN, low);
}

const ease = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (10 - 15 * u + 6 * u * u)); // the way hands move from rest to rest
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const spread = (list) => { const m = mean(list); return Math.sqrt(mean(list.map((v) => (v - m) ** 2))); };
const flips = (list) => list.filter((v, i) => i && v !== list[i - 1]).length;
const pinches = (seen) => seen.map(({ hands }) => hands[0].pinching);

test('toStage covers the stage like object-fit: cover, and mirrors', () => {
  const view = { w: 1000, h: 1000, vw: 1280, vh: 720, mirror: true }, scale = 1000 / 720;
  assert.deepEqual(toStage(view, 0.5, 0.5), { x: 500, y: 500 });
  assert.ok(Math.abs(toStage(view, 0, 0).x - (500 + 640 * scale)) < 1e-9, 'the left of the picture is on the right of the stage');
  assert.ok(Math.abs(toStage(view, 1, 1).x - (500 - 640 * scale)) < 1e-9);
  assert.ok(Math.abs(toStage(view, 0.3, 1).y - 1000) < 1e-9);
  assert.ok(toStage({ ...view, mirror: false }, 0, 0).x < 0);
});

test('tells a pinch from an open hand on 2001 real photos', (t) => {
  const marks = new Int8Array(Uint8Array.from(Buffer.from(PHOTOS, 'base64')).buffer), wrong = [0, 0];
  const count = marks.length / 14;
  for (let n = 0; n < count; n++) {
    const pose = Array.from({ length: 21 }, () => [0, 0]);
    [4, 5, 6, 7, 8, 9, 17].forEach((k, j) => { pose[k] = [marks[n * 14 + 2 * j], marks[n * 14 + 2 * j + 1]]; });
    const [hand] = play(0.2, () => [sighting(pose, 640, 360, 1)]).at(-1).hands;
    if (hand.pinching !== n < PINCHES) wrong[n < PINCHES ? 0 : 1]++;
  }
  t.diagnostic(`${wrong[0]} of ${PINCHES} pinches missed, ${wrong[1]} of ${count - PINCHES} open hands taken for a pinch`);
  assert.equal(count, 2001);
  assert.ok((wrong[0] + wrong[1]) / count <= 0.01);
});

test('a pointing finger with the thumb along it is no pinch, a pinch with straight fingers is one', () => {
  for (const palm of [60, 110, 300]) {
    for (let seed = 1; seed <= 5; seed++) {
      const random = dice(seed), states = (pose) => pinches(play(1, () => [sighting(pose, 640, 360, palm, { random, shake: 0.001 })]).slice(8));
      assert.ok(states(POINT).every((pinching) => !pinching), `pointing, palm ${palm}`);
      assert.ok(states(FLAT).every((pinching) => pinching), `straight fingers, palm ${palm}`);
    }
  }
});

test('a still hand is steady, near and far, in any shape of picture', (t) => {
  // For a small hand the same shake is a big one: 7% of its palm.
  for (const [vw, vh, palm, limit] of [[1280, 720, 40, 0.5], [1280, 720, 110, 0.33], [1280, 720, 400, 0.33], [720, 1280, 110, 0.33], [2560, 1080, 160, 0.33]]) {
    const random = dice(7), view = { w: vw, h: vh, vw, vh, mirror: false };
    const seen = play(12, () => [sighting(PINCH, vw / 2, vh / 2, palm, { random, view })], { view }).slice(60);
    const raw = SHAKE * vw / Math.SQRT2, out = spread(seen.map(({ hands }) => hands[0].pinch.x));
    t.diagnostic(`${vw} x ${vh}, palm ${palm} px: the pinch point shakes ${out.toFixed(2)} px instead of ${raw.toFixed(2)}`);
    assert.ok(out < limit * raw);
    assert.ok(seen.every(({ hands }) => hands.length === 1 && hands[0].pinching), 'and never lets go');
  }
});

test('a fast hand is followed at once', (t) => {
  const [mx] = middle(PINCH), palm = 110;
  for (const [speed, limit] of [[2, 16], [5, 7], [10, 5], [20, 3]]) { // palms a second, ms
    const random = dice(3), away = (s) => 300 + palm * speed * Math.max(0, s - 1);
    const seen = play(1 + 5 / speed, (s) => [sighting(PINCH, away(s), 360, palm, { random })]).filter(({ t: s }) => s > 1 + 1.5 / speed);
    const lag = mean(seen.map(({ t: s, hands }) => (away(s) + mx * palm - hands[0].pinch.x) / (palm * speed))) * 1000;
    t.diagnostic(`${speed} palms a second: ${lag.toFixed(1)} ms behind`);
    assert.ok(lag < limit);
  }
});

test('a reach and stop: no swimming behind, no overshoot', () => {
  const random = dice(5), palm = 110, x = (s) => 300 + 4 * palm * ease((s - 1) / 0.35), [mx] = middle(PINCH);
  const off = play(2.5, (s) => [sighting(PINCH, x(s), 360, palm, { random })]).map(({ t, hands }) => [t, hands[0] && hands[0].pinch.x - x(t) - mx * palm]);
  assert.ok(off.filter(([s]) => s > 1 && s < 1.35).every(([, d]) => Math.abs(d) < 12), 'on the way');
  assert.ok(off.filter(([s]) => s > 1.45).every(([, d]) => Math.abs(d) < 5), 'and right after');
});

test('two hands keep their names and their pinches through dropouts, wrong labels, double sightings and any order', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const random = dice(seed), palm = 110, lost = [0, 0]; // every now and then a hand is not found for 5 frames
    const seen = play(20, (s, i) => {
      const sights = [];
      [[PINCH, 400], [mirrored(OPEN), 880]].forEach(([pose, x], n) => {
        if (i > 30 && !lost[n] && random.even() < 0.04) lost[n] = 20;
        if (lost[n] && lost[n]-- > 15) return;
        const at = [x + 160 * Math.sin(s * 3 + n), 360 + 120 * Math.sin(s * 2.1 + 2 * n)];
        const side = random.even() < 0.1 ? 'Right' : 'Left';
        sights.push(sighting(pose, ...at, palm, { random, side }));
        if (random.even() < 0.05) sights.push(sighting(pose, at[0] + 8, at[1] - 6, palm, { random, side }));
      });
      return random.even() < 0.5 ? sights : sights.reverse();
    }).slice(15);
    for (const { hands } of seen) {
      assert.equal(hands.length, 2);
      const [left, right] = [...hands].sort((a, b) => a.points[9].x - b.points[9].x);
      assert.deepEqual([left.id, left.pinching, right.pinching], [seen[0].hands.find((h) => h.pinching).id, true, false], `seed ${seed}`);
    }
  }
});

test('hands that cross keep their names, even when one is hidden behind the other', () => {
  for (const seconds of [0.4, 0.8, 1.5]) {
    const random = dice(11), palm = 110, width = 900;
    const x = (s) => 190 + (width * Math.min(1, Math.max(0, s - 0.5) / seconds));
    const seen = play(seconds + 1, (s) => {
      const [a, b] = [x(s), 1280 - x(s)], sights = [sighting(PINCH, a, 330, palm, { random })];
      if (Math.abs(a - b) > 0.6 * palm) sights.push(sighting(mirrored(PINCH), b, 400, palm, { random }));
      return sights;
    });
    const at = (hands, side) => [...hands].sort((a, b) => side * (a.points[9].x - b.points[9].x))[0].id;
    const start = seen[10].hands, end = seen.at(-1).hands;
    assert.equal(at(start, 1), at(end, -1), `crossing in ${seconds} s`);
    assert.equal(at(start, -1), at(end, 1), `crossing in ${seconds} s`);
    assert.ok(end.every((hand) => hand.pinching));
  }
});

test('a hand that passes in front of the other one does not let go, even when their fingers get mixed up', () => {
  // The other hand is hidden for a second. When it comes out again, the tracker takes its fingers for those of the front hand, for 0.2 s.
  const palm = 110, x = (s) => 400 + 480 * ease((s - 0.5) / 0.6) - 480 * ease((s - 1.7) / 0.6), open = 3.2;
  const seen = play(4, (s) => {
    const mixed = Math.abs(s - 2.1) < 0.1, sights = [sighting(mixed || s > open ? parted(0.9) : PINCH, x(s), 340, palm)];
    if (s < 0.75 || s > 2.2) sights.push(sighting(mirrored(PINCH), 1280 - x(s), 380, palm));
    return sights;
  });
  const front = seen[10].hands.find((hand) => hand.points[9].x < 640).id, states = seen.slice(5).map(({ hands }) => hands.find((hand) => hand.id === front)?.pinching);
  assert.equal(flips(states), 1);
  assert.ok(states.indexOf(false) + 5 <= (open + 0.12) * 30, 'and with the hands apart again, letting go is noticed as fast as ever');
});

test('a pinch is noticed within one frame, letting go within two', () => {
  for (const fps of [15, 30, 60]) {
    for (let seed = 1; seed <= 5; seed++) {
      const random = dice(seed), poses = [];
      const seen = play(3, (s) => {
        poses.push(between(OPEN, PINCH, ease((s - 1) / 0.2) - ease((s - 2) / 0.2)));
        return [sighting(poses.at(-1), 640, 360, 110, { random })];
      }, { fps });
      const closed = poses.findIndex((pose) => apart(pose) < 0.36), open = poses.findIndex((pose, i) => i > closed && apart(pose) > 0.52);
      const states = seen.map(({ hands }) => !!hands[0]?.pinching), from = states.indexOf(true), to = states.indexOf(false, from);
      assert.equal(flips(states), 2, `${fps} fps`);
      assert.ok(from >= closed - 1 && from <= closed + 1, `${fps} fps: together in frame ${closed}, noticed in ${from}`);
      assert.ok(to >= open - 2 && to <= open + 2, `${fps} fps: apart in frame ${open}, noticed in ${to}`);
    }
  }
});

test('fingers in between do not flicker, and one bad frame changes nothing', () => {
  for (let seed = 1; seed <= 5; seed++) {
    const random = dice(seed), run = (pose) => pinches(play(10, (s, i) => [sighting(pose(s, i), 640, 360, 110, { random })]).slice(5));
    const wobble = (from, to) => parted(from + (to - from) * random.even());
    assert.equal(flips(run((s) => (s < 1 ? PINCH : wobble(0.1, 0.32)))), 0, 'a loose pinch stays a pinch');
    assert.equal(flips(run((s) => (s < 1 ? OPEN : wobble(0.5, 0.8)))), 0, 'a half-open hand stays open');
    assert.equal(flips(run((s, i) => (i > 30 && i % 9 === 0 ? OPEN : PINCH))), 0, 'one frame that shows the fingers apart');
    assert.equal(flips(run((s, i) => (i > 30 && i % 9 === 0 ? PINCH : parted(0.7)))), 0, 'or together');
    assert.ok(flips(run((s) => parted(s < 1 ? 0.8 : 0.44))) <= 1, 'fingers held right between the two limits');
  }
});

test('a fast pinching hand does not let go for two blurred frames', () => {
  const x = (s) => 200 + 800 * Math.max(0, s - 0.5), random = dice(4); // over 7 palms a second
  const seen = play(1.2, (s, i) => [sighting(i === 22 || i === 23 ? parted(0.7) : PINCH, x(s), 360, 110, { random })]);
  assert.equal(flips(pinches(seen.slice(3))), 0);
});

test('the first blurred frames of a fast pull do not open a pinch', () => {
  // As the tracker saw it: the fingers seem to part while the hand picks up speed, then it is lost for a frame.
  const gaps = [0.27, 0.33, 0.5, null, 0.06], speed = [0.02, 0.2, 0.5, 0.6, 0.6]; // palms a frame
  for (let seed = 1; seed <= 5; seed++) {
    const random = dice(seed);
    let x = 200;
    const seen = play(1.5, (s, i) => {
      x += 110 * (speed[i - 30] ?? 0);
      return gaps[i - 30] === null ? [] : [sighting(parted(gaps[i - 30] ?? 0.12), x, 360, 110, { random })];
    });
    assert.equal(flips(pinches(seen.slice(3))), 0);
  }
});

test('when the tracker is unsure of a hand, letting go takes longer', () => {
  const frames = (score) => {
    const seen = play(2, (s) => [sighting(s < 1 ? PINCH : parted(0.7), 640, 360, 110, { score: s < 1 ? 0.95 : score })]);
    return pinches(seen.slice(30)).indexOf(false);
  };
  assert.equal(frames(0.95), 1);
  assert.equal(frames(0.6), 3);
});

test('the end of a string stays where it was let go, however the fingers part', (t) => {
  const palm = 110, THUMB = 5; // the thumb and the wrist are the first five landmarks
  const ways = {
    'the index leaves': (pose) => pose.map((p, k) => (k < THUMB ? PINCH[k] : p)),
    'the thumb leaves': (pose) => pose.map((p, k) => (k < THUMB ? p : PINCH[k])),
    'both leave': (pose) => pose,
  };
  for (const [name, way] of Object.entries(ways)) {
    const moved = [], fingers = [];
    for (let seed = 1; seed <= 12; seed++) {
      const random = dice(seed), seen = play(2.5, (s) => [sighting(way(between(PINCH, OPEN, ease((s - 1) / 0.2))), 640, 360, palm, { random })]);
      const { x, y } = seen[29].hands[0].pinch, { pinch, tip, thumb } = seen.slice(5).find(({ hands }) => !hands[0].pinching).hands[0];
      moved.push(Math.hypot(pinch.x - x, pinch.y - y));
      fingers.push(Math.hypot((tip.x + thumb.x) / 2 - x, (tip.y + thumb.y) / 2 - y));
      const [last] = seen.at(-1).hands;
      assert.ok(Math.hypot(last.pinch.x - (last.tip.x + last.thumb.x) / 2, last.pinch.y - (last.tip.y + last.thumb.y) / 2) < 3, 'later it is between the fingers again');
    }
    t.diagnostic(`${name}: the end moves ${mean(moved).toFixed(1)} px, the middle between the fingers ${mean(fingers).toFixed(1)} px`);
    assert.ok(mean(moved) < 0.12 * palm && mean(moved) < 0.5 * mean(fingers));
  }
});

test('a lost hand glides on, is held for 0.3 s and then goes', () => {
  const palm = 110, x = (s) => 300 + 500 * s;
  const seen = play(1.6, (s) => (s < 1 ? [sighting(PINCH, x(s), 360, palm)] : []));
  const during = seen.filter(({ t }) => t >= 1 && t < 1.25), [mx] = middle(PINCH);
  assert.ok(during.every(({ hands }) => hands.length === 1 && hands[0].coasting && hands[0].pinching));
  assert.ok(Math.abs(during[1].hands[0].pinch.x - x(during[1].t) - mx * palm) < 0.15 * palm, 'it goes on where the hand was heading');
  assert.ok(during.at(-1).hands[0].pinch.x - during[0].hands[0].pinch.x < 0.6 * palm, 'but not far');
  assert.equal(seen.at(-1).hands.length, 0);
  assert.ok(seen.filter(({ t }) => t < 0.99).every(({ hands: [hand] }) => !hand?.coasting));
});

test('a hiccup of the computer does not cost a hand', () => {
  const filter = createHandFilter(), at = (now, x) => filter.update({ raw: x ? [sighting(PINCH, x, 360, 110)] : [], now, view: VIEW });
  for (let i = 0; i < 30; i++) at(i * 33, 400);
  const [before] = at(990, 400), missing = at(1690, null), [after] = at(1723, 640); // no picture for 0.7 s, then one without the hand
  assert.equal(missing.length, 1);
  assert.deepEqual([after.id, after.pinching, after.coasting], [before.id, true, false]);
  assert.equal(at(2500, null).length + at(3250, null).length, 1, 'but a camera that stops for good does');
});

test('something seen only once is not a hand, and a third hand is left out', () => {
  const once = play(1, (s, i) => (i === 10 ? [sighting(PINCH, 640, 360, 110)] : []));
  assert.ok(once.every(({ hands }) => hands.length === 0));
  const crowd = play(1, (s, i) => [[200, 110], [640, 110], ...(i > 5 ? [[1080, 60]] : [])].map(([x, palm]) => sighting(OPEN, x, 360, palm)));
  assert.ok(crowd.slice(2).every(({ hands }) => hands.length === 2 && hands.every((hand) => hand.pinch.x < 900)));
});

test('of two sightings of one fast hand, the good one wins', () => {
  const palm = 110, x = (s) => 200 + 1500 * Math.max(0, s - 0.3);
  const seen = play(0.8, (s, i) => {
    const good = sighting(PINCH, x(s), 360, palm), stale = sighting(between(PINCH, OPEN, 0.7), x(s) - 45, 375, palm);
    return i > 9 && i % 2 ? [{ ...stale, score: 0.93 }, good] : [good];
  });
  const [mx] = middle(PINCH);
  for (const { t, hands } of seen.slice(3)) {
    assert.equal(hands.length, 1);
    assert.ok(hands[0].pinching && Math.abs(hands[0].pinch.x - x(t) - mx * palm) < 10);
  }
});

test('after a pause every hand is a new hand', () => {
  const filter = createHandFilter(), at = (now) => filter.update({ raw: [sighting(PINCH, 640, 360, 110)], now, view: VIEW })[0];
  at(0);
  const before = at(33).id;
  assert.equal(at(66).id, before);
  assert.equal(at(3000), undefined);
  assert.notEqual(at(3033).id, before);
  filter.reset();
  assert.equal(at(3066), undefined);
});

test('a pinch that pressed a button stays busy until it opens', () => {
  const filter = createHandFilter(), at = (i, pose) => filter.update({ raw: [sighting(pose, 640, 360, 110)], now: i * 33, view: VIEW })[0];
  let hand;
  for (let i = 0; i < 5; i++) hand = at(i, PINCH);
  assert.deepEqual([hand.pinching, hand.busy], [true, false]);
  hand.busy = true;
  hand = at(5, PINCH);
  assert.equal(hand.busy, true);
  for (let i = 6; i < 12; i++) hand = at(i, OPEN);
  assert.deepEqual([hand.pinching, hand.busy], [false, false]);
  for (let i = 12; i < 16; i++) hand = at(i, PINCH);
  assert.deepEqual([hand.pinching, hand.busy], [true, false]);
});

// The photos show people signing the numbers 0 to 9. The first PINCHES of them are the 9 and the 0, which are pinches. Of each
// photo there are 14 signed bytes: where the thumb tip, the four joints of the index finger, the middle and the little knuckle are,
// seen from the wrist.
const PINCHES = 406;
const PHOTOS = 'w7YKo+mB1JbRrA6gDqdRqAmaJ4E9i0eWA54Muiib6az6hRKBIIznrvy2Gpfjte2U/ocMgeG49MEtn/WqBYEbhSSV8qwFuyqU9qn7gRGBHI3vrPC8Vqz3mxqBNolHlvCc/K5OovqeH4E9hlGS96AIsTGP6aIAgRuFK5PipOytcrojpT6BWYtonBynG70vk/ao+IgOgSGC76rstiiXBqQDgRaFJJH8p+m1Vpr2nxeBNIRKivGj/LQuktur84IPgSCM2avzrm6mH5ZJgWGPaaIakiCeOJT8pAKBG4EsifOm7rM5keak/IYZgS2D36fotBOP07Xah/WBBYzNu93DJI/SsOiJA4EYhM6z57pHoeyfEYEthz+W6aD+rh+K56fmh/6BEoPfqt+6RZXuoAqBJIQ1j+mg96xpsBqeQIFcj2WjE54esmawIKQ3gVOKYZsZohGrYaoVnDWBUohilQ6aEas/p+uqBIIigTeL56/8xiqE86XthwCBEYLrp+OxG47YseqNBYMagdKz47pYrP2kHYE+hVSU+KcEt2ShA5ovgVCEaIz+mxCr94HXr9GS44bzhcyyxbxzsR2VSYFlkXSiF5Ueq1mXHqEugUeBV4oWnASdYKcUpSSBP4VUkgqm9rR/6zexYbRzy3zgNK01uyKH3KHygQyJGZbUpdy1UqEFoh6BOIhIlP2l+7kxmOekAYEbgyuS4qT1qUeeAqQShCiBOoX9pQWuNIz5pfuBFIQokPCn4LdIogKjG4E4gkuN+6QDt0avB6MagTaJR5n8pvy9NpXvp/eCEYEkiuaq6rlGpxefJ4E/hFGOC6Dxs9qIyby6oMSN0YHBwsXSUJ79nyCBPIROjvmfCawnj+Gv7Y8EhBeB27DjtySD5qfrhAKBEojdpt6nEYHWsdGN6IT7h8+y0K8vh9mf/IEZhCqP06PjtlCZF6QggTiCSowOo/qtLZXspfqDFIElieWl768PmQilCIEOiBSX+aPduwagDaULgQuMDKD8oeC4FogIogqBEoIZiveh3roTrAujDIEOkw+m+KHZuRijEbIUlxWKF4H9rtnDC58BogOBCIcLluuhyrwgqhugIYEjjiKiBJzarzKuIpslgSiVKakHlNqpKJgcoiSBJogmmQSd3q4dpAuhEIEWgxmS9J7RuCSfD6EQgRSIFZb7n9yzEakEmwSBC5MPpuqbyLocvBeaHoEkkSij/ZXOrwim/6H+gQOJBprmosXBJ50Mog2BFYscmvig17UTmQqjCYEPiBSY9qLUtxueAJ8CgQ6MFp3pn8a+OpwfpSWBK4crmgue4q1fsC+WTIFSnU24FYnimTGmKKQqgS2MLpwPneKuKZMVpRaBGYUbkQCh3bQtvgygEoEglSis9J7MuQugFaEUgRKNDJ8Am9qxL44goCSBJoUlkA2a6KwnpRSfIYEohyqWAJjZrSmbHKIegSCHH5MJneWsH4YdqR+OHoccgQmk5bEppwygDYEViBuW+aHYtzKEIJ4lgSeLJ5oNl+mkEo8ZoBuBGocYlwKb264rqy+hPIE6hjSWFJbloxagDqQPgRSFF5T4o9S3EI8Now2EEoEXiPig2rVDoRGeIoEtkzCp+ZnQsSSgBJ0NgRiRHaXtnMi0KZweoieBKocolgqc4aouqh6bLYExkS+jA5PVpC+CG6IhgyaBKoUFn9+yGagOoQ+BEYoSnPWe0rkUhAKg/4IEgQiI7aDNufe8C54HgQSXAavymcm2E6ESoRGBFYoYm/2e2bUzqR+hKYEtjSygB5vgrDKkEKAYgSCMI6D4nNOuMq4ioCmBL48xowyZ4qcnnh+0I5cjjCKBD6/wujODFpwdgSaLK5sBl9moHKUaoiGBI4khmQCc1bAknhOjGIEdiR+b/KDatwmlFaEYgRSMD57+nNavEK0InwmBC48LovGezrkYkuav6oYDgRKM4bPqui6T6akAgR2BLI/kq/WxJ6rwp/+BFYMfkeyq+rYThdO25o37gQqDz7XgtDaj9KQIgR2LI53wpAGuTJrzng6BKYQ7i+2h9LM1nOenAIIbgSuK5Kn5tSCKzbPfi/uBEoHItdm6KordqvCGCoEchtis6LQjjNKr5IX+gQ+Izq3gs1CsC6EjgT2LTZkDpQW7NI3lqv+PGYYtgd2q6bRCkvKkDoQpgTyD7qn8uiiQ56nthgeBHIPhruW/YqgRojCBTYdhkwuhELBPpxClH4E4iEiWBqcAuSiR3a7thwiBGorYruuuQ5jxpAaBI4I3i+mm87ZEluqnB4EmgTuK5qr6uFyl+5wigUCFU474mwypHYvbt+CQ+IIMgdS64sUcgsyr4oH/gg+Qx63itEiZ/6cCgRqBK431p+uxMYbfpfqBE4UfkNqm8bA3leio/YUZgS6H46zzt1WdAqAegTiFRZH+nwqrKojlqPKBEIUikd6u5b83nOym/YQXgSmI5anyt1+pC5w3gVKJX5sHnBmsd7MZlkuBa45/nhOZH7VHn/ifFYEwiECV9aADryKR2bXukAaEGIHWs+uxRpMGpReBLoY8lf+n/rMylequ84cOgSOI57LyvmutGJs/gVqNZ58TmhytP5YDqAiBHoQtj/ms9L5tphybPIFXiGmTFpkYp3/RMKlXmm+uesMppSezFY3Iu9uT9YYKgcPA2slethCbNoFRj2GhC5sTrFyp/qAfgT6IVZX1pvrBZ6McnjOBTINgjBKd+qkVhuyq44b5gQuG5azhtnO5MZpbgWifY7UqliGaXKYBnSmBRY1Vnf6hDrVMkvqfGII1gUuF86L8uDOWAagBgRiCKI36qfGyY6sIlDWBVoxrnAKTC6Rdqf2eI4FCiVWZ958CtG+gKZ5FgV2KZZoilhaTCqL+ofmBBJUNq+yj0cYOnAOj/4EFjAqe9aLgug+MDrANkQyHDIEAsObE/aYIpgWBB48Jovai28AWqwGlAIEJiw+d7KPKwxqfCqILgQ+GEJbzoNK1LakVnCKBKpIspf2Y0609qSyiOYFAi0KdGpzzqDCeE6EYgSGRJaUAn9+2I5cKpAyBEoIWj/ai07gBj/un9Ib3gfuE6qfLvQ6Z/qL6gQKFCpDqpMy9RJsdoieBMoY3lgmd4rAcqxWiGYEcjR2i/J/UuTSWD6IZgSSHKpf5oNW5H6gqnC+BK5IhphCR5qAYoQ2hDoETiReX95/StxiLDaAMgRCBEoj4ndaxG40ToBOBFYIWiP+d27AlqBikHIEciRmYBJ3grECgMpw+gT6UOKwWkOWfL5odnyCBI4Mjjgac4K1PqDagRYFMg0yQHpLtmxOVEKESgRaEGI/7oNa3P6UqozWBPYY/lxKa56wupxyiIoEpiy6cB5vhqRyiFKIXgRmPFqEAnt6yM50TohmBH48iov2f2LU7jB6iJoIsgS6HCp3jqDSSHKQjhS2BNIcJnuGuG5wdoSGBHo4Zngma4qkWkwahA4IGgQiI8KHPuUmQHp8ugTeIOpoHmdyoDJkHpAmCDYERjfKjz7sLqhuYFoEPlgir/5DJrSCGFqQXihaEFoEDo+K3JZccrByNGIYVgQyp7bYimgWjCIITgRyM8aHPug6lCqEIgQuNDZ70n9C4HqQjoiaBI4cemAqZ4agxpCGjJoEpiSiZCp7jsB2rEZ0VgReRFqX2ms+zL50eoCWBKosqngaZ26wukRugIIEjhiWTB5zlrQSrFp4XgRCTB6f+mdatG58WoR6BI4cklv+b1K8mmhOeGYEghCKR+5nVrASSEKANgQqGBZT6m9WyEoYQoRGIEoEQgfie0LEZlhajFoEZhRqTAJ7ZrxSYFKEVgRaIFJj9ntaxCpXZveCR9IECgda+6Lsom/OpCYEhhS2S76sBtyCU57H3gRGBGo/mtfu+GoPlsO+IBoETh9+y6LVEpv2jF4EshzOW+qMOry2T9qn4gxGBI4jvq+24XqQHmCmBRYtWlwCZBqtIjwShEIEogjeJ+6H3rxqO1q/lif6BEIbRseG1PpPyqQCCG4Euieyv88JksRqfN4FSi2KcFZ8asVKm9aEXgTeHTZXvp/q8MJYAqQSNGYQrgfmn8q5PoP+hFoEyhkSR96P6sh2X1LLii/yBEoLRtunEVZ4PoCmBQo5NnQSh/LA6ju6jAoQcgS2D6KTzsD2S4KoAhh+BNYrbrvK/aLYdnUCBXY5soxScDqxLnv6lEIEtgUGK9qf4ulqnEZswgU2KXpgKlg2cZqMYpS+BTYVikg+iCq9Hnv2gGIEyiT+W96EArmmZH541gU2DXYwVmfuaURM9vFzcTwI4G1jOfxkoheKn8IEMgx6Q26rktROD7LDjkfWFBoHjsdG4ZrEMoC6BSIVakAeiErdUoAGdIYE+hlCT+5sHph2G+qjvhgGBEoXyq+W3VJ7/niGBP4NVjPyeDqw0lfCjBIEagiaO7KL+rDqR/6cDghyBLYn4qfOyLojare+HCYEdhdav6LJRnPqaHIE3i0mZ8p3zrhqN1qzjhv+BEoXPsNm9X6IImiqBQpBMoACcBLJBmvCkCoEngTyL7aj/sxuMy7Xeif2BEYnEu9zIW7ACnSqBSYlcmf6fDrRprQqYO4FbinKXB50YuVK0BJosgUaMUJ//mgyqK4zxpPWBDoIhiumn3bNTngOXK4FLimCX+pj5qTyi96UMgSiDOJPzpQCuXZ0enjeBToVekRaaCZw4kPin/4QZgS2H8KbtrH/oOq5mrHjCfdY0qjC6I43grOiIAIESg9qv5rkqheGk8IEJgxiP2qfmsQmpB6QHgQyLEJv3o9y9GqMHpQiBEIYXlfaj2bsTogujCoEMkA+i+aDctwyOBqUDggeBDIn2ptvBJpEOpBKBGoIgjfug2rr2rAyiEIERlhGr85vQuR2eA6AEgQ2IFZTvn862BYcHoQWBCIIJivSg1LMtux6XJ4EtnC20BI3WoDCTEaMVgRyKIJz8odq2GJIIpgmGDoEShPWk1bouqg+fHIElkiik+ZzUtDCOFaIZgSCCJYgDod+zE6wRoROBFJISpvme0rU4qhScIoEtlS+s+ZfPsjOJFqIfhSWBKIYBnNepKqMioSeBKIolmw2b5KgZqSOfJYEhkhulDJjjqDOWHqQhgSWCJo0JoOKyLpwcoh+BJYglmgee4bIVkRmeGIEYjRmd/pvZsjWwJ6QrgS2OLKAQnuauLJ0YoR+BJYQnkQSe4a0ekhGlFYEYhBqQ/6LctCmlGZ4dgSGOIKIDl92qNqcWoyGBKI8rowCe3LQ8qByhJ4EuijCbBpvgqwafDZ8MgQuLCJ31nM+0PLogny+BNpY2rAaZ2K9SoyaeOoFBlkCvDpPhoyiLJJ4qgSmFJJAKlt6kKawkoDGBMZArogqX2qkZnhSfGoEbhxiV/JrWrx2fFqIZgRqIGJYDnt2xL58aoSOBKogtlwGb1qwVngigCIEPhxOX85/SuBGoGqQdgRqPFKQGnd6vC6ESnRSBEI0JoPua1rEktxSYG4EinCOz+5PRrBSd8aDygQKODqHbpcPIL6QgoyaBKIwlnw6e6q0UlAmiCoIQgRWK9qDXty2sGJskgSyLL5z/k9WqOaMYoCaBLoswnf+Z1KkniA6kEoQYgRyF/qPetA6TEKMRgRGHEJL8oN6zLJ05nj+BMZAgoB+R8J4SlAeiCYEOgxCP8aPSuzqsKpU7gUGQPaQIitChAqMOow2BC4MIkPqg1bIem+Cv9IMKgRWN3a/ysgGd2sXcn+uL+oHVx+TEHpHyuPWLBoEQhuS63r0qmvaoAYUYgSaM86n7r0Ku/6AcgTaGQpb7oA6rHJnpr+qK/4ERguSz6sJRnfiYHoE6hU+L9ZkEqCWY17HoiAKBFYfTtOm8VKIMnyqBQI5IogaiErNMmu6dFYEviD2W658ArUWS9aILgiWBN4nto+6qQZzwoguBJ4M8jOul+LM4le6kB4EigjWM7KX/r1ifA5kwgUeMT50CmxqvCYzBwciT4YP4gb3E08RNkQOgF4ExhEGO+6H+qiWN4aj2gRGBIo/cqeysQZzrpAqBKYI9iean+rhCmfeiDYEogzqL8KP4sTKY5aj4gReFKJPdrOa6f6tAqFeEbo58nzSkF6dGlvOdDIEogzuJ7Z/wqnexLZVLgWeHepAlkSKjVZoEmSiBQolUk/2ZB6pCkgSOMIFLmVCt95TxtkSo/qUdgTeIQ5r7pw62PZ/zqv6DGoEui+6t9rpRl/qWJYE4lDum9pgEqnW3FpRHh2eQf54VlCamKIfqquyJBIEZheGr1rJutyebUIduln+rHpsXrUOY86QMgyiBOorvpP+tf7UvqVOMaZ1rsyijKqs6kQOoDIQigTOG/qj6sUinBaMdgTOPN6H9pAC0TZsKpSGBN4w9nAGnB7VNrgyiJYE/iU6aBaQJtGGlGqA0gVCIZpQQoAGwM5XcpfiFE4Epgtym97RLkyGiJIExkTikE6L2rkyT/6AWgTCBQYn5oQOwR5kDpi2BS4lXmv6yD9h1xCSbV5dwqn+8HJwetVukBJwlgUCIUZP9ngSwebsdlUqBZJVxqxOVFK5lohOaMoFMjVyZCpoKrj+RDKATgSaBMowDnOqeQpLvnwuDKYFAheih8LEmiNGs6YgFgRuCz7Hjukmh+6IWgTCHPpX0o/+vIZPWtt6J+YELis+337ocmQWhC4ERjROg9p3isR+nFKcWgRuGH5cBo962JaIQnxmBIZMjp/6X4qoOsRahGoEYkxaoAJrZtByrEp8ZgR2THaf/md+wMaMToRuBIY4iof6c26w3mhajIIEohSuTAp7bsgKa+6PzgfeK+5nppM6+GpMDoQWCDIETiO+gzrcvnhijHoEjhyWWAp7cryasHpsmgSuPKqEFktmlBJEBqv6OAIQBge2qzcItriKfMYE1kTOkCpjgqh6ZEKQVgRqBG4z5odK3D6YLnRCBFowWn/Cax7cwqSGkKIEoiiWaDZ7mqyyvGqMbgR+MIJ4HnuStQ408pEyBSoFEiCeX+J82nBOkGoElgi2QAKDetD6XF6QghS2BOIcBnte1FJYKogeBC4UOkPah1rg1ojCjO4E8hjmVF5fppUqWFKEmgTOJOpv+m9isP6EcoimBNYM6kQOc2rAXiA2hDoESgxWN+p/WtjWqGqEfgSePK6IDnNq2IrMhoCeBIpMYqAuY4aosnguhD4EYiByX9p/WtSeXEqYYiB+BI4X8o9a5NJwaoh+BJYgplwSe3rM0hS+mL4QugSqEGZ/prhONBqIEhAiBCoT1ota1HaMfmCiBJZEcoQCNz6IEkfuj9IT3gfmE56XKvzmLG6MihCmBLYQIn+OsMKsfoiuBMIwvnwec3K9CrimjOoE+kzyoEZvlrjyeLaQ1gTmBO4sUmuilJ58SnReBG5QcqPmZ1K8KlQqgC4ENhw+U9Z/UtiiuCpkSgRuaHrHxlsq0FaYInwmBDo0RnvKe0bpBtCebN4E5mTOyCpLZqhKrBqADgQiPDKHto87ENoQkoSmCLIEthQ2c4Kcnjx+gJ4EqhSqTCJvirA6JFqYWhBWBEoYBo9y0GZQbpB6BGoUUkgee4K8pjy6iNIEwhimSGJrrpkOjJ6AvgTSLNJ8QmOqpQ58xoz6BQ4NBjRmY7KL4xwTFAqUAkf+B98zk4//BBsMGowaRBYH7yOreBboMwwqjCZAIgf7J69/8ywrDC6QMkAyB/Mnp3wPBCcIJogmQCIH8yOnd8sT8ufme+I/1ge292NEIygW8A6ECkP+B+MHh2BTEAL74ovSQ8IHxxeDjDcgKvwmiCZEHgf3D59P6ygO8A6EDkAGB9MDe1/a7/8H+o/2Q+4Hxx9viBLoNvgqhB5ADgf3C5NT3sBG6Gp4ejyGBALjjx/fIAMT/pv+R/4Hxytni/MQExASlA5EAgfLJ1eMDvhi/HaIgkSGBCMHr0xHCB78HogiQCIH5xOLcBMIKwAuiC5EKgfnE3Nb6vAu/DaIOkA6B+sPh2AbTFMIZoxqQG4H/wuHQM7oWtyGgKZArgQi1+8b/uQW4BJ4DjwKB9r3e0wq3G8AhpCORJYEJwOnPB7MPuRKfEo8SgQC65cwDvw/JE6gYlBuB+8rc3v/ADLoMoQyPCoH7vOHOAMgOvhGiE5AVgf6+5c4jrg++D6IRkROBAsHm1PrIFb0coB+QIoEDveXN/bQGugWhApABgfjA4NQHyBS+GKEYkRiBAcDl0vLHBbsGoAaPBYH1vd/RAbcNvhCiEZARgf6/484Ksw+7FKAVjxiB/73j0ffWAr7+of2Q+4Hyw9rZBbsLuwmgB48Fgfy/4dMRvBG6FJ8VjxaBArzlzAW0Er0VoRaQFoEDwebQ+u4LzgqrDJILgfXN1OH7w/e48Z/tjumB6b/W2/rlFckbpxuSG4H/yODYAMoOwhGlE5IUgf7F5doM1Au+DKENkA6B/sLm0+vB/rj7nviP9YHuvdfQ6Zcfvgmd9ovmgRDB6csSthW8G6EckB6BBLvox/uzDL4QoBSQFoH9wuLWELEkuSygL48ygRO48MT2ywW7BZ8FkASB9b/d0+vDA7sEoAKPAYHyvdrT6sQJuQ2fDY4Mgfi84ND7wAO+AaAAkP6B+b/r0fzEE8UYpRqSHIEFx/DbA8gGvQifCY8KgfvA69f14AzIDqgOkg6B/Mvo5ffaDMUQphGSE4H+xuneBcUSvBihGpAbgQS77M4FtxC7FqAZjxqBALzmz+HT/MH8pPuR+oHsxdzg98AHuwyhD48Pgfe+4NUHwhK6F6AajxyBAbrmzfO+F78joymRL4EHvu3P5MgLxQ2mDZINgffG2tr9zA+9FKEXjxiBAL3p0/bJBb4IogqQC4H0v9zV6soLwBSjGJEcgfnA4dj7whO9GaEbkByBBLvoyvvADb4TohaQGIH+vOTO/dISwRqjHpEggQC+5s4EyhK4G54hjyWBArbmyejBAbwAoACQ/oHyvt3V7rgWuyChJo8rgQa77M7wsQi+DKAOjw+B+sDk0v/GF8sfqiOUJYECyuLf6roOuxOgFo8YgQC969D5vhC7GaAdkCCBALnmzA/EC8ENoxGRE4H9wufW97UMwBCjEpATgf7B5tQCvxK/F6IakBuBAr/lzgC2EbkXnhmOG4EBuefMB8wTvBafF48XgQK+6NHutgG8AqEBkAGB877g0+y/CbwNoA6PDoH5v+TV7cEQuxmgH48jgf295dLutwu4EJ0TjhWB+7nhz/PEDcASoxSQFoH+v+XT6sgSwhykIpAmgQDB5tXxzxDEGKUdkiCB/cTh2+LG6r3hoduQ1YHcxdDk6cgFvgyhEJASgfW/5Nbzzwu+D6ISkBOB+b7f1uC7/7z9oPqP+IHvv9vT8bgSvhuiIZAmgQW88M/quAG8AqACjwGB8r7d0vi7FrwhoCaPKoEGuezI37EItw6dEY4Tgfi548z1zRC5GJ8ejiKB/rrk0d6u+tD7sPuX+4EHzxzWGar9w/el9ZLxgfDK4+gotArACqIKkQqB/sPr2T/LC8EMowyRC4H+xOzXNb0MvgyiDZENgf7C6tkswAbBBqMGkQaB+cTo3DW3AbsBoACQ/oHzvt/WPr0TvReiGJAYgQS96M8/xAW7BaAFjwSB9b3f1D63DL4MoguRCIH8weXYMLQCuwOgA5ACgfS939Q1sQW6BZ8EkAGB97zh0jGnAL4BowGRAIHxw9/eNq0CuQKfAY//gfK82tQrqQi6C58LkAuB+b3i1EC2C70MoQuRCoH8wObWL7L7uPqe+Y73gey829Q3sRLDGKUckiCBAsTq2lfPHLsooi6RMIELue3MRLgPwBWjF5EYgf/B5NhGvg69EKERkBGB/r/k1SyuDcEUoxeRGoH6w+HcMqYItwydDY8Ogfi64dIzsw25EZ8TjxSB/bvl0kq5F7whoSeQLIEGvOrRSbgNtw2dCo4Jgf245Mo9rxK6E54TjxOBArvmy0a5DboQnxKQE4H+uubOUsQTuhyfIZAlgQK45skspwa7BZ8DkAGB977h1UvCELsUnxaQFoEAveXTMq8EtwWdBY8Egfa54M8prP64/p39j/yB77zb0jWnEbcWnRiPGYEAt+bML64BuwSgBo8GgfK/29lExA+4FJ4WjxeB/7nlzke9ELgYnhyOH4EAuOXMVLUfvSahKJEqgQ+88ss1tQK8BJ8EjwSB8r/g1Rqm9Lvtn+qP5oHkwdLfSL8Lwg6kDpIMgfnF49xCwBDCE6UWkhaB/8Lo10PDCbkOnxGPE4H6uuPNLaIDuAKdAI//gfS83tJEuBC3FJ0WjheB/7jlzk2+F7kgnyOPJoEGtunGTLsQuR+fKI4ugf+749NGtxC7E6EUkBWB/7rlzk28DLoToBaPGIH8vOPQQrIHuAmeCo4Kgfe73tFOvw64Ep4SjhKB/bnjy/3DC74RoRSQF4EAvO3NCNMRvhWgF48XgQW878r+wBO+G6EgjyOBBrrwyfLPDMEOpA+RD4H/wOrQ9M4NvRShGJAbgf+7687zyRK6GZ8bjxyBA7fpwwXJFLkZnxuPHIECt+bD5d0BwACj/pD8gfHC3dbtwgy5Ep8UjxWB+7fgyfrND7wWoBqQHIH+uOPI7s8bvCihLpAzgQq268Pswga7B6AHjweB9LvezfPUEL4Zoh2QIIH/u+bMEMYMvQ+gEo8Vgfu+4dDtww66G58ijyaB+rbbyv69Fr4foiKQJIEGuenD9sIUvBuhH5AigQS468YcvCi+OKJDkUuBF7X0ve7UEsMbpSCRI4H+weLT+dQQuxmfH48jgf+35Mf3yAy6DZ8MjwqB+rnhzO/CEb0YoR2QIIEAuuTJ8skSwR6kJJEogQC94swGtg26FaAXjxmB+7nhygC0EL4YoR2QIIH/vOTQ8cQRvxeiGZAagQG658nuzw2/EqMVkBiB/b3j0AG1D7wXoRyQHoH+uuTKAcAqwTykRpFNgRe287r1uxW6IqApkC2BA7bkxPLHEb4WoRiQGoECvOjK48EBugGfAI7+gfG62c79tSW9MqE5kD6BE7bxwOTB/7wBoQGQAIHvvtnT7coOuhugIZAlgfu438n0vQ24D54Ojg6B/rbnxPW5FbwdoCCQIoEEuejE6NUGvgahBo8Fgfa+3tLw0Qu+D6ISkBKB+b7e0wjOELYVnBiOG4H8tePJAsYTvR2hIpAmgQG7487r2QTBBKMEkAKB88Db0+67B7oKoAuPDIH2uN/I78QXuR6eIY4kgQa26sPyyhK+GqIfkCGBALvjzOrKDbsSoBSPFYH9ueLJILsduSadK44ugQyz7r7h1AfBCaMKkAqB9cHe1OjBA7oEnwSPA4Hyu9nNDK8VuhieGY4ZgQW56MbsyAy7EKASjxOB+7nhyi2zArj/nvyO+oH3u+XSMscHvAigCo8Lgfu96tMhsQO8AqACjwGB+L7n0jnJCsELpQyRC4H9wurWN7sPwg+kD5EOgQLC7tNGvgS7BJ8DjwGB9L3d1EO5ELkTnhSOE4H/uOTKSboZviOiKZAugQe75847uQ+7E58VjxaB/7riySmvBboGngaOBIH1u93PKrAIugmfCY8Igfm74swrpgC6Ap8DjwOB8L3c1VvOF8MgpSSSJ4EDwePSJqn+uP6d/Y77ge271tMrqwa4BZ0FjgOB97rhzz21C7cLnAuOCoH7uOHKPr0FuwagBo8FgfW+3dhAtBq7JZ8rjy6BCrjrxlDWGLokoCuPL4EGtejCQ74RwRajGJAZgf/B49MuqwK2AJz9jvqB8rrc0U/IGrwkoCmPLIEKuOzHQ8AKuhKfF48Zgfm54Mk/ugy7D6AQjxCB/7vlzDa5D7sWoBmPG4EAuObIO7kNuhSfF48Ygf+65MtAtwi5C54Njw6B+LrfzES8D70UoRePGYH+u+PLT8wRuxqgIJAkgQC648tNxRS9H6ElkCiBBLrnyVjCGLggniOOJYEFtubIT8YUvBugH48igQO65MxOyQy8EKARjxGB+bzf0Dy0D74WoRqQHYEBvebMSMkQtRidHI4egf204MVBwQi1CpwLjQyB+Lbdxzy9ELwZoR+PIoECuujIR7MOuRSeF44Ygf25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+MINwRCkEpEUgf+/6c740w7BEaMTkRWBAcDt0QC7C8IOog+QEIH/wOvS9ckDuwSgBY8EgfO73M34ug67E6AVjxWB/7jlxQy6EL4WohmQHIECvOfL7sIKvA6hDpAPgfy758rwyQS7BqAHjweB9bzfzuTLAL0DoAOPA4Hwv9zT+b0BvAOhBI8EgfO+3dLoyg65FZ8YjxuB/bfiyfPIDL0ToBaPGYH7vODR6cICvgShBJADgfK/3NTxxh/EMKc6kkGBDLzqyPLHD7sVoBmPG4H+ueTJBrcLuA+eEI8Qgfu45Mnr0BG8GaEekCKB/7niy/LDDr4XohyQHoH8u+HM8NUSvh2jI5Emgf+65MjwyxPAH6MmkCmB/7zhy+vIDrkWnhmOHYH9t+PIBrMNuRSeF48Zgfy34cXwug+5FJ4XjhmB/7flyf/EFL4goyaRKoECuuTM89URvhyiI5Aogf+648zmxga8CKAJjwmB9rvdzwq1ELwZoR6QIIEAueLKALYNuxGgEo8Sgf655MkMyBG6Fp8XjhiBAbnmyP2yArkEngaOBoHzuNvJ8csTvx2jIpEkgf+8483iwwC6/5/9j/yB8LvazwqsILssoDCPNIEPtu/AELUNuhefGo8cgfu538r51BbAIKMikCOBArzky/HQHsMupTaRO4EIvebJ8MMFuwmhC5ALgfS6280Kuwy6EZ8SjxOB+7jhy/PHC7sVoBuPH4H5ueLL5tMNuxegHI8ggfq54M7xxxC7F6Abjx2B/7njyufOA7wEoQSQBIHyvtvU9bcXux+fIo8kgQW35cPuuh65LaA0jzmBC7Tpw+rKEboYnxuPHoEBuejH7M0Uvx6iI5AngQS86cr3vRu9JaEpkC2BC7juwxq3F7ohnyaPKoEHtuvC+rkgvSihLJAvgQ+38MAwxwO7AqADjwKB+b7q1iOyALv/oP+P/oH2vubSNsQMvQ+gEI8Rgf+87Mw3xAW6A54CjgGB+Lvm0Si2BbsFoAWQBIH5vejUKLwJwAyiD5AQgfy+6dJFwQq4DZ4Ojg6B+7niyS+x/rj/ngCO/4HuutnMRboQuhSfF44XgQG458dFwBS4G54gjiOBA7fnyC+wB7cKnQyODIH5t+HKObcGuAueDI4Mgfa63M4rrQW7B58HjweB9r3e0Ei8D7oTnxSPFIH/ueXLUsgZuyagLo80gQm36sZBtxO3Gp0djiCBAbXlxFPGFbcdnSGOI4EFtOnCQ8ESuxigG48dgQK56MY+vw+6FqAajxyB/7jhyFjWE7wYoBuPHIEBuubKProRvhmhHJAegQG65ctGxRG4GJ0bjh2BALXjxkW5DLYQnBKOFIH8tuLJZ9IouTaePY5DgRay8rs9vhC4FZ0XjhiB/7Xkxzq9FL4doiGQJIEEu+fLS8AQuROeE44SgQC45shAsxm5IJ4kjiaBCbbpwDu2BrkIngmOCoH3u9/PT78Uth2dIY4lgQO05sIxqwq5DJ4Njw2B+brfzkXAD7sVnxePGYH+uuPJOLYNuxKfFI8Wgf264c04sQa3CZ0LjguB9bnezUbAFLocoCGPJIECt+LHO7cJvA+gE48Wgfm8381Rzh63K50yjjiBDbLsvU/JFrceniKOJIEFtOi/Tb4UuhmfG48cgQW56cU9wAm7DJ8QjhKB+Lzf0R6p+bj4nveP9YHpu9TUP7gMvxCiEZARgfy/49NPxha9HaEhkCSBBrvpy0nJDbwVoBmQG4H8uuLMSrsNtxCdEY4Sgf6348VNxRi6IJ8kjyaBB7fqxFPGGrojniiPLIEKt+3DQ8APuhafGY8agf644chBtA66Ep8UjxSB/bnhyz+xCrwQoBOPFIH6vOHMQ7kIuwqfC48Kgfe83c1OwQu3DZ0NjQyB+rnhz/vBCr8Mog2QDoH/vfDK/c0PwBaiGJAagQO+79D4xBDBFaMZkRuBBL7xzOrjDcgOpw6TDoEAxuvZ9NUSxRilG5EegQTC7NT/yxK+FaEWjxaBBLztzQC9ErsXoBmQG4EDuurL3eUFywOpAJT/gfPK3d3nxQu4DZ4Ojw6B+rbix/PKFLwcoB+QIoECuObG8r0YviGiJZApgQm58MXgxAW+B6IGkAaB9b7g0PbKFLsdoSKQJoEFt+zG7MILvhGhFJAXgfu85MvfzwW/CqINkQ+B8r/b1Pa/Gr4goSKQI4ELue/C8c4SxxinG5IdgQHD5c7stCHFNqZCk0yBELzwwfXADrsSoBSPFoH9uObJ/rsRvBihHJAggQK36MjrzQu/DKMKkAeB+b7h0PPKF8IfpCGSJIEFvevK770SvRKgEY8QgQS57MP9rw+7Fp8ZjhqBALnqyu/ECrwMoQyPC4H6u+bL6MoOwBSjGJEagf++5c75uwy/E6MXkBqB/b3mzQqsLMM9pEaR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49gLvBCgEI8Pgfq7384mtgS6Bp8GjwaB+bvo0DC7Eb0UoBWPFoEFu+/JN8cMuBGeFI4XgQC37so3yQq+C6IMkAuB/r7r0UbdF74doSCQIoEJvPPLMrcLuw6gDo8Ngf265spKxhK4GJ4ajxuBArbnwjy7CLgKnQqOC4H5uePLOLMHuQmeCo4Jgfa53sw+xRC6Fp8ajxyB/7jjxzuyGLYjnSiOLIEIs+rAOasKuQqeCI8Ggfq8489FvRG7GqAekCGBArnnyTu5B7kNnhGPE4H3ut7MPb7/ugGfA48Dge281tJLxxi7H6AijyOBCLjpxDi3E7oYnxqOG4EEt+fFXLoquzugRY9NgRm0979QyhS+HKIgkCOBA73kzUW5ELoXnxuPHYEAuOHJP7QMtw2cCo0Hgfu44stPxxq9I6IokCuBCbrqxkm+ELwXoBqQHYEAu+bJRr4RvRqhIJAkgQG75ctJvRC3Fp0ZjhuB/rbjyVDRFLoeoCSPJ4EDt+fIVMgXuh+fIo4kgQe26sI6sQ67Ep8UjxaBALrozFDCELoXnxqPHIEAuuXKWtEnuTSfOo9AgRey97ZEuxO5Hp8jjyeBA7bnxUCzELsWoBqQHIECuujIO7QFtQWbBI0DgfW23slkvym1NZw7jT+BF6/2ujmxB7kLngyODIH4u9/QQ7wNuhigHZAggfu538pVxxK4F54ajhyBAbfmxjy9DbYRnBOOFIH8tePFKa4Du/6f+474gfW93tE4tQa6B58GjwWB9rvezjq0CroNng6PDoH5ud/MQbcWvh+hJZApgQS95s44sQW5BZ4DjgGB9rvfzj+8Erganh2PIIEDtebEQ70Ntw+cD40Pgfy448tEuhK8F6AYjxmBAbvmzC2vCLcKnAyODIH4t9/ITbMZtx6cII0hgQi068E8tAK6A54EjwOB8rzd0DSxAbUCnAKNAYHxt9jNQr4QvBagGo8dgf+648g5twm5DJ4Njg6B+bnfy/S/BL4FoQaQBoH5vurQ8c4GwQejCJAJgfvB69X3vge+B6EHjweB/L7t0PLRCsULpgqSCoH9xOvY8tQPyRCpD5MOgQDG5tbrxQW9BqEGkAaB9rzhzO3MELwUoBaQF4H/uebI7ckUwB6jIpEmgQK758vyvhO+GKEakByBBLrsyf7GC7sOnxCPEIH7uufN9L0PvRKhEpASgf+66Mnj5AHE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';
