// Finds hands in the camera picture: downloads the tracker, starts it wherever this browser runs it best, and gives it the
// newest picture each time it is free.

// Both files are named after what is in them and never change, so any copy the browser still has will do. The sizes are for
// the progress bar, and to notice a download that was cut short.
const WASM = { url: new URL('../vendor/mediapipe/vision_wasm_module_internal.wasm', import.meta.url), size: 11153641 };
const MODEL = { url: new URL('../vendor/mediapipe/hand-model.json', import.meta.url), size: 10425536 };

// Best first. In a worker the page stays smooth while the tracker thinks. The graphics chip is usually several times faster.
const MODES = [['worker', 'GPU'], ['worker', 'CPU'], ['page', 'GPU'], ['page', 'CPU']];

// What the player reads when it does not work out.
const TROUBLE = {
  download: 'The hand tracking didn’t download. Check your connection and try again.',
  graphics: 'Hand tracking needs your browser’s graphics acceleration, which is off here. Turn it on in the browser’s settings, then open this page again.',
  engine: 'This browser can’t run the hand tracking.',
};

const SPARE = 12;    // ms a picture: an engine this fast has the time to search more thoroughly
const SLOW = 60;     // ms a picture: a graphics chip slower than this may lose to the processor
const LATE = 45;     // ms: when finding hands takes longer than this, showing the picture they were found in feels behind
const PATIENCE = 10; // seconds to wait for a new engine, which has to prepare its programs for this graphics chip first
const BEAT = 250;    // ms between looks at whether pictures still come in
const QUIET = 3;     // such looks without news before we say that there are no hands

export function createTracker({ onHands = () => {}, onStatus = () => {} } = {}) {
  let engine = null, loading = null, files = null;
  // What is left to try, best first; whether the graphics chip has been measured against the processor; whether an engine of
  // the mode we are in has broken down before.
  let modes, compared, broke;
  let video = null, turn = 0, ticket = 0, pulse = 0;
  let busy = false, waiting = null, shown = -1, quiet = 0, synced = false;

  // ---- starting ----
  function fromTheTop() {
    modes = [...MODES];
    compared = broke = false;
  }
  fromTheTop();

  function load() {
    loading ??= begin().catch((cause) => {
      loading = null;
      fromTheTop();
      const message = TROUBLE[cause.trouble] ?? TROUBLE.engine;
      onStatus({ state: 'failed', message });
      throw new Error(message, { cause });
    });
    loading.catch(() => {}); // whoever calls load() early may leave the reporting to onStatus
    return loading;
  }

  async function begin() {
    const graphics = lookUpGraphics();
    if (!graphics) throw Object.assign(new Error('no WebGL 2'), { trouble: 'graphics' }); // the engine takes in pictures through it, in every mode
    if (!compared && graphics === 'imitated') processorFirst();
    const total = WASM.size + MODEL.size, done = new Map();
    let over = false; // when one file fails, the other goes on into the browser's cache, but the progress bar must not come back
    const report = (file, bytes) => {
      if (over) return;
      done.set(file, bytes);
      onStatus({ state: 'loading', done: [...done.values()].reduce((a, b) => a + b, 0), total });
    };
    const parts = files || Promise.all([
      download(WASM, report).then((bytes) => WebAssembly.compile(bytes)),
      download(MODEL, report),
    ]).then(([wasm, model]) => files = { wasm, model });
    try { engine = await choose(parts); } finally { over = true; }
    synced = engine.trip < LATE;
    onStatus({ state: 'ready' });
  }

  /** Goes down the list until an engine works. */
  async function choose(parts) {
    let blind = null, error;
    while (modes.length) {
      const [where, delegate] = modes[0];
      let candidate = null;
      try {
        candidate = await open(where, delegate, parts, lose);
        await tryOut(candidate);
        if (candidate.sees) {
          const best = candidate.average > SLOW ? await compare(candidate) : candidate;
          if (best !== candidate) candidate.close();
          return best;
        }
        // It runs, but missed two hands right in front of it. Good enough only if nothing better turns up.
        if (blind) candidate.close(); else blind = candidate;
      } catch (reason) {
        error = reason;
        candidate?.close();
      }
      modes.shift();
    }
    if (!blind) throw error;
    modes = [[blind.where, blind.delegate]];
    return blind;
  }

  function processorFirst() {
    compared = true;
    modes.sort((a, b) => (b[1] === 'CPU') - (a[1] === 'CPU'));
  }

  /** Some graphics chips work, but slower than the processor would. Measures the two against each other, once, and gives the faster. */
  async function compare(slow) {
    if (compared || slow.delegate === 'CPU') return slow;
    compared = true;
    let rival = null;
    try {
      rival = await open(slow.where, 'CPU', files, lose);
      await tryOut(rival);
    } catch { /* then the slow one it is */ }
    if (!rival?.sees || rival.average > slow.average) {
      rival?.close();
      return slow;
    }
    processorFirst();
    return rival;
  }

  // ---- one picture ----
  async function process(bitmap, ms = performance.now()) {
    if (!engine) await load();
    return look(bitmap, ms);
  }

  async function look(bitmap, ms) {
    const mine = engine, from = performance.now();
    try {
      const found = await within(3, mine.detect(bitmap, ms));
      mine.looks++;
      mine.average += (found.ms - mine.average) * 0.1;
      mine.trip += (performance.now() - from - mine.trip) * 0.1;
      return found;
    } catch (error) {
      bitmap.close(); // does nothing if a worker has it
      lose(mine);
      throw error;
    }
  }

  /**
   * An engine stopped working. One that had been seeing real pictures gets a second chance, as graphics chips are reset now
   * and then. If the next one of its kind breaks down soon as well, we try something else.
   */
  function lose(dead) {
    if (dead !== engine) return;
    engine = null;
    dead.close();
    if (dead.looks < (broke ? 100 : 5)) { modes.shift(); broke = false; } else broke = true;
    if (!modes.length) fromTheTop();
    loading = null;
    load();
  }

  // ---- the camera ----
  function start(next) {
    stop();
    video = next;
    quiet = 0;
    pulse = setInterval(beat, BEAT);
    watch();
  }

  function stop() {
    turn++; // whatever is still on its way for the old turn is ignored
    clearInterval(pulse);
    if (video?.cancelVideoFrameCallback) video.cancelVideoFrameCallback(ticket);
    else cancelAnimationFrame(ticket);
    video = waiting = null;
  }

  function watch() {
    const mine = turn;
    const arrived = (now, frame) => {
      if (mine !== turn) return;
      watch();
      if (!frame && video.currentTime === shown) return; // without frame callbacks this may be a picture we already had
      shown = video.currentTime;
      const taken = frame?.captureTime;
      waiting = taken > now - 1000 && taken <= now ? taken : now;
      if (!busy) next();
    };
    ticket = video.requestVideoFrameCallback ? video.requestVideoFrameCallback(arrived) : requestAnimationFrame((now) => arrived(now));
  }

  /** Finds the hands in the picture the camera shows now. There is never a queue: pictures that come in meanwhile are skipped. */
  async function next() {
    if (!engine || !video.videoWidth) return;
    const mine = turn, now = waiting;
    waiting = null;
    busy = true;
    let found = null;
    try {
      const picture = await within(2, createImageBitmap(video), (late) => late.close());
      if (engine) found = await look(picture, now); else picture.close();
    } catch { /* no picture or no engine: beat() tells the page if this lasts */ }
    busy = false;
    if (!found) return;
    if (mine !== turn) return void found.frame.close();
    synced = engine?.trip < (synced ? LATE : LATE * 0.85);
    tell(found.hands, now, found.frame);
    // The newest picture may have come in just before. In the page, though, taking it at once would leave no time for anything else.
    if (waiting !== null && mine === turn && engine?.where === 'worker') next();
    if (engine?.looks === 60 && engine.average > SLOW) reconsider();
  }

  /** The chip was fast enough at first, but is not now that it also draws the page and the camera is on. */
  async function reconsider() {
    const slow = engine, better = await compare(slow);
    if (better === slow) return;
    if (engine === slow) engine = better; else better.close();
    slow.close();
  }

  function tell(hands, now, frame) {
    quiet = 0;
    if (!synced) { frame?.close(); frame = null; }
    onHands({ hands, now, frame, synced });
  }

  /**
   * When pictures stop coming, because the page is hidden, the camera is gone or the engine restarts, no hand may stay frozen.
   * Counting beats rather than time forgives a page that was too busy itself: then the news is only late.
   */
  function beat() {
    if (video.srcObject && video.paused && !document.hidden) video.play().catch(() => {});
    if (++quiet < QUIET) return;
    synced = false;
    tell([], performance.now(), null);
  }

  return {
    load, start, stop, process,
    get ready() { return !!engine; },
    get info() { return engine && { where: engine.where, delegate: engine.delegate, average: engine.average, trip: engine.trip }; },
  };
}

// ---- engines ----
/** Starts an engine in a worker or in the page. onDeath is called when it breaks down by itself. */
async function open(where, delegate, parts, onDeath) {
  const engine = { where, delegate, average: 0, trip: 0, looks: 0, sees: false };
  if (where === 'page') {
    const start = { ...await parts, delegate };
    const { createEngine } = await import('./hand-worker.js');
    const inner = await within(PATIENCE, createEngine(start, () => onDeath(engine)));
    engine.detect = async (frame, ms) => {
      const from = performance.now(), hands = inner.detect(frame, ms);
      return { hands, ms: performance.now() - from, frame };
    };
    engine.keen = () => inner.keen();
    engine.close = () => inner.close();
    return engine;
  }

  const worker = new Worker(new URL('./hand-worker.js', import.meta.url), { type: 'module' }); // loads its own code while the big files are still on their way
  const asked = new Map();
  let count = 0, broken = null;
  const ask = (message, transfer) => new Promise((resolve, reject) => {
    if (broken) return reject(broken);
    asked.set(++count, { resolve, reject });
    worker.postMessage({ ...message, id: count }, transfer);
  });
  const end = (reason) => {
    broken = new Error(reason);
    worker.terminate();
    for (const { reject } of asked.values()) reject(broken);
    asked.clear();
  };
  const die = (reason) => { end(reason); onDeath(engine); };
  worker.onerror = (event) => { event.preventDefault(); die(event.message || 'the worker did not start'); };
  worker.onmessage = ({ data }) => {
    if (data.lost) return die('the graphics chip was reset');
    const answer = asked.get(data.id);
    asked.delete(data.id);
    if (data.error) answer?.reject(new Error(data.error)); else answer?.resolve(data);
  };
  engine.detect = (frame, ms) => ask({ frame, ms }, [frame]);
  engine.keen = () => ask({ keen: true });
  engine.close = () => end('closed');
  try {
    await within(PATIENCE, ask({ start: { ...await parts, delegate } }));
  } catch (error) {
    engine.close();
    throw error;
  }
  return engine;
}

/** Shows a new engine a drawing of two hands. That warms it up, proves that it can see, and gives its speed. */
async function tryOut(engine, keen = false) {
  const picture = drawHands(), looks = [];
  let hands, spent = 0;
  for (let i = 0; i < 3 || (i < 8 && spent < 5 * SLOW); i++) {
    const bitmap = await createImageBitmap(picture), from = performance.now();
    const found = await within(i ? 5 : PATIENCE, engine.detect(bitmap, 1 + i * 33));
    const trip = performance.now() - from;
    found.frame.close();
    hands = found.hands;
    if (i < 2) continue; // the first ones are always slow
    looks.push({ ms: found.ms, trip });
    spent += trip;
  }
  const { ms, trip } = looks.sort((a, b) => a.ms - b.ms)[looks.length >> 1];
  Object.assign(engine, { average: ms, trip, sees: hands.length >= 2 });
  if (keen || ms > SPARE) return;
  await engine.keen();
  await tryOut(engine, true);
}

/**
 * Gives up on an answer after some seconds, not counting those in which the page is hidden and everything runs slowly.
 * discard gets an answer that comes after all.
 */
function within(seconds, promise, discard = () => {}) {
  return new Promise((resolve, reject) => {
    let left = seconds * 4;
    const clock = setInterval(() => {
      if (document.hidden || --left > 0) return;
      clearInterval(clock);
      reject(new Error('no answer'));
      promise.then(discard, () => {});
    }, 250);
    promise.then(resolve, reject).finally(() => clearInterval(clock));
  });
}

/**
 * 'chip', 'imitated' or null. A computer without a usable graphics chip may have the processor play its part, which is far
 * slower than asking the processor directly. Some browsers rather have no graphics at all then.
 */
function lookUpGraphics() {
  const open = (options) => document.createElement('canvas').getContext('webgl2', options);
  const quick = open({ failIfMajorPerformanceCaveat: true }), gl = quick ?? open();
  if (!gl) return null;
  const named = gl.getExtension('WEBGL_debug_renderer_info');
  const name = gl.getParameter(named ? named.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return quick && !/swiftshader|llvmpipe|basic render/i.test(name) ? 'chip' : 'imitated';
}

async function download({ url, size }, report) {
  // A broken copy in the browser's cache must not lock anyone out for good, so the second try goes past it.
  for (const cache of ['force-cache', 'reload']) {
    try {
      const response = await fetch(url, { cache });
      if (!response.ok) throw new Error(`${response.status} ${url}`);
      const bytes = new Uint8Array(size), reader = response.body.getReader();
      let at = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes.set(value, at);
        at += value.length;
        report(url, at);
      }
      if (at !== size) throw new Error(`${url} was cut short`);
      return bytes;
    } catch (error) {
      if (cache === 'reload') throw Object.assign(error, { trouble: 'download' });
    }
  }
}

/** Two open hands, shaded just enough to be taken for real ones. */
function drawHands() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 240 });
  const g = canvas.getContext('2d');
  g.fillStyle = '#e8e6e2';
  g.fillRect(0, 0, 320, 240);
  g.lineCap = g.lineJoin = 'round';
  const line = (points, width, colour, fill) => {
    g.beginPath();
    for (const [x, y] of points) g.lineTo(x, y);
    if (fill) { g.closePath(); g.fillStyle = colour; g.fill(); }
    g.lineWidth = width;
    g.strokeStyle = colour;
    g.stroke();
  };
  const round = (points, width, fill) => {
    for (let i = 0; i < 8; i++) {
      const t = Math.sqrt(i / 7);
      line(points, width * (1 - 0.11 * i), `rgb(${96 + 130 * t}, ${58 + 114 * t}, ${40 + 98 * t})`, fill);
    }
  };
  const fingers = [
    [[0.3, -0.18], [0.52, -0.42], [0.68, -0.66], [0.82, -0.86]],
    [[0.28, -0.98], [0.36, -1.36], [0.4, -1.6], [0.43, -1.82]],
    [[0.03, -1.02], [0.04, -1.46], [0.05, -1.74], [0.05, -1.98]],
    [[-0.19, -0.96], [-0.25, -1.36], [-0.29, -1.62], [-0.32, -1.84]],
    [[-0.38, -0.82], [-0.5, -1.12], [-0.57, -1.32], [-0.63, -1.5]],
  ];
  const creases = [[[0.22, -0.08], [0.04, -0.33], [0.1, -0.6], [0.3, -0.72]], [[-0.4, -0.6], [-0.1, -0.68], [0.12, -0.84]], [[-0.36, -0.42], [0, -0.5], [0.26, -0.7]]];
  for (const side of [1, -1]) {
    g.setTransform(side * 60, 0, 0, 60, 160 - side * 74, 173);
    round([[0, 0], [0, 1.6]], 0.6);
    round([[0, 0], ...fingers.map((finger) => finger[0])], 0.34, true);
    for (const finger of fingers) round(finger, 0.24);
    for (const crease of creases) line(crease, 0.03, 'rgba(90, 50, 35, 0.55)');
    for (const finger of fingers) for (const [x, y] of finger.slice(1, 3)) line([[x - 0.07, y], [x + 0.07, y]], 0.025, 'rgba(90, 50, 35, 0.55)');
  }
  return canvas;
}
