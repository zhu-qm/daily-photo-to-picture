import { canvas, makeBlob, scale, type Match, type PaintGuide } from "./studio";

const clamp = (x: number, high = 1) => Math.max(0, Math.min(high, x));
const light = (c: number[]) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];

// A stroke samples a patch of the subject. The output starts on fresh ground
// and is never composited with the source photograph.
function patches(source: HTMLCanvasElement, diameter: number) {
  const sheet = canvas(
    Math.max(1, source.width / diameter),
    Math.max(1, source.height / diameter),
  );
  const ctx = sheet.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  const { width: w, height: h } = sheet;
  ctx.drawImage(source, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const lum = new Float32Array(w * h);
  for (let p = 0; p < lum.length; p++)
    lum[p] =
      data[p * 4] * 0.299 + data[p * 4 + 1] * 0.587 + data[p * 4 + 2] * 0.114;
  const at = (x: number, y: number) =>
    clamp(Math.floor((y * h) / source.height), h - 1) * w +
    clamp(Math.floor((x * w) / source.width), w - 1);
  return { data, lum, at };
}

function tintRamp(colors: number[][]) {
  const c = [...colors].sort((a, b) => light(a) - light(b));
  return Array.from({ length: 256 }, (_, i) => {
    if (c.length < 2) return c[0] ?? [i, i, i];
    const pos = (i * (c.length - 1)) / 255,
      left = Math.min(c.length - 2, Math.floor(pos));
    return c[left].map((n, k) => n + (c[left + 1][k] - n) * (pos - left));
  });
}

export async function study(
  photo: Blob,
  match: Match,
  guide?: PaintGuide,
  subjects: string[] = [],
) {
  const source = await scale(photo, 1600);
  const { width: w, height: h } = source,
    surface = canvas(w, h);
  const ctx = surface.getContext("2d")!;
  const output = ctx.createImageData(w, h),
    d = output.data;
  const relief = new Float32Array(w * h);
  const style = match.style;
  const ink = style === "ink",
    wood = style === "ukiyo",
    screen = style === "retro";
  const blocks = style === "bauhaus" || style === "abstract";
  const thick = style === "impasto";
  const oil = thick || ["impression", "post", "modern"].includes(style);
  const fine = style === "renaissance" || style === "baroque";
  const architecture =
    style === "modern" || subjects.some((t) => /建筑|街景|高楼|天际线/.test(t));
  const face = subjects.some((t) => /人物|人像|宠物|猫|狗/.test(t));
  const water = subjects.some((t) => /湖|海|水面|河/.test(t));
  const ramp = tintRamp(guide?.palette ?? match.palette);
  const scaleFactor = (Math.max(w, h) / 1500) * (guide?.stroke ?? 1);
  let seed = 1775 + (match.id ?? 0);
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const signed = () => random() * 2 - 1;
  const paper = ink ? [247, 242, 224] : [215, 183, 145];
  for (let i = 0; i < d.length; i += 4) {
    d[i] = paper[0];
    d[i + 1] = paper[1];
    d[i + 2] = paper[2];
    d[i + 3] = 255;
  }

  // Mix pigments once per stroke. Vary hue and value independently between
  // neighbouring marks instead of scattering noise over the photograph.
  function mix(
    rgb: Uint8ClampedArray,
    p: number,
    lum: number,
    contrast: number,
  ) {
    const z = lum / 255,
      ref = ramp[Math.round(lum)];
    const temperature = signed() * (oil ? 13 : 5);
    const value = signed() * (oil ? 13 : 6);
    const tint =
      guide?.strength ?? (ink || screen ? 0.045 : oil ? 0.085 : 0.14);
    const color = [];
    for (let k = 0; k < 3; k++) {
      const n = rgb[4 * p + k];
      let c = n;
      if (ink)
        c =
          paper[k] -
          Math.pow(1 - z, 1.55) * 222 -
          Math.min(26, contrast * 0.22) +
          (n - lum) * 0.12;
      else if (style === "baroque")
        c = (0.83 * n + 0.17 * lum) * (0.49 + 0.78 * z) + [14, 2, -8][k];
      else if (style === "renaissance")
        c = n * 0.78 + Math.sqrt(z) * [63, 49, 33][k];
      else if (wood)
        c =
          Math.round((0.72 * n + [73, 65, 46][k]) / 30) * 30 -
          Math.max(0, contrast - 47) * 0.5;
      else if (screen)
        c =
          ([15, 45, 69][k] * (1 - z) + [255, 213, 135][k] * z) * 0.83 +
          n * 0.17 +
          Math.sin(z * Math.PI) * [75, -25, -18][k];
      else if (blocks) c = Math.round((lum + 1.28 * (n - lum)) / 32) * 32;
      else {
        const warm = z * z;
        c =
          lum * 1.04 +
          (n - lum) * 1.28 +
          (1 - z) * [16, 7, 35][k] +
          warm * [13, 2, -5][k];
      }
      c += value + temperature * (1 - k);
      color.push(clamp(c + (ref[k] - c) * tint, 255));
    }
    return color;
  }

  // Model the brush as a bundle of bristles. A stroke has its own curvature,
  // load, leading edge and partially dry trailing ends. Keep a separate
  // paint-height field so raised margins catch light in the final pass.
  const ends = new Float32Array(256),
    grooves = new Float32Array(256);
  function dab(
    x: number,
    y: number,
    angle: number,
    len: number,
    width: number,
    color: number[],
    alpha: number,
  ) {
    const a = Math.cos(angle),
      b = Math.sin(angle);
    const half = len * 0.5,
      radius = width * 0.5;
    const bend = blocks
      ? 0
      : signed() * (ink ? 0.4 : style === "post" ? 0.48 : 0.22);
    const taper = blocks ? 0 : ink ? 0.88 : oil ? 0.15 + random() * 0.31 : 0.44;
    const skew = blocks ? 0 : signed() * 0.22,
      dry = ink ? 0.33 : oil ? 0.14 : 0.06;
    const n = Math.min(255, Math.max(4, Math.ceil(width)));
    let prev = random();
    for (let i = 0; i <= n; i++) {
      prev = 0.6 * prev + 0.4 * random();
      ends[i] = 1 - dry * (random() + prev * 0.4);
      grooves[i] = blocks ? 0 : (prev - 0.5) * 0.64 + signed() * 0.07;
    }
    const dx = Math.abs(a) * half * 1.24 + Math.abs(b) * radius * 1.6;
    const dy = Math.abs(b) * half * 1.24 + Math.abs(a) * radius * 1.6;
    const left = Math.max(0, Math.floor(x - dx)),
      right = Math.min(w - 1, Math.ceil(x + dx));
    const top = Math.max(0, Math.floor(y - dy)),
      bottom = Math.min(h - 1, Math.ceil(y + dy));
    const load = (0.65 + random() * 0.7) * Math.min(1, width / 8 + 0.24);
    const pigment = (random() - 0.5) * 26;
    for (let yy = top; yy <= bottom; yy++) {
      let u = ((left - x) * a + (yy - y) * b) / half;
      let v = (-(left - x) * b + (yy - y) * a) / radius;
      for (let xx = left; xx <= right; xx++, u += a / half, v -= b / radius) {
        if (Math.abs(u) > 1.22) continue;
        const pos = v + bend * (u * u - 0.35);
        const dist = Math.abs(pos);
        const edge = 1 - taper * u * u - dist;
        if (edge <= 0) continue;
        const j = Math.round((pos + 1) * 0.5 * n);
        const tip = blocks
          ? 1 - Math.abs(u)
          : ends[j] - Math.abs(u + skew * pos) - 0.16 * dist * dist;
        if (tip <= 0) continue;
        const strand = grooves[j];
        const coverage =
          alpha * Math.min(1, edge * radius * 1.4, tip * half * 1.4);
        const p = yy * w + xx,
          i = p * 4;
        const streak = strand * 29 + pos * pigment;
        d[i] += (color[0] + streak - d[i]) * coverage;
        d[i + 1] += (color[1] + streak * 0.8 - d[i + 1]) * coverage;
        d[i + 2] +=
          (color[2] + strand * 25 - pos * pigment * 0.5 - d[i + 2]) * coverage;
        if (oil || fine) {
          const margin = Math.min(edge * radius, tip * half);
          const lip = Math.max(0, 1 - Math.abs(margin - 1.2) * 0.75);
          relief[p] +=
            (load * (0.54 + 0.21 * edge + strand + lip * 0.36) -
              relief[p] * 0.76) *
            coverage;
        }
      }
    }
  }
  // Broad masses first. Smaller marks are reserved for salient changes in
  // value and colour, leaving skies and other quiet passages intact.
  const widths = blocks
    ? [80, 38, 21]
    : oil
      ? [64, 30, 15, 7, 3.5]
      : ink
        ? [60, 26, 12, 5, 2.3]
        : [48, 21, 9, 4, 2];
  const direction = guide
    ? {
        horizontal: 0,
        vertical: Math.PI / 2,
        diagonal: -Math.PI / 4,
        contour: undefined,
      }[guide.direction]
    : undefined;
  for (const [layer, diameter] of widths.entries()) {
    const size = Math.max(
      1.8,
      diameter * scaleFactor * (face && !blocks ? 0.74 : thick ? 1.04 : 1),
    );
    const step =
      size *
      (layer === 0
        ? 0.64
        : layer === 1
          ? 0.83
          : blocks
            ? 0.9
            : architecture || face
              ? 0.8
              : 0.94);
    const { data, lum, at } = patches(
      source,
      Math.max(1, size * (layer === 0 ? 0.9 : 0.53)),
    );
    const cols = Math.ceil(w / step) + 1,
      rows = Math.ceil(h / step) + 1;
    // Shuffle to prevent a consistent overlap direction at the edges.
    const order = new Uint32Array(cols * rows);
    for (let i = 0; i < order.length; i++) {
      const j = Math.floor(random() * (i + 1));
      order[i] = order[j];
      order[j] = i;
    }
    for (const index of order) {
      const x = clamp(
        Math.floor(((index % cols) + signed() * 0.47) * step),
        w - 1,
      );
      const y = clamp(
        Math.floor((Math.floor(index / cols) + signed() * 0.47) * step),
        h - 1,
      );
      const p = at(x, y),
        L = lum[p];
      const sample = (dx: number, dy: number) =>
        lum[at(x + dx * size, y + dy * size)];
      const ax = sample(0.78, 0) - sample(-0.78, 0);
      const ay = sample(0, 0.78) - sample(0, -0.78);
      const main = sample(0.64, 0.64) - sample(-0.64, -0.64);
      const cross = sample(0.64, -0.64) - sample(-0.64, 0.64);
      const gx = ax + 0.42 * (main + cross),
        gy = ay + 0.42 * (main - cross);
      const strength = Math.sqrt(gx * gx + gy * gy);
      if (layer >= 2) {
        const mark = layer === 2 ? 13 : layer === 3 ? 36 : 74;
        const i = (y * w + x) * 4;
        const missed =
          Math.abs(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] - L) >
          (face ? 23 : 42);
        if (
          !missed &&
          strength < mark &&
          random() > (layer === 2 ? 0.28 : layer === 3 ? 0.048 : 0.006)
        )
          continue;
        if (
          layer === 4 &&
          !missed &&
          random() > (face || fine || ink ? 0.76 : 0.32)
        )
          continue;
      }
      let angle = Math.atan2(gx, -gy);
      if (strength < 18) {
        angle =
          direction ??
          (ink
            ? -0.98
            : match.id === 125234
              ? 0
              : style === "modern" && y > 0.38 * h
                ? Math.PI / 2
                : -0.14);
        if (style === "post")
          angle += 0.95 * Math.sin((x * 8) / w + (y * 10) / h);
        angle += signed() * (ink ? 0.83 : 0.41);
      } else angle += signed() * (strength > 65 ? 0.1 : 0.29);
      // Keep quiet reflections horizontal. Straight pulls articulate façades
      // without attempting to reproduce the grid of every window.
      if (oil && architecture) {
        const skyOrWater = y < 0.4 * h && strength < 27;
        angle = skyOrWater
          ? signed() * 0.1
          : (Math.abs(gx) * 1.35 > Math.abs(gy) || strength < 24
              ? Math.PI / 2
              : 0) +
            signed() * 0.095;
      } else if (oil && water && y > 0.58 * h && strength < 36) {
        angle = signed() * 0.12;
      }
      const rect = blocks || screen;
      if (rect)
        angle =
          style === "abstract"
            ? (Math.round((angle * 4) / Math.PI) * Math.PI) / 4
            : 0;
      const col = mix(data, p, L, strength);
      const isEdge = strength > 65 && layer > 0;
      let width = size * (0.89 + random() * 0.59) * (isEdge ? 0.72 : 1);
      let len = size * (1.86 + random() * 1.72) * (ink ? 1.21 : 1);
      if (rect) {
        width = size * 1.38;
        len = width * (0.83 + random() * 0.76);
      }
      if (isEdge && !blocks) {
        // Shorten a mark before it crosses a neighbouring silhouette.
        const dx = Math.cos(angle),
          dy = Math.sin(angle);
        if (
          Math.max(
            Math.abs(sample(dx, dy) - L),
            Math.abs(sample(-dx, -dy) - L),
          ) > 40
        )
          len *= 0.62;
        else if (architecture && oil) len *= 1.32;
        if (wood && layer > 2) {
          width *= 0.67;
          col[0] *= 0.42;
          col[1] *= 0.46;
          col[2] *= 0.57;
        }
      }
      const alpha =
        layer === 0 ? 0.99 : ink ? 0.46 + random() * 0.38 : fine ? 0.72 : 0.96;
      dab(x, y, angle, len, width, col, alpha);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const intensity = thick
    ? 58
    : style === "post"
      ? 47
      : oil
        ? 36
        : style === "baroque"
          ? 13
          : fine
            ? 6
            : 0;
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    const slope =
      (p >= w ? relief[p] - relief[p - w] : 0) +
      (p % w ? relief[p] - relief[p - 1] : 0) * 0.57;
    const shade = intensity * slope + signed() * (ink || screen ? 3.6 : 1.8);
    d[i] += shade;
    d[i + 1] += shade;
    d[i + 2] += shade;
  }
  ctx.putImageData(output, 0, 0);
  return makeBlob(surface);
}
