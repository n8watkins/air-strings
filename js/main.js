// Wires the parts together: camera -> hands -> strings -> sound and picture.
import { KEYS, SCALES, ladder } from './music.js';
import { createStrings } from './strings.js';
import { createHandFilter } from './pinch.js';
import { createTracker } from './hands.js';
import { createSound, INSTRUMENTS } from './sound.js';
import { createStage } from './stage.js';
import { FINISHES } from './finishes.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const video = $('video');
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const store = (box, key, value) => {
  try { return value === undefined ? JSON.parse(box().getItem(key)) : box().setItem(key, JSON.stringify(value)); } catch { return null; }
};
const blend = (a, b, t) => a + (b - a) * t;
const local = () => localStorage;
const session = () => sessionStorage;

// ---- what the player has chosen, remembered in this browser ----
const choice = { instrument: 'guitar', key: 9, scale: 'minorPent', chords: false, keep: false, volume: 80 };
// What was saved may come from another version of this page, or be broken: take only what still makes sense.
const saved = store(local, 'air-strings') ?? {};
for (const name of Object.keys(choice)) if (typeof saved[name] === typeof choice[name]) choice[name] = saved[name];
if (!INSTRUMENTS.some((i) => i.id === choice.instrument)) choice.instrument = 'guitar';
if (!Object.hasOwn(SCALES, choice.scale)) choice.scale = 'minorPent';
if (!KEYS[choice.key]) choice.key = 9;

const sound = createSound();
const stage = createStage({ camera: $('camera'), ink: $('ink') });
const strings = createStrings();
const filter = createHandFilter();
const tracker = createTracker({ onHands, onStatus });

const view = { w: 1, h: 1, vw: 1280, vh: 720, mirror: true };
let scene = 'poster';
let hands = [];
let opts = {};

function apply() {
  const instrument = INSTRUMENTS.find((i) => i.id === choice.instrument);
  const { key, scale, chords, keep } = choice;
  opts = { key, scale, chords, keep, instrument, ladder: ladder({ key, scale, chords, low: instrument.low }), resting: false };
  sound.setVolume(choice.volume / 100);
  store(local, 'air-strings', choice);
}

function setInstrument(id, seconds = 0.5) {
  choice.instrument = id;
  apply();
  const paint = FINISHES[id];
  root.style.setProperty('--finish', paint.finish);
  root.style.setProperty('--deep', paint.deep);
  stage.setFinish(paint, seconds);
  const input = $('instruments').querySelector(`[value=${id}]`), label = input.closest('label');
  input.checked = true;
  if (scene === 'camera') coach.learn('switch');
  if (sound.loaded(id)) return;
  label.classList.add('waiting');
  const trouble = `${opts.instrument.name} didn’t load. Check your connection, then pick it again.`;
  sound.load(id)
    .then(() => { if ($('notice').textContent === trouble) say(QUIET); }, () => say(trouble, true))
    .finally(() => label.classList.remove('waiting'));
}

// ---- the two bands of controls ----
$('instruments').innerHTML = INSTRUMENTS.map((i) => `<label data-air><input type="radio" name="instrument" value="${i.id}"><span>${i.name}</span></label>`).join('');
$('key').innerHTML = KEYS.map((name, i) => `<option value="${i}">${name}</option>`).join('');
// What it feels like comes first: that says something to everybody, and a narrow box cuts off the end.
$('scale').innerHTML = Object.entries(SCALES).map(([id, s]) => `<option value="${id}">${s.feel[0].toUpperCase()}${s.feel.slice(1)} (${s.name.toLowerCase()})</option>`).join('');
$('key').value = choice.key;
$('scale').value = choice.scale;
$('keep').checked = choice.keep;
$('volume').value = choice.volume;
document.querySelector(`[name=lines][value=${choice.chords ? 'chords' : 'one'}]`).checked = true;

// A click rather than a change, so that one that didn't load can be picked again. Arrow keys send clicks, too.
$('instruments').addEventListener('click', (e) => { if (e.target.value) setInstrument(e.target.value); });
$('controls').addEventListener('input', () => {
  choice.key = +$('key').value;
  choice.scale = $('scale').value;
  choice.chords = document.querySelector('[name=lines]:checked').value === 'chords';
  choice.keep = $('keep').checked;
  choice.volume = +$('volume').value;
  apply();
});
$('controls').addEventListener('submit', (e) => e.preventDefault());
$('clear').addEventListener('click', () => play(strings.clear(performance.now())));
$('start').addEventListener('click', turnOn);
$('stop').addEventListener('click', () => turnOff());
$('full').hidden = !document.fullscreenEnabled;
$('full').addEventListener('click', () => {
  (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()).catch(() => { $('full').hidden = true; });
});
document.addEventListener('fullscreenchange', () => { $('full').textContent = document.fullscreenElement ? 'Leave full screen' : 'Full screen'; });

addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('claude-comment, claude-share, claude-people')) return; // somebody is typing there
  const instrument = INSTRUMENTS[(+e.key || e.code.replace('Digit', '')) - 1]; // on many keyboards the digits need Shift
  if (instrument) setInstrument(instrument.id);
  else if (e.key === 'Backspace') play(strings.removeLast(performance.now()));
});
// Browsers only allow sound after a click, a key, or a finger leaving the screen.
let allowed = false;
let missed = false; // whether that first finger has plucked the string in silence
for (const type of ['pointerdown', 'pointerup', 'keydown']) {
  addEventListener(type, (e) => {
    const awake = sound.unlock();
    if (type !== 'pointerup') missed = false;
    if (allowed || (type === 'pointerdown' && e.pointerType !== 'mouse')) return;
    allowed = true;
    if (missed) awake.then(() => pluck()); // or the first pull on a phone would seem broken
  }, true);
}

function play(events) {
  missed ||= events.some((event) => event.type === 'pluck');
  if (!document.hidden) for (const event of events) sound.play(event);
  $('clear').disabled = !strings.kept.length;
}

// ---- the poster: the same string, played by dragging its two hands ----
const ends = { a: { x: 0.44, y: 0 }, b: { x: 0.56, y: 0 } }; // x as a share of the width, y in px from the string's resting height
const grips = { a: $('gripA'), b: $('gripB') };
const drags = new Map(); // pointer id -> which end it holds, and where it grabbed
const fingers = new Map(); // pointer id -> {trail, landed, gone}: the points it has yet to pass, one a frame, to pluck with
let pose = { size: 100, y: 0, pull: 0.2 }; // palm size, the string's resting height, and how far from the middle the hands hold it
let arrived = 0; // the first frame that somebody saw: the page may have been opened in another tab
let moved = false; // whether the player has taken hold of a hand
let nudged = -1e4; // when an arrow key last moved one
let taps = 0;

function layPoster() {
  const { w } = view, h = $('poster').clientHeight, logo = document.querySelector('h1');
  const size = Math.max(42, Math.min(w * 0.095, h * 0.21));
  // On a wide window the hands hold the string out past both ends of the logo. On a narrow one they stay below it.
  const past = logo.offsetWidth / 2 + size * 0.2, isWide = w / 2 - past > size * 1.3;
  const drop = isWide ? Math.max(26, h * 0.092) : size * 1.36 + logo.offsetHeight * 0.2; // fingers reach up, and the tail of the g hangs down
  logo.style.marginBottom = `${drop + h * 0.06}px`;
  pose = { size, y: logo.getBoundingClientRect().bottom + drop, pull: isWide ? past / w : 0.22 };
  for (const grip of Object.values(grips)) grip.style.width = grip.style.height = `${size * 2.3}px`;
  if (moved) for (const end of ['a', 'b']) moveEnd(end, spot(end).x, spot(end).y); // the window may have lost the place where they were
}

const spot = (end) => ({ x: ends[end].x * view.w, y: pose.y + ends[end].y });

function moveEnd(end, x, y) {
  const margin = pose.size * 0.35;
  const low = end === 'a' ? margin : spot('a').x + margin;
  const high = end === 'a' ? spot('b').x - margin : view.w - margin;
  ends[end] = { x: Math.max(low, Math.min(high, x)) / view.w, y: Math.max(90, Math.min(view.h - 90, y)) - pose.y };
}

for (const [end, grip] of Object.entries(grips)) {
  grip.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    for (const [id, drag] of drags) if (drag.end === end) drags.delete(id); // the newest finger has it
    grip.setPointerCapture(e.pointerId);
    const at = spot(end);
    drags.set(e.pointerId, { end, dx: at.x - e.clientX, dy: at.y - e.clientY });
    fingers.delete(e.pointerId);
    moved = true;
  });
  grip.addEventListener('pointermove', (e) => {
    const drag = drags.get(e.pointerId);
    if (drag) moveEnd(end, e.clientX + drag.dx, e.clientY + drag.dy);
  });
  grip.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    const at = spot(end);
    moveEnd(end, at.x + step[0] * view.w * 0.02, at.y + step[1] * view.h * 0.02);
    nudged = performance.now();
    moved = true;
  });
  grip.addEventListener('click', (e) => { if (!e.detail) pluck(); }); // Space or Enter: a real click has a count
}
$('poster').addEventListener('click', (e) => pluck({ x: e.clientX, y: e.clientY }));

/** One stroke straight through the string, for those who tap it or press a key. */
function pluck(tap) {
  const a = spot('a'), b = spot('b'), length = Math.hypot(b.x - a.x, b.y - a.y), x = (b.x - a.x) / length, y = (b.y - a.y) / length;
  const along = tap ? (tap.x - a.x) * x + (tap.y - a.y) * y : length / 2;
  const beside = tap ? (tap.y - a.y) * x - (tap.x - a.x) * y : 0;
  const half = strings.live?.lines.at(-1).offset ?? 0, far = half + 0.02 * view.h; // a line slips off the finger a little later
  if (Math.abs(beside) > half + 0.35 * pose.size) return;
  const trail = [];
  for (let d = -half - 1; d < far; d += 0.2 * pose.size) trail.push({ x: a.x + along * x - d * y, y: a.y + along * y + d * x });
  trail.push({ x: a.x + along * x - far * y, y: a.y + along * y + far * x });
  fingers.set(`tap ${++taps}`, { trail, landed: false, gone: true });
}

addEventListener('pointerdown', (e) => {
  if (!drags.has(e.pointerId)) fingers.set(e.pointerId, { trail: [{ x: e.clientX, y: e.clientY }], landed: true, gone: false });
});
addEventListener('pointermove', (e) => {
  if (drags.has(e.pointerId)) return;
  const p = { x: e.clientX, y: e.clientY }, finger = fingers.get(e.pointerId);
  // Where it came down counts until a frame has seen it, or a quick flick would begin beyond the string.
  if (finger) finger.trail = finger.landed ? [finger.trail[0], p] : [p];
  else fingers.set(e.pointerId, { trail: [p], landed: false, gone: false });
});
const lift = (e) => { const finger = fingers.get(e.pointerId); if (finger) finger.gone = true; };
for (const type of ['pointerup', 'pointercancel']) {
  addEventListener(type, (e) => {
    drags.delete(e.pointerId);
    if (e.pointerType !== 'mouse') lift(e);
  });
}
root.addEventListener('pointerleave', lift);

function posterHands(now) {
  arrived ||= now;
  if (!moved) { // on arrival the hands pull the string open by themselves, and rest at the logo
    const t = calm.matches ? 1 : Math.min(1, Math.max(0, (now - arrived - 350) / 1500));
    const pull = blend(0.06, pose.pull, 1 - (1 - t) ** 3);
    ends.a = { x: 0.5 - pull, y: 0 };
    ends.b = { x: 0.5 + pull, y: 0 };
  }
  const at = (id, p, pinching) => ({ id, pinch: p, tip: p, thumb: p, pinching, gap: pinching ? 0 : 1, size: pose.size, points: [], coasting: false });
  const list = [at('a', spot('a'), true), at('b', spot('b'), true)];
  for (const [id, finger] of fingers) {
    list.push(at(`finger ${id}`, finger.trail[0], false));
    finger.landed = false;
    if (finger.trail.length > 1) finger.trail.shift();
    else if (finger.gone) fingers.delete(id);
  }
  for (const [end, grip] of Object.entries(grips)) {
    const p = spot(end), r = pose.size * 1.15, out = pose.size * (end === 'a' ? -0.75 : 0.75);
    grip.style.transform = `translate(${p.x + out - r}px, ${p.y - r}px)`;
  }
  return list;
}

// ---- the camera ----
let attempt = 0; // counts presses, so that a start which was called off meanwhile knows to stop
async function turnOn() {
  const button = $('start');
  if (button.getAttribute('aria-busy') === 'true') return; // a double click is one press
  const mine = ++attempt;
  button.setAttribute('aria-busy', 'true');
  say('Allow the camera when you are asked.');
  // claude.ai reloads the page once after the viewer allows the camera, and they have to press again.
  store(session, 'air-strings:asked', Date.now());
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotSupportedError');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    });
    video.srcObject = stream;
    stream.getVideoTracks()[0].addEventListener('ended', () => turnOff('The camera was switched off or unplugged.'));
    // Some cameras open and never send a picture.
    await Promise.race([video.play(), new Promise((done, fail) => setTimeout(fail, 10000, new DOMException('', 'TimeoutError')))]);
    store(session, 'air-strings:asked', 0);
    enter('camera');
    button.removeAttribute('aria-busy');
    await tracker.load();
    if (mine === attempt && scene === 'camera') tracker.start(video);
  } catch (error) {
    // While that reload is on its way the refusal is not real: do not flash an error.
    if (error.name === 'NotAllowedError' && window !== parent) await new Promise((done) => setTimeout(done, 1500));
    else store(session, 'air-strings:asked', 0);
    button.removeAttribute('aria-busy');
    if (mine !== attempt) return; // it was turned off meanwhile, or onStatus has told what went wrong
    letGoOfCamera();
    say(TROUBLE[error.name] || TROUBLE.Unknown, true);
  }
}

const TROUBLE = {
  // It may be that claude.ai's own question is still open, or was turned down.
  NotAllowedError: 'The camera isn’t allowed yet. If nothing asks for it, allow it in your browser’s address bar and press again. In the Claude phone app, open this page in a web browser instead.',
  NotFoundError: 'No camera found. Plug one in and press again, or drag the hands to play.',
  NotReadableError: 'Another app is using the camera. Close it and press again.',
  NotSupportedError: 'This browser can’t share a camera with this page. Try Chrome, Edge or Safari, or drag the hands to play.',
  Unknown: 'The camera didn’t start. Press again, or drag the hands to play.',
};

function letGoOfCamera() {
  video.srcObject?.getTracks().forEach((track) => track.stop());
  video.srcObject = null;
}

function turnOff(why) {
  if (scene !== 'camera') return;
  attempt++;
  tracker.stop();
  letGoOfCamera();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); // its button stays behind with the camera
  enter('poster');
  say(why || QUIET, !!why);
}

const QUIET = $('notice').textContent;
function say(text, trouble = false) {
  $('notice').textContent = text;
  $('notice').classList.toggle('trouble', trouble);
  if (scene === 'poster') layPoster(); // more lines or fewer move the logo
  else if (trouble) coach.interrupt(text);
}

let awake = null;
async function stayAwake() { // nobody touches the mouse while playing, so keep the screen from dimming
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (scene === 'camera') awake = lock;
    else lock.release();
  } catch { /* not offered here, or the battery is low: the screen just dims as usual */ }
}

function enter(next) {
  play(strings.clear(performance.now()));
  filter.reset();
  press([]);
  hands = [];
  scene = document.body.dataset.scene = next;
  if (next === 'camera') {
    coach.begin();
    stayAwake();
  } else {
    awake?.release();
    awake = null;
    coach.end();
    stage.setFrame(null);
    layPoster();
  }
}

let loading = 0;
function onStatus(status) {
  if (status.state === 'loading') loading = status.total ? status.done / status.total : 0;
  if (status.state === 'failed') turnOff(status.message); // it can also give up in the middle of playing
}

let synced = false;
function onHands(found) {
  if (scene !== 'camera') return void found.frame?.close();
  view.vw = video.videoWidth || view.vw;
  view.vh = video.videoHeight || view.vh;
  synced = found.synced;
  if (found.frame) stage.setFrame(found.frame);
  hands = filter.update({ raw: found.hands, now: found.now, view });
  const before = strings.live?.step;
  const events = strings.update({ hands, now: found.now, stage: view, opts });
  play(events);
  const { live } = strings;
  if (live && live.step === before && !(live.heldA && live.heldB) && events.some((e) => e.type === 'pluck')) coach.learn('pluck');
  press(hands);
  coach.watch(hands, found.now);
}

// ---- pressing buttons in the air: pinch one and let go, like a click ----
// It counts when the fingers open. While they are closed nobody can tell a press from half of a new string: two hands never
// close in the same instant, and people play right up against the buttons.
const airs = [...document.querySelectorAll('[data-air]')];
let pinches = new Map(); // hand id -> {pinching, button, x, y}: which button its pinch is on, and where it began

/** The button that a pinch is meant for. Close to it will do, because the camera sees hands badly at the edge of its picture. */
function airAt({ pinch: { x, y }, size }) {
  if (x < 0 || x > view.w) return null; // the camera may see further than the window shows
  let best = null, reach = 0.3 * size;
  for (const button of airs) {
    const { left, right, top, bottom } = button.getBoundingClientRect();
    const away = Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));
    if (away < reach) { best = button; reach = away; }
  }
  return best?.disabled ? null : best;
}

const holds = (hand) => [strings.live, ...strings.kept].some((str) => str && (str.heldA === hand.id || str.heldB === hand.id));

function press(list) {
  const was = pinches, near = new Set(), held = new Set();
  pinches = new Map();
  for (const hand of list) {
    const { pinching } = hand;
    let { pinching: before, button, x, y } = was.get(hand.id) ?? { pinching: true }; // a hand that arrives already pinching presses nothing
    if (!pinching) {
      (button?.control ?? button)?.click(); // not the label, which would take the keyboard's focus with it
      button = null;
      near.add(airAt(hand));
    } else if (!before) {
      button = airAt(hand);
      ({ x, y } = hand.pinch);
    }
    // It took hold of a string, or went elsewhere.
    if (button && (holds(hand) || Math.hypot(hand.pinch.x - x, hand.pinch.y - y) > 0.8 * hand.size)) button = null;
    hand.busy = !!button; // for the picture only: until it opens, it can still take hold of a string
    held.add(button);
    pinches.set(hand.id, { pinching, button, x, y });
  }
  for (const button of airs) {
    button.classList.toggle('near', near.has(button));
    button.classList.toggle('held', held.has(button));
  }
}

// ---- coaching: one short line at a time, and only what the player hasn't done yet ----
const coach = (() => {
  const SWITCH = 'Reach up, pinch an instrument’s name and let go to change it.';
  const known = { ...store(local, 'air-strings:known') };
  const hint = $('hint');
  let wanted = '', due = 0, until = 0, running = false;
  let looking = 0; // since when it has looked for a first hand; Infinity once there was one
  let first = null; // the live string as it began
  const show = (text) => { hint.hidden = !text; if (text && hint.textContent !== text) hint.textContent = text; };
  const learn = (skill) => { if (!known[skill]) { known[skill] = true; store(local, 'air-strings:known', known); } };

  /** What to say now, and how many ms the player gets to find out alone. */
  function advise(list, now) {
    const { live, kept } = strings;
    const held = live && live.heldA && live.heldB;
    if (live && live.id !== first?.id) first = { id: live.id, step: live.step, wide: live.width > 0.5 };
    if (live && Math.abs(live.step - first.step) >= 3) learn('pull');
    if (list.length) looking = Infinity;
    else if (now - looking > 12000) return ['Can’t see your hands yet. More light helps, and so does sitting back a little.', 0];
    else return ['Hold both hands up where the camera can see them.', kept.length || known.pluck ? 4000 : 700];
    if (!live && !kept.length) {
      if (list.length === 1) return ['Bring up your other hand too.', known.pluck ? 4000 : 1200];
      return ['Pinch thumb and index finger together on both hands.', known.pull ? 4000 : 300];
    }
    if (held && !known.pull) return [first.wide ? 'Now move your hands closer together.' : 'Now pull your hands apart.', 300];
    if (held && !known.pluck) return ['Open one hand, then swipe its index finger through the string.', 2500];
    if (live && !held && !known.pluck) return ['Swipe your free index finger through the string.', 400];
    if (known.pluck && !known.switch) return [SWITCH, 5000];
    return ['', 0];
  }

  return {
    learn,
    begin() { running = true; wanted = ''; until = 0; looking = performance.now(); },
    end() { running = false; show(''); },
    interrupt(text) { until = performance.now() + 5000; show(text); },
    watch(list, now) {
      if (now < until) return;
      hint.ariaLive = 'polite';
      const [text, patience] = advise(list, now);
      if (text !== wanted) {
        wanted = text;
        due = now + (hint.hidden || patience > 300 ? patience : 0); // whoever follows the hints gets the next one right away
      }
      show(now >= due ? text : '');
      if (text === SWITCH && now > due + 8000) learn('switch'); // nobody has to: once they have read it, it goes
    },
    tick(now) { // until the tracker runs there are no hands to watch
      if (!running || tracker.ready) return;
      looking = now;
      hint.ariaLive = 'off'; // a screen reader would read out every percent
      if (now >= until) show(`Getting the hand tracking ready, ${Math.round(loading * 100)}%`);
    },
  };
})();

// ---- every animation frame ----
let density = 0; // of the screen's pixels, when the page was last measured
const wave = new Float32Array(512);
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  if (devicePixelRatio !== density) resize(); // the window moved to a sharper or coarser screen: there is no event for that
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  if (scene === 'poster') {
    hands = posterHands(now);
    opts.resting = !drags.size && now - nudged > 400;
    play(strings.update({ hands, now, stage: view, opts }));
  } else {
    if (!tracker.ready || !synced) stage.setFrame(video);
    opts.resting = false;
    coach.tick(now);
  }
  strings.animate(dt);
  sound.wave(wave);
  stage.draw({ now, dt, scene, view, hands, strings, level: sound.level(), wave, rate: sound.rate(), reduced: calm.matches });
}

function resize() {
  if (!innerWidth || !innerHeight) return; // hidden: the page keeps the shape it had
  density = devicePixelRatio;
  const { w, h } = view;
  view.w = innerWidth;
  view.h = innerHeight;
  stage.resize(view.w, view.h, Math.min(2, density || 1));
  strings.rescale(view.w / w, view.h / h); // so that a string keeps its note when the window changes size
  if (scene === 'poster') layPoster();
}
addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sound.silence();
  else if (scene === 'camera') stayAwake(); // the browser drops the lock whenever the page is hidden
});

setInstrument(choice.instrument, 0);
resize();
document.fonts.ready.then(() => { if (scene === 'poster') layPoster(); });
if (Date.now() - store(session, 'air-strings:asked') < 300000) say('Almost there: press “Turn on the camera” once more.', true);
requestAnimationFrame(frame);

// Fetch the rest quietly once the page is up, so that the camera and the other instruments start at once.
if (!navigator.connection?.saveData) {
  setTimeout(async () => {
    tracker.load().catch(() => {}); // tried again, and reported, when the camera is turned on
    for (const { id } of INSTRUMENTS) {
      if (scene === 'camera') await tracker.load().catch(() => {}); // on a slow connection the hands come first
      await sound.load(id).catch(() => {});
    }
  }, 1200);
}

export { choice, sound, strings, tracker };
