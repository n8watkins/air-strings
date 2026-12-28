// Everything on the stage: the camera's picture as a two-colour print and, in ink on top of it, the strings with their
// ball ends and frets, the note, the marks on the fingertips, and the poster's two hands.
import { FINISHES, STRING_WHITE } from './finishes.js';
import { HAND } from './hand-art.js';
import { INSTRUMENTS } from './sound.js';

const TAU = Math.PI * 2;
const clamp = (x, low = 0, high = 1) => Math.max(low, Math.min(high, x));
const blend = (a, b, t) => a + (b - a) * t;
const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

// ---------------------------------------------------------------------------------------------------------------------
// The print: WebGL draws the picture in two inks, from deep to the finish, on string-white paper. The paper only shows
// where a string lights it.

const LIGHTS = 8; // strings that can light the picture at once
const SOFT_W = 128, SOFT_H = 72; // a small copy of the picture has its colours without the noise
const METER_W = 64, METER_H = 36; // and an even smaller one tells how bright it is, and the player in it
const FADE = 400; // ms for the picture to fade in

const VERTEX = `
attribute vec2 corner;
uniform vec2 size;
varying vec2 at;
void main() {
  at = vec2(corner.x, 1.0 - corner.y) * size;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

// How much of each colour makes grey. Portrait film leans towards red: it is kind to skin, and blue is the noisiest part of
// a webcam's picture. But when a picture is overexposed only its blue still has any shape in it, and old blue film is the cure.
const PORTRAIT = [0.42, 0.48, 0.1], BLUE = [0.04, 0.3, 0.66];

// A graphics chip that cannot do high precision here fails to build these, and the page then does without WebGL.
const COMMON = `
precision highp float;
varying vec2 at;
uniform vec2 size;
uniform sampler2D picture;`;

const PRINT = `${COMMON}
uniform sampler2D soft;     // the small copy of the picture
uniform vec4 fit;           // stage px -> picture: scale, then shift
uniform vec2 pixel;         // one pixel of the picture
uniform vec3 deep, finish, paper;
uniform vec3 film;          // how much each colour counts for
uniform vec4 tone;          // black point, contrast, gamma, crispness
uniform float skin;         // how bright the player's skin is, between black and white
uniform vec3 palm, wall;    // the colours of the player's palms, and of the room behind the player
uniform float show;         // the picture fades in
uniform float room;         // how bright the room is left once there are strings to light it
uniform float bright;       // how bright the strings are
uniform int count;
uniform vec4 ends[${LIGHTS}];
uniform float power[${LIGHTS}];
uniform vec2 reach;         // how far the string floats in front of the hands, and of the body behind them

/** How much more red than blue there is, and than green: a colour without its brightness. */
vec2 hue(vec3 c) { return (c.rr - c.bg) / (c.rr + c.bg + 0.05); }
float shade(vec2 uv) { return dot(texture2D(soft, uv).rgb, film) * tone.y; }
/** One look at the small copy, counting for more the closer its brightness is to our own: so it never smears over an edge. */
vec4 look(vec2 uv, float own) {
  vec3 c = texture2D(soft, uv).rgb;
  float d = (dot(c, film) - own) * tone.y;
  return vec4(c, 1.0) / (mix(0.05, 0.01, tone.w) + d * d);
}
/** How far x is over 1, coming in gently. */
float over(float x) { x -= 1.0; return 0.5 * (x + sqrt(x * x + 0.12)); }

float line(float d2, float from, float to, float away) {
  // Light from a glowing line on a surface facing us, "away" px behind it. 1 right behind a long string.
  float r2 = d2 + away * away;
  return 0.5 * away * away / r2 * (to / sqrt(r2 + to * to) - from / sqrt(r2 + from * from));
}

void main() {
  vec2 uv = at * fit.xy + fit.zw;
  vec3 centre = texture2D(picture, uv).rgb;
  // The more a dark picture is stretched, the more noise there is to smooth. Each look falls between four pixels: that makes 16.
  vec2 off = pixel * vec2(1.5, 0.5), turn = pixel * vec2(-0.5, 1.5);
  vec3 around = 0.25 * (texture2D(picture, uv + off).rgb + texture2D(picture, uv - off).rgb
    + texture2D(picture, uv + turn).rgb + texture2D(picture, uv - turn).rgb);
  float own = dot(mix(around, centre, tone.w), film);
  vec2 cell = vec2(0.7 / ${SOFT_W}.0, 0.7 / ${SOFT_H}.0), slant = vec2(cell.x, -cell.y);
  vec4 sum = look(uv, own) + look(uv + cell, own) + look(uv - cell, own) + look(uv + slant, own) + look(uv - slant, own);
  vec3 here = sum.rgb / sum.a;
  float level = clamp((mix(dot(here, film), own, 0.55 + 0.45 * tone.w) - tone.x) * tone.y, 0.0, 1.0);
  float t = pow(level, tone.z);
  t = mix(t, t * t * (3.0 - 2.0 * t), 0.55);

  float light = 0.0, spill = 0.8 * reach.x; // it reaches past the ends of the string, onto the fingers that hold it
  vec2 towards = vec2(0.0);
  for (int i = 0; i < ${LIGHTS}; i++) {
    if (i >= count) break;
    vec2 a = ends[i].xy - at, along = ends[i].zw - ends[i].xy;
    float len = length(along) + 0.01;
    along /= len;
    a -= along * spill;
    len += 2.0 * spill;
    float from = dot(a, along);
    vec2 across = a - along * from;
    float d2 = dot(across, across);
    float e = power[i] * (0.72 * line(d2, from, from + len, reach.x) + 0.28 * line(d2, from, from + len, reach.y));
    vec2 nearest = across + along * (from + clamp(-from, 0.0, len));
    light += e;
    towards += e * nearest / (length(nearest) + reach.x);
  }
  // The hands and the face are near the string, the wall behind them is not. A picture has no depth, but we know the colours of
  // the wall and of the player's own palms in this light. What has the hue of the palms rather than of the wall is skin. What
  // has another hue than the wall is likely to be the player too, and so is what is brighter or darker, in the middle at least.
  // The smoothed colour decides, so that noise does not.
  vec2 tint = hue(here), back = hue(wall), self = hue(palm);
  float flesh = smoothstep(0.03, 0.1, distance(self, back)) * smoothstep(-0.02, 0.05, distance(tint, back) - distance(tint, self));
  float ours = dot(here, film), theirs = dot(wall, film), apart = (ours - theirs) / (max(ours, theirs) + 0.04);
  float middle = 1.0 - smoothstep(0.2, 0.5, abs(uv.x - 0.5) * pixel.y / pixel.x);
  float other = mix(0.4, 1.0, middle) * max(smoothstep(0.05, 0.3, apart), 0.6 * smoothstep(0.15, 0.5, -apart));
  float near = max(flesh, mix(0.12, 0.85, max(other, smoothstep(0.03, 0.12, distance(tint, back)))));
  // Its shading stands in for its shape: what falls off towards the string is turned to it, and catches more.
  vec2 stride = towards / (light + 0.0001) * 12.0 * fit.xy;
  float facing = shade(uv - stride) - shade(uv + stride);
  facing /= 1.0 + 4.0 * abs(facing); // a sudden step is an edge rather than shading, and does not count for more
  // New light falls on the thing itself, not on its picture: it does not care how dark the shadows were before it came. And
  // there is as much of it for dark skin as for light skin.
  float dim = t * room, more = light * bright * near * (1.0 + 2.0 * near * facing) * pow(min(level / skin, 1.2), 0.7);

  // First it fills up the ink, then the paper comes through. Only the light does that, never the picture by itself.
  float left = max(1.0 - dim, 0.001), rise = min(more / left, 8.0);
  float mid = dim + left * rise / pow(1.0 + rise * rise * rise, 0.3333);
  vec3 ink = mix(deep, finish, mid);
  float g = dot(ink, vec3(0.3, 0.59, 0.11));
  ink = g + (ink - g) * (1.0 + 1.3 * mid * (1.0 - mid));
  float bare = 0.68 * (1.0 - exp(-1.7 * (over(dim + more) - over(dim)))); // never all the way: the string stays the whitest
  vec3 colour = mix(ink, paper, bare);
  // A breath of grain, as in print. It also hides the steps between two almost equal dark tones.
  float grain = fract(sin(dot(mod(gl_FragCoord.xy, 512.0), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  gl_FragColor = vec4(clamp(colour + grain * 0.022, 0.0, 1.0) * show, show);
}`;

const SHRINK = `${COMMON}
void main() {
  vec2 uv = vec2(at.x, size.y - at.y) / size; // the same way up as the picture
  vec3 sum = vec3(0.0);
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++)
    sum += texture2D(picture, uv + (vec2(float(x), float(y)) - 1.5) * 0.25 / size).rgb;
  gl_FragColor = vec4(sum / 16.0, 1.0);
}`;

function createPrint(canvas) {
  let plain = null; // a 2D context, where there is no WebGL
  const bins = new Uint16Array(64); // how much of the picture is how bright
  const pixels = new Uint8Array(METER_W * METER_H * 4);
  const edges = [0, 1, 2].map(() => new Uint8Array(METER_W * METER_H)); // red, green and blue along the edges of the picture
  const film = new Float32Array(PORTRAIT);
  // What the meter read last. Numbers 0 to 2 are the colour of the wall, 3 to 5 that of the player's palms.
  const seen = { black: 0.05, middle: 0.4, white: 0.9, glare: 0, palm: 0.5, face: 0.5 };
  for (let i = 0; i < 6; i++) seen[i] = 0.5;
  const eye = { ...seen }; // and what we have eased to
  let gl = null, print, shrink, picture, soft, meter;
  let wide = 16, high = 9; // the size of the camera's picture
  let filled = false, metered = -1e9, reading = false;
  let awake = Infinity; // when the picture first had any light in it: many webcams begin with a few black ones
  let spots = [], met = 0; // where the palms were in the picture when the meter was asked, and how often it has seen any

  function program(fragment, names) {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      gl.attachShader(p, s);
    }
    gl.bindAttribLocation(p, 0, 'corner');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'shader');
    const at = { program: p };
    for (const name of names) at[name] = gl.getUniformLocation(p, name);
    return at;
  }

  function texture() {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
    return t;
  }

  /** A small texture that can be drawn on. */
  function small(w, h) {
    const t = { texture: texture(), buffer: gl.createFramebuffer(), w, h };
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return t;
  }

  /** Draws a smaller copy of a texture. */
  function copy(from, { buffer, w, h }) {
    gl.useProgram(shrink.program);
    gl.uniform2f(shrink.size, w, h);
    gl.bindTexture(gl.TEXTURE_2D, from);
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  function build() {
    filled = reading = false;
    try {
      gl = canvas.getContext('webgl', { antialias: false, depth: false });
      if (!gl) return void settle();
      print = program(PRINT, ['soft', 'size', 'fit', 'pixel', 'deep', 'finish', 'paper', 'film', 'tone', 'skin', 'palm', 'wall', 'show', 'room', 'bright', 'count', 'ends', 'power', 'reach']);
      shrink = program(SHRINK, ['size']);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 2, 0, 0, 2]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      soft = small(SOFT_W, SOFT_H);
      meter = small(METER_W, METER_H);
      picture = texture();
    } catch (error) {
      console.warn('The camera picture is drawn without WebGL:', error);
      gl = null;
      settle();
    }
  }

  /** Does without WebGL. A canvas that has had it can never draw in 2D again, so a copy takes its place. */
  function settle() {
    const copy = canvas.cloneNode();
    canvas.replaceWith(copy);
    canvas = copy;
    plain = canvas.getContext('2d');
  }

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault(); // which asks for it back
    gl = null;
    filled = reading = false;
    setTimeout(() => { if (!gl && !plain) settle(); }, 5000);
  });
  canvas.addEventListener('webglcontextrestored', () => { if (!plain) build(); });
  build();

  /** The same two colours, blended by the 2D canvas. The strings light nothing here. */
  function tint(frame, mirror, skin) {
    const k = Math.max(canvas.width / wide, canvas.height / high), side = mirror ? -1 : 1;
    plain.setTransform(k * side, 0, 0, k, (canvas.width - side * wide * k) / 2, (canvas.height - high * k) / 2);
    plain.globalCompositeOperation = 'source-over';
    plain.drawImage(frame, 0, 0, wide, high);
    plain.setTransform(1, 0, 0, 1, 0, 0);
    const wash = (how, colour) => {
      plain.globalCompositeOperation = how;
      plain.fillStyle = colour;
      plain.fillRect(0, 0, canvas.width, canvas.height);
    };
    wash('saturation', '#000');
    plain.globalCompositeOperation = 'overlay'; // laid over itself a picture gains contrast
    plain.drawImage(canvas, 0, 0);
    wash('multiply', skin.finish);
    wash('screen', skin.deep);
  }

  /** The brightness that `share` of the picture stays below, 0..1. */
  function level(share) {
    let left = share * bins.reduce((sum, n) => sum + n), i = 0;
    while (i < 63 && (left -= bins[i]) > 0) i++;
    return (i + 0.5) / 64;
  }

  /** Reads the brightness of the picture, a frame after asking for it so that the graphics chip is never kept waiting. */
  function readMeter() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, meter.buffer);
    gl.readPixels(0, 0, METER_W, METER_H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    bins.fill(0);
    let blown = 0, n = 0;
    for (let y = 0, i = 0; y < METER_H; y++) {
      for (let x = 0; x < METER_W; x++, i += 4) {
        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
        // The person is in the middle: what is there counts three times as much as the corners.
        const weight = 3 - Math.round(2 * Math.min(1, Math.hypot(x / METER_W - 0.5, y / METER_H - 0.5) * 1.7));
        bins[(film[0] * r + film[1] * g + film[2] * b) >> 2] += weight;
        if (r > 248 && g > 240) blown++;
        if (x < 10 || x >= METER_W - 10 || y < 4) { // here is the room, not the player
          for (let k = 0; k < 3; k++) edges[k][n] = pixels[i + k];
          n++;
        }
      }
    }
    for (let k = 0; k < 3; k++) seen[k] = edges[k].subarray(0, n).sort()[n >> 1] / 255;
    seen.black = level(0.03);
    seen.middle = level(0.5);
    seen.white = level(0.97);
    seen.glare = smooth((blown / (METER_W * METER_H) - 0.1) / 0.4);
    readSkin();
  }

  /**
   * Finds out how bright the player's skin is in this light. The palms are skin for certain. The face is what has their hue in
   * the middle of the picture and is not the wall; on dark skin it is a lot darker than they are. As long as no hand has been
   * seen, whatever is redder than the wall has to do.
   */
  function readSkin() {
    const grey = (r, g, b) => film[0] * r + film[1] * g + film[2] * b;
    const hue = (r, g, b) => [(r - b) / (r + b + 0.05), (r - g) / (r + g + 0.05)]; // as in the print
    const inside = spots.filter(([x, y]) => x >= 0 && x < 1 && y >= 0 && y < 1);
    if (inside.length) {
      met++;
      const cells = inside.map(([x, y]) => ((y * METER_H | 0) * METER_W + (x * METER_W | 0)) * 4);
      for (let k = 0; k < 3; k++) seen[3 + k] = cells.reduce((sum, i) => sum + pixels[i + k], 0) / cells.length / 255;
    }
    if (met) seen.palm = grey(seen[3], seen[4], seen[5]);
    const wall = hue(seen[0], seen[1], seen[2]), palm = hue(seen[3], seen[4], seen[5]), red = Math.min(0.3, wall[0] + wall[1]) + 0.04;
    bins.fill(0);
    let n = 0;
    for (let y = METER_H * 0.08 | 0; y < METER_H * 0.75; y++) {
      for (let x = METER_W * 0.37 | 0; x < METER_W * 0.63; x++) {
        const i = (y * METER_W + x) * 4, r = pixels[i] / 255, g = pixels[i + 1] / 255, b = pixels[i + 2] / 255;
        const [warm, rosy] = hue(r, g, b), light = grey(r, g, b);
        if (Math.hypot(r - seen[0], g - seen[1], b - seen[2]) < 0.08) continue;
        if (!met && warm + rosy < red) continue;
        if (met && (Math.hypot(warm - palm[0], rosy - palm[1]) > 0.18 || light < 0.25 * seen.palm || light > 1.8 * seen.palm)) continue;
        bins[light * 63.99 | 0]++;
        n++;
      }
    }
    seen.face = n > 12 ? level(0.6) : met ? seen.palm : seen.middle;
    if (!met) seen.palm = seen.face;
  }

  return {
    get ready() { return !!(gl || plain); },
    resize(w, h) { canvas.width = w || 1; canvas.height = h || 1; }, // the 2D canvas can do nothing with 0
    clear() {
      filled = reading = false;
      awake = Infinity;
      met = 0;
      metered = -1e9;
      plain?.clearRect(0, 0, canvas.width, canvas.height);
      gl?.clearColor(0, 0, 0, 0);
      gl?.clear(gl.COLOR_BUFFER_BIT);
    },
    /** Copies a camera frame to the graphics chip. */
    take(frame, mirror, skin) {
      wide = frame.videoWidth || frame.width;
      high = frame.videoHeight || frame.height;
      if (plain) return tint(frame, mirror, skin);
      gl.bindTexture(gl.TEXTURE_2D, picture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
      copy(picture, soft);
      filled = true;
    },
    draw({ now, dt, w, h, mirror, paint, age, lights, hands }) {
      if (!filled) return; // also right after the context was lost, and when there is no WebGL
      const k = Math.max(w / wide, h / high), side = mirror ? -1 : 1; // the picture covers the stage
      const fit = [side / (wide * k), 1 / (high * k), 0.5 - side * w / (2 * wide * k), 0.5 - h / (2 * high * k)];
      if (reading) {
        readMeter();
        reading = false;
        const dark = seen.white < 0.06;
        if (awake > now) {
          Object.assign(eye, seen);
          if (!dark || age > 1000) awake = now;
        } else if (dark) awake = Math.max(awake, now - FADE); // the camera's cover is closed: it starts afresh once that is opened
      }
      const young = now - awake < 1200; // the camera is still finding its own exposure, so follow it closely
      if (now - metered > (young ? 80 : 350)) {
        metered = now;
        reading = true;
        copy(soft.texture, meter);
        spots = hands.filter(({ points }) => points.length).flatMap(({ points }) => {
          const corners = [points[0], points[5], points[17]]; // of the palm: look halfway between them and its middle
          const x = corners.reduce((sum, p) => sum + p.x, 0) / 3, y = corners.reduce((sum, p) => sum + p.y, 0) / 3;
          return corners.map((p) => [(x + p.x) / 2 * fit[0] + fit[2], (y + p.y) / 2 * fit[1] + fit[3]]);
        });
      }
      // Later it is slow: hands turn to the light and away from it, which must not show.
      const ease = 1 - Math.exp(-dt / (young ? 0.12 : met > 5 ? 2.5 : 0.7));
      for (const key in eye) eye[key] += (seen[key] - eye[key]) * ease;
      for (let i = 0; i < 3; i++) film[i] = blend(PORTRAIT[i], BLUE[i], eye.glare);

      // Stretch the picture's own darks and lights over the two inks, but never so far that a dark room turns to noise. It is
      // the player it is exposed for, not the room: a wall far brighter than their skin may go flat, and dark skin keeps its
      // shape. It stays dark, though, and light skin light.
      const skin = Math.sqrt(eye.palm * eye.face), top = 1.25 * Math.max(eye.palm, eye.face);
      const black = Math.min(eye.black * 0.85, 0.3 * Math.min(eye.palm, eye.face));
      const white = clamp(eye.white * 1.03, top, Math.max(top, 2 * skin));
      const contrast = 1 / Math.max(0.16, white - black);
      const middle = clamp((skin - black) * contrast, 0.06, 0.94);
      const gamma = clamp(Math.log(blend(0.5, middle, 0.5)) / Math.log(middle), 0.5, 2.5);
      const day = smooth((eye.middle - 0.3) / 0.5);
      const hold = blend(0.98, 0.95, day); // even the brightest wall stays a little under the paint's full colour

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(print.program);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, soft.texture);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, picture);
      gl.uniform1i(print.soft, 1);
      gl.uniform2f(print.size, w, h);
      gl.uniform4fv(print.fit, fit);
      gl.uniform2f(print.pixel, 1 / wide, 1 / high);
      gl.uniform3fv(print.deep, paint.deep);
      gl.uniform3f(print.finish, paint.finish[0] * hold, paint.finish[1] * hold, paint.finish[2] * hold);
      gl.uniform3fv(print.paper, PAPER);
      gl.uniform3fv(print.film, film);
      gl.uniform4f(print.tone, black, contrast, gamma, clamp(1.5 - 0.45 * contrast, 0.1, 1));
      gl.uniform1f(print.skin, middle);
      gl.uniform3f(print.wall, eye[0], eye[1], eye[2]);
      gl.uniform3f(print.palm, eye[3], eye[4], eye[5]);
      gl.uniform1f(print.show, smooth((now - awake) / FADE));
      gl.uniform1f(print.room, 1 - blend(0.1, 0.03, day) * lights.presence);
      gl.uniform1f(print.bright, blend(1, 1.6, day)); // by day it takes more light to show
      gl.uniform1i(print.count, lights.count);
      if (lights.count) {
        gl.uniform4fv(print.ends, lights.ends);
        gl.uniform1fv(print.power, lights.power);
      }
      gl.uniform2f(print.reach, lights.reach, lights.reach * 3.2);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}

const PAPER = new Float32Array(channels(STRING_WHITE));

// ---------------------------------------------------------------------------------------------------------------------
// How a string moves

const POINTS = 64; // a string is drawn through this many points
const PARTIALS = 14; // and moves as the sum of this many harmonics
const HALF = POINTS / 2;
const SINE = new Float32Array((PARTIALS + 1) * (POINTS + 1)); // the shape of each harmonic
for (let n = 1; n <= PARTIALS; n++) for (let i = 0; i <= POINTS; i++) SINE[n * (POINTS + 1) + i] = Math.sin(n * Math.PI * i / POINTS);
const ARCH = SINE.subarray(POINTS + 1, 2 * (POINTS + 1)); // the first one: a single arch from end to end

const loud = new Float32Array(PARTIALS + 1); // how strong each harmonic is now
const part = new Float32Array(PARTIALS + 1); // and where it is in its swing
const shape = new Float32Array(POINTS + 1); // the string itself, px to the side of the straight line
const trail = new Float32Array(POINTS + 1); // where it was a moment ago
const above = new Float32Array(POINTS + 1), below = new Float32Array(POINTS + 1); // the space it swings through

/**
 * A string plucked at `at` starts as the corner the finger pulled it into. Written as a sum of harmonics that corner
 * splits in two by itself, both halves run out to the ends and back, and as the high harmonics fade first what is left
 * is a plain standing wave.
 */
function strike(at, age, size) {
  const p = clamp(at, 0.1, 0.9);
  for (let n = 1; n <= PARTIALS; n++) {
    loud[n] = size * 2 * Math.sin(n * Math.PI * p) / (n * n * Math.PI * Math.PI * p * (1 - p)) * Math.exp(-(n - 1) * age * 1.1);
  }
}

/** The string `turn` radians into its swing. */
function swing(out, turn) {
  for (let n = 1; n <= PARTIALS; n++) part[n] = loud[n] * Math.cos(n * turn);
  for (let i = 0; i <= POINTS; i++) {
    let y = 0;
    for (let n = 1, k = POINTS + 1 + i; n <= PARTIALS; n++, k += POINTS + 1) y += part[n] * SINE[k];
    out[i] = y;
  }
}

/** Slow motion that speeds up: the first swing is slow enough to see the kink travel, the rest shimmers. */
const turnAt = (age) => TAU * (5.6 * age - 4.4 * 0.42 * (1 - Math.exp(-age / 0.42)));

/**
 * Shapes the string with the sound itself, held still like a picture on an oscilloscope: three swings of its note, each the
 * average of all the whole ones we have heard. To stand still they have to begin at the same point in every frame. That is
 * where the lowest tone of the note comes up through zero, and as we know its pitch, we can work out when it does.
 */
function bow(out, wave, rate, midi, size) {
  const period = rate / (440 * 2 ** ((midi - 69) / 12)), swings = Math.max(1, Math.floor(wave.length / period));
  const whole = Math.min(wave.length, swings * period);
  let along = 0, across = 0, peak = 0;
  for (let i = 0; i < whole; i++) {
    along += wave[i] * Math.sin(TAU * i / period);
    across += wave[i] * Math.cos(TAU * i / period);
    peak = Math.max(peak, Math.abs(wave[i]));
  }
  const start = (1 - Math.atan2(across, along) / TAU) * period, step = 3 * period / POINTS, wide = Math.ceil(step);
  const gain = size * Math.sqrt(Math.min(1, peak * 4)) / Math.max(peak, 0.004) / (swings * wide);
  for (let i = 0; i <= POINTS; i++) {
    let sum = 0;
    for (let n = 0; n < swings; n++) for (let k = 0; k < wide; k++) sum += wave[(start + step * i + period * n + k) % whole | 0];
    out[i] += (sum * gain * Math.sqrt(ARCH[i]) - out[i]) * 0.5;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The stage

const FACE = "Jost, 'Century Gothic', 'Avenir Next', sans-serif";
// Jost has no sharp or flat, so they are drawn here to match its bold: thousandths of the letter size, from the baseline up.
const SHARP = 'M75 0V-128L0 -112V-205L75 -221V-330L0 -314V-407L75 -423V-545H147V-438L218 -453V-575H290V-468L365 -484V-391L290 -375V-266L365 -282V-189L290 -173V-30H218V-158L147 -143V0ZM147 -236L218 -251V-360L147 -345Z';
const FLAT = 'M0 0V-640H78V-372C108 -395 142 -407 176 -407C246 -407 295 -360 295 -291C295 -178 188 -95 0 0ZM78 -128C160 -176 208 -224 208 -278C208 -312 188 -333 156 -333C126 -333 100 -318 78 -292Z';
const PICK = 'M0 13C-4 13 -13 -4 -13 -9C-13 -14 -6 -16 0 -16C6 -16 13 -14 13 -9C13 -4 4 13 0 13Z';

const LEAN = 0.24; // how far the poster's hands lean outwards: their arms come from below, and their fingers clear the logo
const PICTURE = 2.1e6; // the most pixels worth spending on the camera's picture: it is softer than that anyway

export function createStage({ camera, ink }) {
  const ctx = ink.getContext('2d');
  const print = createPrint(camera);
  const palm = { outline: new Path2D(HAND.outline), creases: new Path2D([HAND.creases].flat().join('')) };
  palm.arm = arm(ctx, palm.outline);
  const signs = { '♯': { path: new Path2D(SHARP), width: 385 }, '♭': { path: new Path2D(FLAT), width: 305 } };
  const pick = new Path2D(PICK);
  const held = new Set(INSTRUMENTS.filter((i) => i.kind === 'held').map((i) => i.id));

  let w = 1, h = 1, dpr = 1;
  let u = 1; // one unit of the drawing: 1 px on a laptop, less on a phone, more on a big screen
  let winding = null; // the wire round the low strings, as a pattern to paint them with

  // What this frame is about, the same for everything in it.
  let now = 0, dt = 0, poster = false, calm = false, wave = null, rate = 0;

  // ---- paint, cross-fading when the instrument changes ----
  const paint = { finish: [0, 0, 0], deep: [0, 0, 0] };
  const skin = { finish: '#000', deep: '#000' }; // the same two colours, for the ink
  let from = null, to = null, started = 0, seconds = 0;
  function mixPaint() {
    if (!to) return;
    const t = seconds ? clamp((performance.now() - started) / (seconds * 1000)) : 1;
    for (const tone in skin) {
      for (let i = 0; i < 3; i++) paint[tone][i] = blend(from[tone][i], to[tone][i], smooth(t));
      skin[tone] = `rgb(${paint[tone].map((c) => Math.round(c * 255)).join(' ')})`;
    }
    if (t === 1) to = null;
  }

  // ---- what we remember of each string and each hand between frames ----
  const newEnd = () => ({ hand: null, grabbed: -1e9, near: 0 });
  const looks = new Map(); // string id -> how it looked last
  function lookOf(str) {
    let look = looks.get(str.id);
    if (!look) {
      looks.set(str.id, look = {
        seen: 0, glow: 0, lift: 0, note: '', kick: -1e9, high: true, up: true, spot: 0, hook: null, x: 0, y: 0, dx: 0, dy: 0, size: 0,
        ends: [newEnd(), newEnd()], lines: [],
      });
    }
    look.seen = now;
    return look;
  }
  const touches = new Map(); // hand id -> what its fingertips did last
  function touchOf(hand) {
    let touch = touches.get(hand.id);
    if (!touch) touches.set(hand.id, touch = { closed: hand.pinching, since: -1e9, alpha: 0, seen: 0, end: newEnd(), x: hand.pinch.x, y: hand.pinch.y });
    touch.seen = now;
    return touch;
  }
  function forget(memory) {
    for (const [id, item] of memory) if (now - item.seen > 2000) memory.delete(id);
  }

  // ---- the picture ----
  let frame = null, fresh = false, moment = -1, arrived = 0;
  let detail = 1, full = 1; // pixels of the picture per px of the stage: now, and at its best
  let strain = 0, patience = 5; // seconds of trouble keeping up (below 0: without any), and how many without earn a retry
  const lights = { count: 0, ends: new Float32Array(LIGHTS * 4), power: new Float32Array(LIGHTS), reach: 60, presence: 0 };

  function light(str, power) {
    let i = lights.count;
    if (i < LIGHTS) lights.count++;
    else {
      i = 0; // no room left: take the place of the weakest, if that is weaker than this one
      for (let k = 1; k < LIGHTS; k++) if (lights.power[k] < lights.power[i]) i = k;
      if (lights.power[i] >= power) return;
    }
    lights.power[i] = power;
    lights.ends[i * 4] = str.a.x;
    lights.ends[i * 4 + 1] = str.a.y;
    lights.ends[i * 4 + 2] = str.b.x;
    lights.ends[i * 4 + 3] = str.b.y;
  }

  function sizePicture(next) {
    detail = next;
    strain = 0;
    print.resize(Math.round(w * detail), Math.round(h * detail));
  }

  function drawPicture(mirror, hands) {
    if (frame && !frame.close) fresh = frame.readyState >= 2 && frame.currentTime !== moment;
    if (arrived) strain = dt > 0.04 ? Math.max(0, strain) + dt : strain - dt;
    if (print.ready && fresh) {
      // On a machine that cannot keep up the picture gives way first. It costs the most, and is the softest to begin with.
      // When all has been well for a while it tries again, but each time it waits twice as long.
      if (strain > 1.5 && detail > 0.6) sizePicture(detail * 0.7);
      else if (strain < -patience && detail < full) { sizePicture(Math.min(full, detail / 0.7)); patience *= 2; }
      print.take(frame, mirror, skin);
      arrived ||= now;
      if (frame.close) { frame.close(); frame = null; } else moment = frame.currentTime;
      fresh = false;
    }
    if (arrived) print.draw({ now, dt, w, h, mirror, paint, age: now - arrived, lights, hands });
  }

  // ---- the room that the page leaves for notes, between its header and its footer with the hint above it ----
  const room = { top: 0, bottom: 0, floor: 0 }; // floor: the footer alone
  const [header, ...low] = ['header', 'footer', '#hint'].map((name) => document.querySelector(name));
  function measureRoom() {
    room.top = header?.getBoundingClientRect().bottom ?? 0;
    room.floor = low[0]?.getBoundingClientRect().top || h; // 0 if it is not shown
    room.bottom = Math.min(h, ...low.map((el) => el?.getBoundingClientRect()).filter((box) => box?.height).map((box) => box.top));
  }
  const watcher = new ResizeObserver(measureRoom);
  for (const el of [header, ...low]) if (el) watcher.observe(el);

  // ---- the pen ----
  /** Puts the origin at (x, y) and turns the x axis along the unit vector (c, s). */
  const pen = (x, y, c, s) => ctx.setTransform(dpr * c, dpr * s, -dpr * s, dpr * c, dpr * x, dpr * y);
  const flat = () => ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  function stroke(width, colour) {
    ctx.lineWidth = width;
    ctx.strokeStyle = colour;
    ctx.stroke();
  }
  /** Strokes the path in ink with a dark keyline round it, which is what makes it read on any picture. */
  function twice(width, key, edge, colour) {
    stroke(width + key * 2, edge);
    stroke(width, colour);
  }

  /** Lays a path along the string, `points` px to its side. */
  function lay(points, len, offset) {
    const step = len / POINTS;
    ctx.beginPath();
    ctx.moveTo(0, offset + points[0]);
    for (let i = 1; i < POINTS; i++) ctx.quadraticCurveTo(i * step, offset + points[i], (i + 0.5) * step, offset + (points[i] + points[i + 1]) / 2);
    ctx.lineTo(len, offset + points[POINTS]);
  }

  // ---- strings ----
  const thickness = (midi) => Math.max(1.8, clamp(7 - (midi - 28) * 0.105, 2.2, 7) * u);

  /**
   * Works out the shape of one line of a string right now, and draws the blur it leaves in the air.
   * Returns how far it swings at its middle, or -1 for a line that does not move at all.
   */
  function vibrate(str, line, mark, len, room, thick, colour) {
    const bowed = held.has(str.instrument), age = (now - line.hitAt) / 1000;
    const amp = age >= 0 ? clamp(line.amp) * (bowed ? 1 : 0.45 + 0.55 * Math.exp(-age / 0.45)) : 0;
    const size = Math.min(len * 0.065, 50 * u, room) * amp;
    shape.fill(0);
    if (line.dent || size < 0.25) { // a finger on a string stops it
      mark.sway = 0;
      return -1;
    }
    if (calm) { // one slow, small swing that comes and goes gently
      mark.sway += (0.35 * size - mark.sway) * (1 - Math.exp(-dt / 0.15));
      const y = mark.sway * Math.sin(now / 90);
      for (let i = 0; i <= POINTS; i++) shape[i] = y * ARCH[i];
      return 0;
    }
    const taut = smooth((now - str.born) / 120); // a new string is slack for a moment, and leaves no blur until it is not
    ctx.fillStyle = colour;
    if (bowed) {
      const { sound, echo } = mark;
      echo.set(sound);
      bow(sound, wave, rate, line.midi, size * 0.8);
      for (let i = 0; i <= POINTS; i++) {
        above[i] = size * 0.8 * ARCH[i];
        below[i] = -above[i];
      }
      blur(len, line.offset, thick, colour, 0.13 * taut, 0.22 * taut);
      lay(echo, len, line.offset);
      ctx.globalAlpha = 0.35 * taut;
      stroke(thick * 0.8, colour);
      shape.set(sound);
      return size * 0.8;
    }
    const pace = clamp(2 ** ((line.midi - 52) / 30), 0.7, 1.5); // low strings swing slower
    strike(line.at, age, size * mark.side);
    swing(above, 0);
    swing(below, Math.PI);
    const veil = 1 - Math.exp(-age / 0.25);
    blur(len, line.offset, thick, colour, (0.04 + 0.12 * veil) * taut, (0.08 + 0.26 * veil) * taut);
    for (let g = str.kept ? 1 : 3; g > 0; g--) {
      swing(trail, turnAt(Math.max(0, age - g * 0.018)) * pace);
      lay(trail, len, line.offset);
      ctx.globalAlpha = 0.4 / g * taut;
      stroke(thick * 0.8, colour);
    }
    swing(shape, turnAt(age) * pace);
    return Math.abs(above[HALF]);
  }

  /** The see-through spindle a string fills when it is too fast to follow, a little denser at its edges, where it turns. */
  function blur(len, offset, thick, colour, body, edge) {
    ctx.beginPath();
    ctx.moveTo(0, offset);
    for (let i = 2; i < POINTS; i += 2) ctx.lineTo(i * len / POINTS, offset + above[i]);
    ctx.lineTo(len, offset);
    for (let i = POINTS - 2; i > 0; i -= 2) ctx.lineTo(i * len / POINTS, offset + below[i]);
    ctx.closePath();
    ctx.globalAlpha = body;
    ctx.fill();
    ctx.globalAlpha = edge;
    stroke(Math.max(0.8, thick * 0.3), colour);
  }

  /** A finger pushing the string: straight from both ends to the fingertip, rounded where it lies on it. */
  function push(dent) {
    const s = clamp(dent.s, 0.04, 0.96);
    for (let i = 1; i < POINTS; i++) {
      const x = i / POINTS, left = x / s, right = (1 - x) / (1 - s);
      const round = Math.max(0.14 - Math.abs(left - right), 0) / 0.14;
      shape[i] = dent.d * (Math.min(left, right) - round * round * 0.035);
    }
  }

  /** A new string snaps taut, and a little past it. This is how far its middle still hangs down, in px. */
  function sag({ born }, len) {
    const age = now - born;
    return age < 600 && !calm ? Math.exp(-age / 75) * Math.cos(age / 40) * len * 0.15 : 0;
  }

  /** `lead` is whether it is the string in play: that one is white, the others have the colour of their instrument. */
  function drawString(str, look, lead) {
    const dx = str.b.x - str.a.x, dy = str.b.y - str.a.y, len = Math.hypot(dx, dy);
    if (len < 2) return;
    const c = dx / len, s = dy / len, { lines } = str, last = lines.length - 1;
    const own = str.kept ? FINISHES[str.instrument] : skin, colour = lead ? STRING_WHITE : own.finish;
    const top = lines[0].offset, bottom = lines[last].offset, apart = last ? (bottom - top) / last : 0;
    const away = (c < 0) === look.up ? -1 : 1; // the side of the string that the note is not on
    const age = now - str.born;
    const slack = sag(str, len) * (c < 0 ? -1 : 1);

    pen(str.a.x, str.a.y, c, s);
    if (lead || str.heldA || str.heldB) frets(str, len, top, bottom, apart, own);
    if (last) {
      bridge(0, top, bottom, own);
      bridge(len, top, bottom, own);
    }
    let lift = 0;
    for (let i = 0; i <= last; i++) {
      const line = lines[i], thick = thickness(line.midi);
      const mark = look.lines[i] ||= { hitAt: 0, side: 1, sway: 0, dent: 0, dented: -1e9, sound: new Float32Array(POINTS + 1), echo: new Float32Array(POINTS + 1) };
      if (line.dent) { mark.dent = line.dent.d; mark.dented = now; }
      if (line.hitAt !== mark.hitAt) { // it starts from the side the finger pulled it to
        mark.hitAt = line.hitAt;
        mark.side = now - mark.dented < 200 ? Math.sign(mark.dent) || away : away;
      }
      pen(str.a.x, str.a.y, c, s);
      const swung = vibrate(str, line, mark, len, last ? apart * 0.5 : 1e4, thick, colour);
      if (!last) lift = Math.max(0, swung);
      if (line.dent) push(line.dent);
      if (slack) for (let k = 0; k <= POINTS; k++) shape[k] += slack * ARCH[k];
      if (swung < 0 && !slack && !line.dent) { // most of the time, and for most kept strings, it is just a line
        ctx.beginPath();
        ctx.moveTo(0, line.offset);
        ctx.lineTo(len, line.offset);
      } else lay(shape, len, line.offset);
      ctx.globalAlpha = 1;
      twice(thick, (lead ? 1.2 : 1.7) * u, own.deep, colour);
      const flash = !lead && !calm && age >= 0 ? flashOf(line) : 0;
      if (flash > 0.02) {
        ctx.globalAlpha = flash;
        stroke(thick, STRING_WHITE);
        ctx.globalAlpha = 1;
      }
      if (thick > 3.2 * u && (lead || swung < 1)) stroke(thick * 0.94, winding); // not worth its cost on a kept string in full swing
      const r = (last ? 6 : 10.5) * u;
      ballEnd(str.a.x - s * line.offset, str.a.y + c * line.offset, c, s, r, thick, len, own, colour, look.ends[0], 1);
      ballEnd(str.b.x - s * line.offset, str.b.y + c * line.offset, -c, -s, r, thick, len, own, colour, look.ends[1], -1);
    }
    look.lift += (lift - look.lift) * (1 - Math.exp(-dt / (lift > look.lift ? 0.03 : 0.15)));
  }

  const flashOf = (line) => (now >= line.hitAt ? clamp(line.amp * 1.3) * Math.exp(-(now - line.hitAt) / 260) : 0);

  /**
   * The little brass ball a guitar string is tied to. The string goes through it, over the rim and back under it, and is
   * then wound round itself for a few turns before it runs clear. The ball sits at (x, y) and the string leaves it along
   * (c, s). `way` is 1 at the end where `shape` starts, and -1 at the other.
   */
  function ballEnd(x, y, c, s, r, thick, len, own, colour, end, way) {
    const key = 1.3 * u, since = now - end.grabbed;
    pen(x, y, c, s);
    if (since < 400 && !calm) r *= 1 + 0.5 * Math.exp(-since / 90) * Math.cos(since / 45);
    r *= 1 + 0.3 * end.near;
    const wire = clamp(thick * 0.6, 1.5 * u, r * 0.3), tie = r * 1.75;
    ctx.lineCap = 'round';

    strand(r, tie, r * 0.5, 1, len, way);
    twice(wire, key, own.deep, colour);

    // the turns, each a short slanted stroke, getting tighter
    const pitch = Math.max(thick * 0.92, 3 * u), stop = Math.min(tie + r * 3, len * 0.42);
    ctx.beginPath();
    for (let k = tie; k < stop; k += pitch) {
      const t = (k - tie) / (stop - tie), high = blend(thick * 0.5 + wire * 0.75, thick * 0.35, t * t), mid = sway(k, len, way);
      ctx.moveTo(k + pitch * 0.3, mid - high);
      ctx.lineTo(k - pitch * 0.3, mid + high);
    }
    twice(pitch * 0.74, key, own.deep, colour);
    ring(r, own);
    strand(r, tie, 0, -1, len, way);
    twice(wire, key, own.deep, colour);
    ctx.lineCap = 'butt';
  }
  /** The ball itself: seen from its side it is a ring, with a groove turned into it. */
  function ring(r, own) {
    ctx.fillStyle = own.deep;
    ctx.beginPath();
    ctx.arc(0, 0, r + 1.3 * u, 0, TAU);
    ctx.fill();
    ctx.fillStyle = own.finish;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.arc(0, 0, r * 0.44, 0, TAU, true);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.76, 0, TAU);
    ctx.lineWidth = 0.8 * u;
    ctx.strokeStyle = own.deep;
    ctx.stroke();
  }
  /** How far the string is to the side, `far` px from one of its ends, as seen from that end. */
  function sway(far, len, way) {
    const at = clamp(far / len) * POINTS, i = Math.min(at | 0, POINTS - 1), j = way > 0 ? i : POINTS - i;
    return way * blend(shape[j], shape[j + way], at - i);
  }
  /** Half of the loop through a ball end, from inside the hole to where the winding starts. */
  function strand(r, tie, start, side, len, way) {
    ctx.beginPath();
    ctx.moveTo(start, side * r * 0.17);
    ctx.quadraticCurveTo(r * 1.05, side * r * 0.5 + sway(r, len, way) * 0.7, tie + r * 0.2, sway(tie + r * 0.2, len, way));
  }

  /** The bar that the ball ends of a neck sit on. */
  function bridge(x, top, bottom, own) {
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.lineCap = 'round';
    stroke(21 * u, own.finish);
    stroke(18 * u, own.deep);
    ctx.lineCap = 'butt';
  }

  /** Frets where one note gives way to the next, a dot on every home note, and the next two notes past the end. */
  function frets(str, len, top, bottom, apart, own) {
    const { range, count, tonic } = str, gap = (range.max - range.min) / count, neck = bottom > top;
    const tight = gap < 24 * u; // a scale with every note has too many frets for full-sized ones
    const reach = (neck ? 7 : tight ? 6 : 8.5) * u, core = poster ? own.deep : own.finish;
    const here = Math.ceil((len - range.min) / gap);
    const end = Math.min(count - 1, Math.max(1, poster ? here - 1 : here + 1)); // in the poster a hand is in the way
    const dotAt = neck && str.lines.length % 2 ? (top + bottom - apart) / 2 : (top + bottom) / 2; // between two strings
    const dotSize = neck ? Math.min(6.5 * u, apart * 0.5 - 1.8 * u) : Math.max(4.6 * u, thickness(str.lines[0].midi) / 2 + 2.2 * u);
    ctx.lineCap = 'round';
    if (range.min + end * gap > len) { // where the string would run if you pulled further
      ctx.beginPath();
      for (let y = top; ; y = bottom) {
        ctx.moveTo(len, y);
        ctx.lineTo(range.min + end * gap, y);
        if (y === bottom) break;
      }
      ctx.globalAlpha = 0.35;
      twice(1.2 * u, 1 * u, own.deep, core);
    }
    for (let k = 0; k <= end; k++) {
      const x = range.min + k * gap;
      ctx.globalAlpha = x < len ? 1 : k < end ? 0.6 : 0.35;
      if (k > 0) {
        ctx.beginPath();
        ctx.moveTo(x, top - reach);
        ctx.lineTo(x, bottom + reach);
        twice((tight ? 1.2 : 1.8) * u, (tight ? 0.9 : 1.2) * u, own.deep, core);
      }
      if (tonic.includes(k) && (k < end || x < len)) {
        ctx.beginPath();
        ctx.arc(x + gap / 2, dotAt, dotSize, 0, TAU);
        ctx.fillStyle = core;
        stroke(2.6 * u, own.deep);
        ctx.fill();
      }
    }
    ctx.lineCap = 'butt';
    ctx.globalAlpha = 1;
  }

  /** A string that was let go parts in the middle, and both halves whip back to their ends and curl up. */
  function whip(str) {
    const t = (now - str.endedAt) / 480;
    if (t >= 1) return;
    const dx = str.b.x - str.a.x, dy = str.b.y - str.a.y, len = Math.hypot(dx, dy) || 1, c = dx / len, s = dy / len;
    const own = str.kept ? FINISHES[str.instrument] : skin, colour = str.kept ? own.finish : STRING_WHITE;
    const gone = 1 - (1 - t) ** 3;
    ctx.lineJoin = 'round';
    for (const line of str.lines) {
      const thick = thickness(line.midi) * (1 - 0.5 * t);
      for (let side = 1; side >= -1; side -= 2) {
        const end = side > 0 ? str.a : str.b;
        pen(end.x - s * line.offset, end.y + c * line.offset, c * side, s * side);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        const step = (len / 2) * (calm ? 1 : 1 - 0.72 * gone) / 26;
        for (let i = 1, x = 0, y = 0; i <= 26; i++) {
          const k = i / 26;
          const angle = calm ? 0 : -side * (4.6 * gone * k * k + 0.9 * k * (1 - t) * Math.sin(k * 8 - t * 15));
          ctx.lineTo(x += step * Math.cos(angle), y += step * Math.sin(angle));
        }
        ctx.globalAlpha = 1 - t * t;
        twice(thick, 1.2 * u, own.deep, colour);
        ring((str.lines.length > 1 ? 6 : 10.5) * u * (1 - t * t), own);
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---- the note ----
  const sizes = { big: 0, small: 0 };
  const written = { big: new Map(), small: new Map() }; // label -> its parts and where they go
  /** 'F♯m' is an F and a sharp with a small m after them, 'A5' has a small raised 5, 'D/F♯' a small /F♯. */
  function measure(kind, label) {
    let note = written[kind].get(label);
    if (note) return note;
    const size = sizes[kind], parts = [];
    let x = 0;
    for (const text of label.match(/^.|[♯♭]|[^♯♭]+/gu)) {
      const sign = signs[text], big = !parts.length || (sign && parts.length === 1), k = big ? size : size * 0.62;
      const font = `${kind === 'big' ? 700 : 650} ${k}px ${FACE}`;
      ctx.font = font;
      if (!big && !sign) x += size * 0.015;
      parts.push({ text, font, path: sign?.path, k: k / 1000, x, y: sign ? -0.17 * k : /\d/.test(text) ? -0.266 * size : 0 });
      x += sign ? sign.width * k / 1000 : ctx.measureText(text).width;
    }
    written[kind].set(label, note = { parts, width: x });
    return note;
  }
  function forgetWidths() { written.big.clear(); written.small.clear(); }
  document.fonts?.addEventListener('loadingdone', forgetWidths);
  document.fonts?.load('700 80px Jost');

  /** Writes a note of any size with its middle at (x, y). */
  function write(label, x, y, size, colour, edge) {
    const kind = size > 1.1 * sizes.small ? 'big' : 'small', note = measure(kind, label), scale = size / sizes[kind];
    const line = Math.max(0.07 * size, 0.24 * sizes.small) / scale;
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * x, dpr * y);
    ctx.translate(-note.width / 2, sizes[kind] * 0.35);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = edge;
    ctx.fillStyle = colour;
    for (let pass = 0; pass < 2; pass++) { // all the edges first, so that none runs over a neighbour
      for (const { text, font, path, k, x: px, y: py } of note.parts) {
        if (path) {
          ctx.translate(px, py);
          ctx.scale(k, k);
          ctx.lineWidth = line / k;
          if (pass) ctx.fill(path); else ctx.stroke(path);
          ctx.scale(1 / k, 1 / k);
          ctx.translate(-px, -py);
        } else {
          ctx.font = font;
          ctx.lineWidth = line;
          if (pass) ctx.fillText(text, px, py); else ctx.strokeText(text, px, py);
        }
      }
    }
  }

  function isClear(x, y, hw, hh) {
    const edge = 10 * u;
    return x - hw > edge && x + hw < w - edge && y - hh > room.top + edge && y + hh < room.bottom - edge;
  }

  /** A note hangs on a point (x, y) of its string and goes where that goes. To its place beside it, (dx, dy) from there, it glides. */
  function glide(look, hook, x, y, dx, dy, size) {
    const ease = look.hook === null || (calm && look.hook !== hook) ? 1 : 1 - Math.exp(-dt / 0.06);
    if (look.hook !== hook) { // it hangs on another point now, but it is still where it was
      look.dx = look.x - x;
      look.dy = look.y - y;
      look.hook = hook;
    }
    look.dx += (dx - look.dx) * ease;
    look.dy += (dy - look.dy) * ease;
    look.size += (size - look.size) * ease;
    look.x = x + look.dx;
    look.y = y + look.dy;
  }

  /** The note of the string in play stands beside its middle, on the side where it does not cover the player's face. */
  function place(str, look) {
    const scale = poster ? Math.min(0.8, h / 700) : 1; // the poster has less room: the logo is right above the string
    const hw = measure('big', str.label).width / 2 * scale, hh = sizes.big * 0.36 * scale;
    const dx = str.b.x - str.a.x, dy = str.b.y - str.a.y, len = Math.hypot(dx, dy) || 1, right = dx < 0 ? -1 : 1;
    const mx = (str.a.x + str.b.x) / 2, my = (str.a.y + str.b.y) / 2;
    const nx = right * dy / len, ny = -Math.abs(dx) / len; // points up from the string
    const far = Math.abs(str.lines[0].offset) + (poster ? 15 : 22) * u + look.lift + Math.abs(nx) * hw + Math.abs(ny) * hh;
    // The side it is not on has to have room to spare. If not, it would flicker between the two when the string is held there.
    const fits = (up) => {
      const reach = up ? far : -far, spare = poster || up === look.up ? 0 : 14 * u;
      return isClear(mx + nx * reach, my + ny * reach, hw + spare, hh + spare);
    };
    look.high = poster || my < h * (look.high ? 0.45 : 0.38); // the face is above the string, unless that is held up high
    if (fits(look.high)) look.up = look.high; else if (fits(!look.high)) look.up = !look.high;
    const reach = look.up ? far + Math.max(0, -sag(str, len)) : -far - Math.max(0, sag(str, len)); // it rides on a new string
    const aside = look.up && !look.high ? right / 4 : 0; // no room below, as on a phone on its side: it stands next to the face
    const x = clamp(mx - dx * aside + nx * reach, hw + 10 * u, w - hw - 10 * u);
    const y = clamp(my - dy * aside + ny * reach, hh + 10 * u, h - hh - 10 * u);
    glide(look, 'middle', mx, my, x - mx, y - my, sizes.big * scale);
  }

  const named = []; // the names that have their place in this frame: x, y and half their width and height

  /**
   * The names of the strings that hang in the air stand past their ends, like at the edge of a chart, or beside them if there is
   * no room. They stay clear of each other and of the other strings, and stay where they are for as long as they can.
   */
  function placeName(str, look, kept) {
    const { a, b } = str, hw = measure('small', str.label).width / 2, hh = sizes.small * 0.36, gap = 4 * u;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, c = (b.x - a.x) / len, s = (b.y - a.y) / len;
    const along = Math.abs(c) * hw + Math.abs(s) * hh, across = Math.abs(s) * hw + Math.abs(c) * hh;
    const out = (len / 2 + 17 * u + along) * ((Math.abs(c) > Math.abs(s) ? c : s) < 0 ? 1 : -1); // the left end, or the upper one
    const side = (Math.abs(str.lines[0].offset) + 9 * u + across) * (c < 0 ? 1 : -1); // above the string
    let x, y;
    const isFree = (spot) => {
      const far = [out, -out, 0, 0, out / 2, -out / 2][spot], beside = [0, 0, side, -side, side, side][spot];
      x = (a.x + b.x) / 2 + c * far - s * beside;
      y = (a.y + b.y) / 2 + s * far + c * beside;
      if (!isClear(x, y, hw, hh)) return false;
      for (const [ox, oy, ow, oh] of named) if (Math.abs(x - ox) < hw + ow + gap && Math.abs(y - oy) < hh + oh + gap) return false;
      for (const other of kept) if (other !== str && crosses(other, x, y, hw + gap, hh + gap)) return false;
      return true;
    };
    if (!isFree(look.spot)) {
      let next = 0;
      while (next < 6 && !isFree(next)) next++;
      if (next < 6) look.spot = next; else isFree(look.spot);
    }
    named.push([x, y, hw, hh]);
    const lift = look.spot < 2 ? 0 : look.spot === 3 ? -look.lift : look.lift; // the swinging string pushes away what stands beside it
    glide(look, look.spot, x, y, -s * lift * Math.sign(side), c * lift * Math.sign(side), sizes.small);
  }

  /** Whether a string runs through a box with its middle at (x, y). */
  function crosses({ a, b, lines }, x, y, hw, hh) {
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, c = (b.x - a.x) / len, s = (b.y - a.y) / len, wide = Math.abs(lines[0].offset);
    const along = (x - a.x) * c + (y - a.y) * s, across = (y - a.y) * c - (x - a.x) * s;
    const long = Math.abs(c) * hw + Math.abs(s) * hh, high = Math.abs(s) * hw + Math.abs(c) * hh;
    return along > -long && along < len + long && Math.abs(across) < wide + high;
  }

  function drawNote(str, look, lead, kept) {
    if (!str.label) return;
    if (!lead) {
      placeName(str, look, kept);
      const own = FINISHES[str.instrument];
      return void write(str.label, look.x, look.y, look.size, own.finish, own.deep);
    }
    place(str, look);
    const since = now - look.kick, kick = calm ? 0 : Math.exp(-since / 90) * Math.min(1, since / 25); // away from the string
    write(str.label, look.x, look.y + (look.up ? -10 : 10) * u * kick, look.size * (1 + 0.12 * kick), STRING_WHITE, skin.deep);
  }

  // ---- hands ----
  /** One of the poster's hands. The left one is the right one in a mirror. */
  function drawHand(hand, side, tilt) {
    const k = hand.size / 100;
    pen(hand.pinch.x, hand.pinch.y, Math.cos(tilt), Math.sin(tilt));
    ctx.scale(side * k, k);
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.lineWidth = 8 * u / k; // parts it from the logo behind it, which has the same colour
    ctx.strokeStyle = skin.finish;
    ctx.stroke(palm.arm);
    ctx.stroke(palm.outline);
    ctx.fillStyle = skin.deep;
    ctx.fill(palm.arm);
    ctx.fill(palm.outline);
    ctx.lineWidth = Math.max(1.8, 1.3 * u / k);
    ctx.stroke(palm.creases);
    ctx.lineCap = 'butt';
  }

  function dot(x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  /** The first `part` of the arc that runs from one fingertip to the other by way of (mx, my). */
  function horn(from, mx, my, to, part) {
    const ax = blend(from.x, mx, part), ay = blend(from.y, my, part);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.quadraticCurveTo(ax, ay, blend(ax, blend(mx, to.x, part), part), blend(ay, blend(my, to.y, part), part));
    ctx.stroke();
  }

  /** The way a hand points, as an angle. */
  const aim = ({ pinch, points: [wrist = pinch] }) => Math.atan2(pinch.y - wrist.y, pinch.x - wrist.x);

  /** Two dots on an open hand, and an arc that grows between them as they come together. First in the dark, for the edge. */
  function tips(hand, big) {
    const { tip, thumb } = hand, dx = tip.x - thumb.x, dy = tip.y - thumb.y, way = aim(hand);
    const bulge = 0.6 * clamp(3 * (Math.cos(way) * dy - Math.sin(way) * dx) / (Math.hypot(dx, dy) || 1), -1, 1); // away from the palm
    const mx = (tip.x + thumb.x) / 2 + dy * bulge, my = (tip.y + thumb.y) / 2 - dx * bulge;
    const part = 0.5 * clamp(1.1 - 1.5 * hand.gap);
    ctx.lineCap = 'round';
    for (let pass = 0; pass < 2; pass++) {
      const edge = pass ? 0 : 1.6 * u;
      ctx.fillStyle = ctx.strokeStyle = pass ? skin.finish : skin.deep;
      ctx.lineWidth = 3 * u + 2 * edge;
      if (part > 0) { horn(thumb, mx, my, tip, part); horn(tip, mx, my, thumb, part); }
      dot(thumb.x, thumb.y, 5 * u + edge);
      dot(tip.x, tip.y, (big ? 7.5 : 5) * u + edge);
    }
    ctx.lineCap = 'butt';
  }

  /** Shows on a real hand what its fingertips are doing: open, nearly closed, holding a pick or holding a string. */
  function mark(hand, strings) {
    const touch = touchOf(hand), { live, kept } = strings, { pinch } = hand;
    if (touch.closed !== hand.pinching) { touch.closed = hand.pinching; touch.since = touch.end.grabbed = now; }
    touch.alpha += ((hand.coasting ? 0.25 : 1) - touch.alpha) * (1 - Math.exp(-dt / 0.08));
    let holds = live && (live.heldA === hand.id || live.heldB === hand.id);
    for (const str of kept) holds ||= str.heldA === hand.id || str.heldB === hand.id;
    flat();
    ctx.globalAlpha = touch.alpha;
    if (!hand.pinching) {
      ctx.save();
      if (pinch.y < room.floor) { // it rests at the edge of the picture, or strums that far: no dots on the controls
        ctx.beginPath();
        ctx.rect(0, 0, w, room.floor);
        ctx.clip();
      }
      tips(hand, live || kept.length);
      ctx.restore();
    } else if (!holds && !hand.busy) { // a button that is pinched shows it itself, and its name has to stay readable
      if (live || kept.length) {
        const way = aim(hand);
        pen(pinch.x, pinch.y, Math.sin(way), -Math.cos(way)); // its point the way the hand points
        ctx.scale(u, u);
        ctx.fillStyle = skin.finish;
        ctx.strokeStyle = skin.deep;
        ctx.lineWidth = 3.6;
        ctx.stroke(pick);
        ctx.fill(pick);
      } else dangle(touch, pinch);
    }
    const t = (now - touch.since) / 260;
    if (hand.pinching && t < 1 && !calm) {
      flat();
      ctx.beginPath();
      ctx.arc(pinch.x, pinch.y, (10 + 22 * (1 - (1 - t) ** 3)) * u, 0, TAU);
      ctx.globalAlpha = touch.alpha * (1 - t);
      stroke(3 * u * (1 - t), skin.finish);
    }
    ctx.globalAlpha = 1;
    touch.x += (pinch.x - touch.x) * (1 - Math.exp(-dt / 0.13));
    touch.y += (pinch.y - touch.y) * (1 - Math.exp(-dt / 0.13));
  }

  /** One hand pinches and there is nothing to pull at yet: a loose string trails from it until the other hand takes its end. */
  function dangle(touch, pinch) {
    const age = now - touch.since, time = calm ? 0 : now / 1000;
    const long = 130 * u * (calm ? 1 : 1 - Math.exp(-age / 110)), thick = 3.4 * u;
    const drag = clamp((touch.x - pinch.x) / (60 * u), -1, 1), n = Math.hypot(drag, 1.3), c = drag / n, s = 1.3 / n;
    for (let i = 0; i <= POINTS; i++) {
      const x = i / POINTS;
      shape[i] = x * x * u * (15 * Math.sin(5.5 * x - 2.1 * time) - 22 * drag);
    }
    pen(pinch.x, pinch.y, c, s);
    lay(shape, long, 0);
    twice(thick, 1.2 * u, skin.deep, STRING_WHITE);
    ballEnd(pinch.x, pinch.y, c, s, 10.5 * u, thick, long, skin, STRING_WHITE, touch.end, 1);
  }

  /** Brings a string's memory up to date and lets it light the picture. */
  function stir(str, level, rest, hands) {
    const look = lookOf(str);
    let ring = 0, flash = 0;
    for (const line of str.lines) {
      const age = now - line.hitAt;
      if (age < 0) continue;
      ring = Math.max(ring, line.amp);
      flash = Math.max(flash, line.amp * Math.exp(-age / 180));
    }
    const goal = str.endedAt ? 0 : calm ? rest : rest + 0.35 * ring + (held.has(str.instrument) ? 0.5 * clamp(level * 2) : 0.8 * flash);
    look.glow += (goal - look.glow) * (1 - Math.exp(-dt / (goal > look.glow ? 0.02 : 0.1)));
    if (look.glow > 0.02) light(str, look.glow);
    grip(look.ends[0], str.a, str.heldA, hands);
    grip(look.ends[1], str.b, str.heldB, hands);
    if (look.note !== str.label) { look.note = str.label; look.kick = now; }
  }

  /** A ball end pops when a hand takes it, and swells while an open hand is close enough to. */
  function grip(end, at, holder, hands) {
    if (end.hand !== holder) { end.hand = holder; if (holder) end.grabbed = now; }
    let near = 0;
    if (!holder) for (const { pinch, pinching, size } of hands) if (!pinching && Math.hypot(pinch.x - at.x, pinch.y - at.y) < 0.9 * size) near = 1;
    end.near += (near - end.near) * (1 - Math.exp(-dt / 0.08));
  }

  return {
    resize(width, height, ratio) {
      w = width;
      h = height;
      dpr = ratio;
      u = clamp(Math.sqrt(w * h) / 960, 0.62, 1.7);
      lights.reach = 46 * u;
      sizes.big = clamp(h * 0.12, 56, Math.min(150, w * 0.22));
      sizes.small = Math.max(15, 21 * u);
      forgetWidths();
      measureRoom();
      ink.width = Math.round(w * dpr);
      ink.height = Math.round(h * dpr);
      winding = wind(ctx, 2.5 * u, dpr);
      full = Math.min(dpr, 1.5, Math.sqrt(PICTURE / (w * h)));
      patience = 5;
      sizePicture(full);
    },

    /** The next picture from the camera, or null for none. A bitmap is ours from here on: it is closed once it is used. */
    setFrame(next) {
      if (frame !== next) frame?.close?.();
      frame = next;
      fresh = !!next;
      if (!next) { arrived = 0; moment = -1; print.clear(); }
    },

    setFinish(next, fade = 0) {
      from = { finish: [...paint.finish], deep: [...paint.deep] };
      to = { finish: channels(next.finish), deep: channels(next.deep) };
      started = performance.now();
      seconds = fade;
    },

    /** `wave` is the sound of this moment and `rate` its samples per second. */
    draw({ now: time, scene, view, hands, strings, level, wave: heard, rate: pace = 48000, reduced }) {
      dt = clamp((time - now) / 1000, 0, 0.1);
      now = time;
      poster = scene === 'poster';
      calm = reduced;
      wave = heard;
      rate = pace;
      const { live, kept, fading } = strings;
      const lead = live ?? kept.find((str) => str.heldA || str.heldB); // the string in play: a kept one, too, while it is tuned
      mixPaint();
      lights.count = 0;
      if (live) stir(live, level, 0.55, hands);
      for (const str of fading) stir(str, level, 0, hands);
      for (const str of kept) stir(str, level, str === lead ? 0.55 : 0.12, hands);
      lights.presence += ((live ? 1 : kept.length ? 0.7 : 0) - lights.presence) * (1 - Math.exp(-dt / 0.4));

      flat();
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, w, h);
      if (!poster) drawPicture(view.mirror, hands);
      else if (hands.length > 1) {
        const [a, b] = hands;
        const tilt = clamp(Math.atan2(b.pinch.y - a.pinch.y, Math.max(1, b.pinch.x - a.pinch.x)) * 0.6, -0.7, 0.7);
        drawHand(a, -1, tilt - LEAN);
        drawHand(b, 1, tilt + LEAN);
      }

      const others = kept.filter((str) => str !== lead);
      for (const str of others) drawString(str, looks.get(str.id), false);
      for (const str of fading) whip(str);
      if (lead) drawString(lead, looks.get(lead.id), true);
      if (!poster) for (const hand of hands) mark(hand, strings);
      named.length = 0;
      for (const str of others) drawNote(str, looks.get(str.id), false, kept);
      if (lead) drawNote(lead, looks.get(lead.id), true);
      if (looks.size > kept.length + 2) forget(looks);
      if (touches.size > hands.length) forget(touches);
    },
  };
}

/** Carries on the forearm where the drawing of the hand ends, so that it always runs off the stage, however big that is. */
function arm(ctx, outline) {
  const inside = (x, y) => ctx.isPointInPath(outline, x, y);
  let end = 1500;
  const middle = (x) => { for (let y = -400; y < 400; y += 4) if (inside(x, y)) return true; };
  while (end > 100 && !middle(end)) end -= 2;
  const edge = (x, from, step) => { let y = from; while (!inside(x, y) && Math.abs(y) <= 400) y += step; return y; };
  const near = end - 120, far = end - 4, long = (6000 - near) / (far - near);
  const path = new Path2D();
  const top = edge(near, -400, 0.5), low = edge(near, 400, -0.5);
  path.moveTo(near, top);
  path.lineTo(6000, blend(top, edge(far, -400, 0.5), long));
  path.lineTo(6000, blend(low, edge(far, 400, -0.5), long));
  path.lineTo(near, low);
  path.closePath();
  return path;
}

/** The turns of wire round a low string, `pitch` px apart: a strip to paint along it. */
function wind(ctx, pitch, dpr) {
  const TURNS = 16, tile = document.createElement('canvas'), pen = tile.getContext('2d');
  tile.width = Math.round(pitch * TURNS * dpr);
  tile.height = 1;
  pen.fillStyle = 'rgb(0 0 0 / .26)';
  for (let i = 0; i < TURNS; i++) pen.fillRect(i * tile.width / TURNS, 0, tile.width / TURNS * 0.34, 1);
  const pattern = ctx.createPattern(tile, 'repeat');
  pattern.setTransform(new DOMMatrix([1 / dpr, 0, 0, 1 / dpr, 0, 0]));
  return pattern;
}
