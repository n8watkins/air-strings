// Turns raw detections into steady hands. Detections shake a little, vanish for a few frames, arrive in any order and
// sometimes show one hand twice. The hands that leave here keep their id, hold still when the person does, follow at once
// when they move, and are either pinching or not.
//
// Inside, lengths are in frame heights so that a wide picture is not measured as stretched, and thresholds are in palm sizes
// so that they mean the same for a hand near the camera and one across the room. A palm size is about 10 cm.

// Measured on 2001 photos: 95% of pinches have thumb and index tip closer than 0.27 palms, 99% of open hands are over 0.62.
const CLOSE = 0.36;
const OPEN = 0.52;

const COAST = 300;    // ms that a lost hand is kept
const NEWCOMER = 120; // the same for a hand seen only once, which is often not a hand at all
const HICCUP = 200;   // ms: a longer pause between two pictures counts as this much, as it was not the hand that got lost
const HIDDEN = 3000;  // ms that a hand which vanished behind the other one may still be there
const HANDS = 2;      // one player: whoever else walks past is left out

const PALM = [0, 5, 9, 13, 17];
const THUMB = 4, INDEX = 8;

/** A point of the picture (0..1 of the video, not mirrored) in stage pixels. The video covers the stage, centred. */
export function toStage(view, x, y) {
  const scale = Math.max(view.w / view.vw, view.h / view.vh);
  const right = view.mirror ? 0.5 - x : x - 0.5;
  return { x: view.w / 2 + right * view.vw * scale, y: view.h / 2 + (y - 0.5) * view.vh * scale };
}

export function createHandFilter() {
  let tracks = [], made = 0, last = -Infinity;

  return {
    update({ raw, now, view }) {
      now = Math.max(now, last + 1);
      if (now - last > 1000) tracks = []; // after a pause nobody can tell whose hands these are
      last = now;
      const aspect = view.vw / view.vh;
      for (const track of tracks) predict(track, now);
      const sights = apartOnly(raw.map((hand) => look(hand, aspect)), tracks);
      const pairs = pair(tracks, sights);
      const alone = tracks.length < HANDS;
      for (const track of tracks) {
        const sight = pairs.get(track);
        if (sight) {
          // Hands that overlap, or have just done so and one is still hidden, have their fingers mixed up now and then.
          track.crowded = tracks.some((other) => other !== track && near(track, other, 2.4)) || (alone && now < track.covers);
          follow(track, sight, now);
        } else drift(track, now);
      }
      const gone = tracks.filter((track) => track.lost > (track.sightings > 1 ? COAST : NEWCOMER));
      tracks = tracks.filter((track) => !gone.includes(track));
      if (gone.some((track) => track.crowded)) for (const track of tracks) track.covers = now + HIDDEN;
      const paired = new Set(pairs.values());
      for (const sight of sights) if (!paired.has(sight) && tracks.length < HANDS) tracks.push(meet(sight, now, made++));
      return tracks.filter((track) => track.sightings > 1).map((track) => present(track, view, aspect));
    },
    reset() { tracks = []; },
  };
}

/** Measures one detection. */
function look({ points, score }, aspect) {
  const at = new Float64Array(42);
  for (let k = 0; k < 21; k++) {
    at[2 * k] = points[3 * k] * aspect;
    at[2 * k + 1] = points[3 * k + 1];
  }
  const palm = Math.max(span(at, 0, 5), span(at, 0, 17), span(at, 0, 9), 1.25 * span(at, 5, 17), 1e-4);
  return { at, palm, ratio: span(at, THUMB, INDEX) / palm, score };
}

const span = (at, i, j) => Math.hypot(at[2 * i] - at[2 * j], at[2 * i + 1] - at[2 * j + 1]);
const gap = (a, b, k, by = [0, 0]) => Math.hypot(a[2 * k] + by[0] - b[2 * k], a[2 * k + 1] + by[1] - b[2 * k + 1]);
const median = (list) => Float64Array.from(list).sort()[list.length >> 1];

function centre(at) {
  let x = 0, y = 0;
  for (const k of PALM) { x += at[2 * k]; y += at[2 * k + 1]; }
  return [x / PALM.length, y / PALM.length];
}

/** Whether two palms are closer than so many palm sizes. With their pinches touching, hands are 2 apart. */
function near(a, b, limit) {
  const [x, y] = centre(a.at), [u, v] = centre(b.at);
  return Math.hypot(x - u, y - v) < limit * Math.max(a.palm, b.palm);
}

/** The typical move from one set of landmarks to another: the median, so that a finger moving on its own does not count. */
function shift(from, to) {
  return [0, 1].map((axis) => median(Array.from({ length: 21 }, (_, k) => to[2 * k + axis] - from[2 * k + axis])));
}

/** How far a detection is from where a hand should be by now, in palms, over all landmarks: this tells place and pose apart in one go. */
function distance(track, sight, by = track.ahead) {
  let sum = 0;
  for (let k = 0; k < 21; k++) sum += gap(track.at, sight.at, k, by);
  return sum / 21 / Math.max(track.palm, sight.palm);
}

/**
 * One hand is often found twice: a fast one once where it was, badly, and once where it is. The better sighting shows the
 * pose the hand had a moment ago, wherever it is now, and the engine is surer of it.
 */
function apartOnly(sights, tracks) {
  const doubt = (sight) => {
    const poses = tracks.filter((track) => distance(track, sight) < track.reach).map((track) => distance(track, sight, shift(track.at, sight.at)));
    return 1 - sight.score + Math.min(1, ...poses);
  };
  const kept = [];
  for (const { sight } of sights.map((sight) => ({ sight, doubt: doubt(sight) })).sort((a, b) => a.doubt - b.doubt)) {
    if (!kept.some((other) => near(sight, other, 0.9))) kept.push(sight);
  }
  return kept;
}

/** Which detection is which hand: the pairing with the least distance in total. Left and right labels flip, so they are no help. */
function pair(tracks, sights) {
  const STRANGER = 10;
  let best = Infinity, pairs = new Map();
  const choose = (i, cost, chosen) => {
    if (cost >= best) return;
    if (i === sights.length) { best = cost; pairs = chosen; return; }
    for (const track of tracks) {
      const d = chosen.has(track) ? Infinity : distance(track, sights[i]);
      if (d < track.reach) choose(i + 1, cost + d, new Map(chosen).set(track, sights[i]));
    }
    choose(i + 1, cost + STRANGER, chosen);
  };
  choose(0, 0, new Map());
  return pairs;
}

function meet(sight, now, n) {
  return {
    id: String.fromCharCode(97 + n % 26) + (n < 26 ? '' : Math.floor(n / 26)),
    at: sight.at, raw: sight.at, palm: sight.palm, size: sight.palm, ratio: sight.ratio,
    v: [0, 0], ahead: [0, 0], reach: 0,
    point: [0, 1].map((i) => (sight.at[2 * THUMB + i] + sight.at[2 * INDEX + i]) / 2),
    noise: new Float64Array(21).fill(0.015), sightings: 1, seen: now, moved: now, lost: 0, crowded: false, covers: 0,
    pinching: false, doubt: 0, together: now, tight: 1, hand: null,
  };
}

/** Where a hand should be by now: it carries on for a moment at the speed it had, slowing down. */
function predict(track, now) {
  const FADE = 0.09;
  const fade = Math.exp(-(now - track.moved) / 1000 / FADE);
  track.ahead = track.v.map((v) => v * FADE * (1 - fade));
  track.fade = fade;
  track.reach = 1 + 0.012 * (now - track.seen);
}

/** Nobody saw this hand: let it glide to a stop. */
function drift(track, now) {
  track.at = track.at.map((value, i) => value + track.ahead[i & 1]);
  track.point = track.point.map((value, i) => value + track.ahead[i]);
  track.v = track.v.map((v) => v * track.fade);
  track.lost += Math.min(HICCUP, now - track.moved);
  track.together += now - track.moved; // nobody saw the fingers apart in this time, either
  track.moved = now;
}

/**
 * A One Euro filter: the faster something moves, the less it is smoothed. The speed of one shaky landmark is mostly noise,
 * so the hand's own speed is taken from all 21, and a landmark is followed on its own only when it leaves its usual shake.
 */
function follow(track, sight, now) {
  const { at, palm } = sight;
  const REST = 0.4;  // Hz: how strongly a still hand is smoothed
  const EAGER = 8;   // Hz more for every palm per second
  const dt = (now - track.moved) / 1000, since = (now - track.seen) / 1000;

  const moving = Math.max(0, Math.hypot(...shift(track.at, at)) / palm - 1.2 * median(track.noise));
  const next = new Float64Array(42);
  for (let k = 0; k < 21; k++) {
    const speed = Math.max(moving, gap(track.at, at, k) / palm - 4 * track.noise[k]) / dt;
    const blend = 1 / (1 + 1 / (2 * Math.PI * dt * (REST + EAGER * speed)));
    for (const i of [2 * k, 2 * k + 1]) next[i] = track.at[i] + (at[i] - track.at[i]) * blend;
  }

  const step = shift(track.raw, at);
  if (!moving) { // the time to learn how much each landmark shakes with this camera and this light
    for (let k = 0; k < 21; k++) {
      const shake = gap(track.raw, at, k, step) / palm / 1.77;
      if (shake < 4 * track.noise[k]) track.noise[k] += (Math.min(0.1, Math.max(0.004, shake)) - track.noise[k]) * Math.min(1, dt / 0.5);
    }
  }
  track.v = track.v.map((v, i) => v + ((moving ? step[i] / since : 0) - v) * 0.8);

  hold(track, next, sight.ratio, dt);
  Object.assign(track, { at: next, raw: at, palm, seen: now, moved: now, lost: 0 });
  track.sightings++;
  track.size += (palm - track.size) * (1 - Math.exp(-dt / 0.3));
  judge(track, sight, now, dt);
}

/**
 * The pinch point is midway between the fingertips. But fingers never part evenly, and a string's end must stay where it was
 * let go. So from the first sign of opening the point moves with the palm or with that middle, whichever moves less, and
 * finds its way back to the middle afterwards.
 */
function hold(track, next, ratio, dt) {
  const [before, after] = [track.at, next].map((at) => [0, 1].map((i) => (at[2 * THUMB + i] + at[2 * INDEX + i]) / 2));
  if (track.pinching && ratio > track.tight + 0.12) {
    const from = centre(track.at), carried = centre(next).map((p, i) => p - from[i]), slid = after.map((p, i) => p - before[i]);
    const move = Math.hypot(...carried) < Math.hypot(...slid) ? carried : slid;
    track.point = track.point.map((p, i) => p + move[i]);
  } else {
    const settle = Math.exp(-dt / 0.07 - 3 * Math.hypot(after[0] - before[0], after[1] - before[1]) / track.palm);
    track.point = track.point.map((p, i) => after[i] + (p - before[i]) * settle);
  }
}

/** Whether the index finger is stretched out to point at something. */
function pointing({ at, palm }) {
  const reach = span(at, 5, INDEX);
  return reach > 0.65 * palm && reach > 0.985 * (span(at, 5, 6) + span(at, 6, 7) + span(at, 7, INDEX));
}

/** Decides whether the fingers are pinching. */
function judge(track, { ratio, score }, now, dt) {
  // A hand that gets this far from one frame to the next is blurred, or half outside of where the tracker looks for it.
  const fast = Math.hypot(...track.v) * dt > 0.2 * track.palm;
  // The firmer a pinch was, the less it takes to let go. The shakier the picture, the more it takes, or fingers held halfway
  // would flicker.
  const open = Math.min(OPEN, track.tight + 0.28) + Math.min(0.1, track.noise[THUMB] + track.noise[INDEX]);
  if (ratio <= open) track.together = now;
  // The thumb of a pointing hand may lie along the finger. That is no pinch unless the tips touch.
  const close = pointing(track) ? 0.1 : CLOSE;

  // Counts the frames in a row that speak against what we believe, from the first sign. When the tracker can hardly tell a left
  // hand from a right one, it often has the fingers wrong as well: such a frame counts half.
  const doubted = track.pinching ? ratio > track.tight + 0.12 : ratio < close;
  track.doubt = doubted ? track.doubt + (score < 0.8 ? 0.5 : 1) : 0;
  if (track.pinching) {
    // Fast fingers are blurred and seem apart for a moment, and those of overlapping hands for up to a third of a second.
    const patience = track.crowded ? 350 : fast ? 90 : 0; // ms
    if (ratio > open && track.doubt >= 2 && now - track.together >= patience) { track.pinching = false; track.doubt = 0; }
  } else if (track.doubt >= 2 || (track.doubt >= 1 && track.ratio < 0.8 && track.ratio - ratio < 9 * dt && !fast)) {
    // Fingers that were already closing, no quicker than fingers can, count at once. A pinch out of nowhere has to be seen twice.
    track.pinching = true;
    track.doubt = 0;
    track.tight = CLOSE;
  }
  track.tight += (Math.max(0.13, ratio) - track.tight) * Math.min(1, dt / (ratio < track.tight ? 0.05 : 2));
  track.ratio = ratio;
}

/** The hand as the rest of the page sees it. */
function present(track, view, aspect) {
  const points = Array.from({ length: 21 }, (_, k) => toStage(view, track.at[2 * k] / aspect, track.at[2 * k + 1]));
  const thumb = points[THUMB], tip = points[INDEX];
  const size = track.size * view.vh * Math.max(view.w / view.vw, view.h / view.vh);
  const busy = !!track.hand?.busy && track.pinching;
  track.hand = {
    id: track.id,
    pinch: toStage(view, track.point[0] / aspect, track.point[1]),
    tip, thumb,
    pinching: track.pinching,
    gap: Math.min(1, Math.max(0, (Math.hypot(tip.x - thumb.x, tip.y - thumb.y) / size - 0.15) / 0.45)),
    size, points,
    coasting: track.lost > 0,
    busy,
  };
  return track.hand;
}
