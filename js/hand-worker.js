// Finds hands in pictures with MediaPipe's hand model. This file runs as a worker, so that looking for hands never holds
// up the page; where a browser cannot do that, hands.js imports it and runs the same engine in the page.
import { HandLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';
import ModuleFactory from '../vendor/mediapipe/vision_wasm_module_internal.js';

// The engine normally searches the whole picture only while it knows of fewer than two hands. A keen one searches every
// picture, which takes about half as long again, and so finds a hand that got away by moving fast one picture sooner. It
// may then see each hand twice, where it was and where it is now, until pinch.js picks the better one.
const CALM = { numHands: 2, minTrackingConfidence: 0.5 };
const KEEN = { numHands: 4, minTrackingConfidence: 0.7 };

/** Starts the engine. wasm: the compiled WebAssembly.Module, model: the bytes of hand-model.json, delegate: 'GPU' | 'CPU'. */
export async function createEngine({ wasm, model, delegate }, onLost = () => {}) {
  const canvas = self.document ? document.createElement('canvas') : new OffscreenCanvas(1, 1);
  canvas.addEventListener('webglcontextlost', onLost);

  // The library forgets both of these after every start. Handing it the compiled module saves a second download.
  self.ModuleFactory = ModuleFactory;
  const broken = new Promise((_, reject) => {
    self.Module = {
      instantiateWasm(imports, done) { WebAssembly.instantiate(wasm, imports).then((instance) => done(instance, wasm), reject); return {}; },
    };
  });
  const starting = HandLandmarker.createFromOptions({ wasmLoaderPath: '', wasmBinaryPath: '' }, {
    baseOptions: { modelAssetBuffer: unpack(model), delegate },
    canvas,
    runningMode: 'VIDEO',
    // Lower than this it holds on to blurred hands no longer, but reads more of them wrong.
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    ...CALM,
  });
  const landmarker = await Promise.race([starting, broken]);

  let last = 0;
  return {
    detect(frame, ms) {
      last = Math.max(last + 1, ms); // the engine stops for good if time ever runs backwards
      const { landmarks, handedness } = landmarker.detectForVideo(frame, last);
      return landmarks.map((marks, i) => {
        const points = new Float32Array(63);
        marks.forEach((p, k) => points.set([p.x, p.y, p.z], k * 3));
        return { points, side: handedness[i][0].categoryName, score: handedness[i][0].score };
      });
    },
    keen: () => landmarker.setOptions(KEEN),
    close() { landmarker.close(); },
  };
}

/** hand-model.json holds two model files as text, because the hosts serve .json but not model files. */
function unpack(json) {
  const { files } = JSON.parse(new TextDecoder().decode(json));
  return zip(files.map(({ name, base64 }) => ({ name, bytes: fromBase64(base64) })));
}

function fromBase64(text) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text);
  const chars = atob(text), bytes = new Uint8Array(chars.length);
  for (let i = 0; i < chars.length; i++) bytes[i] = chars.charCodeAt(i);
  return bytes;
}

/** MediaPipe takes its two model files as one uncompressed .zip, each file starting on a multiple of four bytes. */
function zip(files) {
  const parts = [], index = [];
  let at = 0;
  const push = (bytes) => { parts.push(bytes); at += bytes.length; };
  const record = (size, fields) => {
    const view = new DataView(new ArrayBuffer(size));
    for (const [offset, value, bits] of fields) view[`setUint${bits}`](offset, value, true);
    push(new Uint8Array(view.buffer));
  };
  for (const { name, bytes } of files) {
    const label = new TextEncoder().encode(name), crc = crc32(bytes), start = at;
    const pad = -(start + 30 + label.length) & 3;
    record(30, [[0, 0x04034b50, 32], [4, 10, 16], [12, 33, 16], [14, crc, 32], [18, bytes.length, 32], [22, bytes.length, 32],
      [26, label.length, 16], [28, pad, 16]]);
    push(label);
    push(new Uint8Array(pad));
    push(bytes);
    index.push({ label, crc, start, size: bytes.length });
  }
  const indexAt = at;
  for (const { label, crc, start, size } of index) {
    record(46, [[0, 0x02014b50, 32], [4, 10, 16], [6, 10, 16], [14, 33, 16], [16, crc, 32], [20, size, 32], [24, size, 32],
      [28, label.length, 16], [42, start, 32]]);
    push(label);
  }
  record(22, [[0, 0x06054b50, 32], [8, index.length, 16], [10, index.length, 16], [12, at - indexAt, 32], [16, indexAt, 32]]);

  const out = new Uint8Array(at);
  let to = 0;
  for (const part of parts) { out.set(part, to); to += part.length; }
  return out;
}

function crc32(bytes) {
  const table = new Uint32Array(256).map((_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
  });
  let crc = -1;
  for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}

if (!self.document) {
  let engine;
  self.onmessage = async ({ data: { id, start, keen, frame, ms } }) => {
    try {
      if (start) engine = await createEngine(start, () => self.postMessage({ lost: true }));
      if (keen) await engine.keen();
      if (!frame) return self.postMessage({ id });
      const from = performance.now(), hands = engine.detect(frame, ms);
      self.postMessage({ id, hands, ms: performance.now() - from, frame }, [frame, ...hands.map((hand) => hand.points.buffer)]);
    } catch (error) {
      self.postMessage({ id, error: String(error?.message ?? error) });
    }
  };
}
