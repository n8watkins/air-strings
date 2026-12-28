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
const choice = { instrument: 'guitar', key: 9, scale: 'minorPent', chords: false, keep: false, volume: 80, ...store(local, 'air-strings') };
if (!INSTRUMENTS.some((i) => i.id === choice.instrument)) choice.instrument = 'guitar';
if (!SCALES[choice.scale]) choice.scale = 'minorPent';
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
  const label = $('instruments').querySelector(`[value=${id}]`).closest('label');
  label.querySelector('input').checked = true;
  if (seconds) label.scrollIntoView({ inline: 'center', block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
  if (sound.loaded(id)) return;
  label.classList.add('waiting');
  sound.load(id)
    .catch(() => say(`${opts.instrument.name} didn't load. Check your connection, then pick it again.`, true))
    .finally(() => label.classList.remove('waiting'));
}

// ---- the two bands of controls ----
$('instruments').innerHTML = INSTRUMENTS.map((i) => `<label data-air><input type="radio" name="instrument" value="${i.id}"><span>${i.name}</span></label>`).join('');
$('key').innerHTML = KEYS.map((name, i) => `<option value="${i}">${name}</option>`).join('');
$('scale').innerHTML = Object.entries(SCALES).map(([id, s]) => `<option value="${id}">${s.name} (${s.feel})</option>`).join('');
$('key').value = choice.key;
$('scale').value = choice.scale;
$('keep').checked = choice.keep;
$('volume').value = choice.volume;
document.querySelector(`[name=lines][value=${choice.chords ? 'chords' : 'one'}]`).checked = true;

$('instruments').addEventListener('change', (e) => setInstrument(e.target.value));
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
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('select')) return;
  const instrument = INSTRUMENTS[e.key - 1];
  if (instrument) setInstrument(instrument.id);
  else if (e.key === 'Backspace') play(strings.removeLast(performance.now()));
});
// Browsers only allow sound after a click, a key, or a finger leaving the screen.
for (const type of ['pointerdown', 'pointerup', 'keydown']) addEventListener(type, () => sound.unlock(), true);

function play(events) {
  for (const event of events) sound.play(event);
  $('clear').disabled = !strings.kept.length;
}

// ---- the poster: the same string, played by dragging its two hands ----
const ends = { a: { x: 0.44, y: 0 }, b: { x: 0.56, y: 0 } }; // x as a share of the width, y in px from the string's resting height
const grips = { a: $('gripA'), b: $('gripB') };
const drags = new Map(); // pointer id -> which end it holds, and where it grabbed
const fingers = new Map(); // pointer id -> where it is, to pluck with
let pose = { size: 100, y: 0, pull: 0.2 }; // palm size, the string's resting height, and how far from the middle the hands hold it
let opened = performance.now();
let nudged = -1e4;

function layPoster() {
  const { w, h } = view, logo = document.querySelector('h1');
  const size = Math.max(48, Math.min(w * 0.095, h * 0.17, 150));
  // On a wide window the hands hold the string out past both ends of the logo. On a narrow one they stay below it.
  const past = logo.offsetWidth / 2 + size * 0.2, isWide = w / 2 - past > size * 1.3;
  const drop = isWide ? h * 0.075 : size * 1.36 + logo.offsetHeight * 0.2; // fingers reach up, and the tail of the g hangs down
  logo.style.marginBottom = `${drop + 34}px`;
  pose = { size, y: logo.getBoundingClientRect().bottom + drop, pull: isWide ? past / w : 0.22 };
  for (const grip of Object.values(grips)) grip.style.width = grip.style.height = `${size * 2.3}px`;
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
    grip.setPointerCapture(e.pointerId);
    const at = spot(end);
    drags.set(e.pointerId, { end, dx: at.x - e.clientX, dy: at.y - e.clientY });
    fingers.delete(e.pointerId);
    opened = -1e4;
  });
  grip.addEventListener('pointermove', (e) => {
    const drag = drags.get(e.pointerId);
    if (drag) moveEnd(end, e.clientX + drag.dx, e.clientY + drag.dy);
  });
  for (const type of ['pointerup', 'pointercancel']) grip.addEventListener(type, (e) => drags.delete(e.pointerId));
  grip.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    const at = spot(end);
    moveEnd(end, at.x + step[0] * view.w * 0.02, at.y + step[1] * view.h * 0.02);
    nudged = performance.now();
    opened = -1e4;
  });
}
addEventListener('pointermove', (e) => { if (!drags.has(e.pointerId)) fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); });
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, (e) => { if (e.pointerType !== 'mouse') fingers.delete(e.pointerId); });
root.addEventListener('pointerleave', (e) => fingers.delete(e.pointerId));

function posterHands(now) {
  // On arrival the hands pull the string open once, by themselves.
  const t = calm.matches ? 1 : Math.min(1, Math.max(0, (now - opened - 350) / 1500));
  if (opened > 0) {
    const pull = blend(0.06, pose.pull, 1 - (1 - t) ** 3);
    ends.a = { x: 0.5 - pull, y: 0 };
    ends.b = { x: 0.5 + pull, y: 0 };
    if (t === 1) opened = -1e4;
  }
  const at = (id, p, pinching) => ({ id, pinch: p, tip: p, thumb: p, pinching, gap: pinching ? 0 : 1, size: pose.size, points: [], coasting: false, busy: false });
  const list = [at('a', spot('a'), true), at('b', spot('b'), true)];
  for (const [id, p] of fingers) list.push(at(`finger ${id}`, p, false));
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
    await video.play();
    store(session, 'air-strings:asked', 0);
    enter('camera');
    button.removeAttribute('aria-busy');
    await tracker.load();
    if (mine === attempt && scene === 'camera') tracker.start(video);
  } catch (error) {
    // While that reload is on its way the refusal is not real: do not flash an error.
    if (error.name === 'NotAllowedError' && window !== parent) await new Promise((done) => setTimeout(done, 1500));
    button.removeAttribute('aria-busy');
    if (mine !== attempt) return; // it was turned off meanwhile, or onStatus has told what went wrong
    letGoOfCamera();
    say(TROUBLE[error.name] || TROUBLE.Unknown, true);
  }
}

const TROUBLE = {
  NotAllowedError: 'The camera is blocked here. Allow it in your browser’s address bar and press again. In the Claude phone app, open this page in a web browser instead.',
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
  enter('poster');
  say(why || QUIET, !!why);
}

const QUIET = $('notice').textContent;
function say(text, trouble = false) {
  $('notice').textContent = text;
  $('notice').classList.toggle('trouble', trouble);
  if (scene === 'camera') coach.interrupt(text);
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
  pressed.clear();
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
  press(hands);
  const before = strings.live?.step;
  const events = strings.update({ hands, now: found.now, stage: view, opts });
  play(events);
  const { live } = strings;
  if (live && live.step === before && !(live.heldA && live.heldB) && events.some((e) => e.type === 'pluck')) coach.learn('pluck');
  coach.watch(hands, found.now);
}

// ---- pressing buttons in the air: pinch one, as if picking it up ----
const pressed = new Map(); // hand id -> {pinching, busy} at the last frame
function press(list) {
  document.querySelectorAll('.near').forEach((el) => el.classList.remove('near'));
  for (const hand of list) {
    const before = pressed.get(hand.id) || { pinching: true, busy: false }; // a hand that arrives already pinching presses nothing
    const button = document.elementFromPoint(hand.pinch.x, hand.pinch.y)?.closest('[data-air]');
    let { busy } = before;
    if (!hand.pinching) {
      busy = false;
      button?.classList.add('near');
    } else if (!before.pinching && button) {
      busy = true;
      button.click();
      if (button.querySelector('[name=instrument]')) coach.learn('switch');
    }
    hand.busy = busy;
    pressed.set(hand.id, { pinching: hand.pinching, busy });
  }
}

// ---- coaching: one short line at a time, and only what the player hasn't done yet ----
const coach = (() => {
  const known = store(local, 'air-strings:known') || {};
  const hint = $('hint');
  let wanted = '', since = 0, until = 0, running = false;
  const show = (text) => { hint.hidden = !text; if (text && hint.textContent !== text) hint.textContent = text; };
  const learn = (skill) => { if (!known[skill]) { known[skill] = true; store(local, 'air-strings:known', known); } };

  function advise(list) {
    const { live } = strings;
    const held = live && live.heldA && live.heldB;
    if (live && live.step >= 4) learn('pull');
    if (!list.length) return ['Hold both hands up where the camera can see them.', strings.kept.length || known.pluck ? 4000 : 700];
    if (!live && !strings.kept.length) {
      return list.length === 1 ? ['Bring up your other hand too.', 1200] : ['Pinch thumb and finger together on both hands.', known.pull ? 4000 : 500];
    }
    if (held && !known.pull) return ['Now pull your hands apart.', 300];
    if (held && !known.pluck) return ['Open one hand, then swipe that finger through the string.', 2500];
    if (live && !held && !known.pluck) return ['Swipe your free finger through the string.', 0];
    if (known.pluck && !known.switch) return ['Reach up and pinch an instrument’s name to change it.', 5000];
    return ['', 0];
  }

  return {
    learn,
    begin() { running = true; wanted = ''; until = 0; },
    end() { running = false; show(''); },
    interrupt(text) { until = performance.now() + 5000; show(text); },
    watch(list, now) {
      if (now < until) return;
      const [text, patience] = advise(list);
      if (text !== wanted) { wanted = text; since = now; }
      show(now - since >= patience ? text : '');
    },
    tick(now) { // until the tracker runs there are no hands to watch
      if (running && now >= until && !tracker.ready) show(`Getting the hand tracking ready, ${Math.round(loading * 100)}%`);
    },
  };
})();

// ---- every animation frame ----
const wave = new Float32Array(512);
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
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
  stage.draw({ now, dt, scene, view, hands, strings, level: sound.level(), wave, reduced: calm.matches });
}

function resize() {
  const { w, h } = view;
  view.w = innerWidth;
  view.h = innerHeight;
  stage.resize(view.w, view.h, Math.min(2, devicePixelRatio || 1));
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
if (Date.now() - store(session, 'air-strings:asked') < 60000) say('Almost there: press “Turn on the camera” once more.', true);
requestAnimationFrame(frame);

// Fetch the rest quietly once the page is up, so that the camera and the other instruments start at once.
if (!navigator.connection?.saveData) {
  setTimeout(async () => {
    tracker.load().catch(() => {}); // tried again, and reported, when the camera is turned on
    for (const { id } of INSTRUMENTS) await sound.load(id).catch(() => {});
  }, 1200);
}

export { choice, sound, strings, tracker };
