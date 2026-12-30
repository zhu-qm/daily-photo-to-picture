import { canvas, makeBlob, scale, type Match, type PaintGuide } from "./studio";

import { blockIn } from "./composition";
import { patches, penDrawing, printDrawing } from "./drawing";
const clamp = (x: number, high = 1) => Math.max(0, Math.min(high, x));
const light = (c: number[]) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];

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
  const photoStudy = await scale(photo, 1600);
  const { width: w, height: h } = photoStudy,
    surface = canvas(w, h);
  const ctx = surface.getContext("2d")!;
  const style = match.style;
  const ink = style === "ink",
    wash = style === "watercolor";
  const thick = style === "impasto";
  const oil = thick || style === "impression" || style === "post";
  const fine = style === "renaissance" || style === "baroque";
  const architecture = subjects.some((t) => /建筑|街景|高楼|天际线/.test(t));
  const face = subjects.some((t) =>
    /人物|人像|宠物|猫|狗|动物|合照|朋友|家庭|保留细节/.test(t),
  );
  const water = subjects.some((t) => /湖|海|水面|河/.test(t));
  const source = blockIn(photoStudy, style, face, architecture);
  const ramp = tintRamp(guide?.palette ?? match.palette);
  const scaleFactor = (Math.max(w, h) / 1500) * (guide?.stroke ?? 1);
  let seed = 1775 + (match.id ?? 0);
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const signed = () => random() * 2 - 1;
  // The scaled photograph is sampled only. Every branch draws on a new surface.
  const tools = {
    ctx,
    source,
    style,
    size: Math.max(0.22, scaleFactor),
    random,
    ramp,
    guide,
    face,
    architecture,
  };
  if (
    style === "pen" ||
    style === "ukiyo" ||
    style === "modern" ||
    style === "retro" ||
    style === "bauhaus" ||
    style === "abstract"
  ) {
    if (style === "pen") penDrawing(tools);
    else printDrawing(tools);
    return makeBlob(surface);
  }
  if (!oil && !fine && !ink && !wash)
    throw Error("当前画风缺少绘制方法，请刷新后重新选择。");
  const output = ctx.createImageData(w, h),
    d = output.data;
  const relief = new Float32Array(w * h);
  const paper = wash
    ? [254, 250, 240]
    : ink
      ? [247, 242, 224]
      : [215, 183, 145];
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
    const temperature = signed() * (style === "impression" ? 26 : oil ? 18 : 6);
    const value = signed() * (oil ? 13 : 7);
    const tint = guide?.strength ?? (ink ? 0.035 : oil ? 0.16 : 0.23);
    const color = [];
    for (let k = 0; k < 3; k++) {
      const n = rgb[4 * p + k];
      let c = n;
      if (ink)
        c =
          paper[k] -
          Math.pow(clamp(1.12 - z * 1.4), 1.6) * 234 -
          Math.min(26, contrast * 0.15) +
          (n - lum) * 0.042;
      else if (style === "baroque")
        c = (0.83 * n + 0.17 * lum) * (0.49 + 0.78 * z) + [14, 2, -8][k];
      else if (style === "renaissance")
        c = 0.68 * n + 0.09 * lum + Math.sqrt(z) * [69, 48, 27][k];
      else if (wash) {
        const stain = (n - lum) * 1.62;
        c =
          lum + stain + (1 - z) * [19, 13, 24][k] + 44 * Math.sin(Math.PI * z);
      } else {
        const warm = z * z;
        c =
          lum * (style === "impression" ? 1.1 : 1.02) +
          (n - lum) * (style === "post" ? 1.82 : 1.46) +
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
    const bend =
      style === "post"
        ? 0.72 * Math.cos((y * 8) / h - (x * 4) / w)
        : signed() * (ink ? 0.54 : wash ? 0.25 : thick ? 0.1 : 0.28);
    const taper = ink
      ? 0.88
      : wash
        ? 0.82
        : thick
          ? 0.08 + random() * 0.18
          : oil
            ? 0.23 + random() * 0.33
            : 0.44;
    const skew = signed() * 0.22,
      dry = ink ? 0.33 : wash ? 0.05 : oil ? 0.14 : 0.06;
    // A drying wash leaves a pigment rim. Wet joins have a wider, softer fringe.
    const wet = wash && width > 8 && random() < 0.76;
    const ripple = wash ? random() * 6 : 0;
    const n = Math.min(255, Math.max(4, Math.ceil(width)));
    let prev = random();
    for (let i = 0; i <= n; i++) {
      prev = 0.6 * prev + 0.4 * random();
      ends[i] = 1 - dry * (random() + prev * 0.4);
      grooves[i] = (prev - 0.5) * 0.64 + signed() * 0.07;
    }
    const dx = Math.abs(a) * half * 1.24 + Math.abs(b) * radius * 1.6;
    const dy = Math.abs(b) * half * 1.24 + Math.abs(a) * radius * 1.6;
    const left = Math.max(0, Math.floor(x - dx)),
      right = Math.min(w - 1, Math.ceil(x + dx));
    const top = Math.max(0, Math.floor(y - dy)),
      bottom = Math.min(h - 1, Math.ceil(y + dy));
    const load = (0.65 + random() * 0.7) * Math.min(1, width / 8 + 0.24);
    const pigment = (random() - 0.5) * (oil ? 46 : 19);
    for (let yy = top; yy <= bottom; yy++) {
      let u = ((left - x) * a + (yy - y) * b) / half;
      let v = (-(left - x) * b + (yy - y) * a) / radius;
      for (let xx = left; xx <= right; xx++, u += a / half, v -= b / radius) {
        if (Math.abs(u) > 1.22) continue;
        const pos = v + bend * (u * u - 0.35);
        const dist = Math.abs(pos);
        let edge = 1 - taper * u * u - dist;
        if (wash)
          edge +=
            0.064 * Math.sin(11 * u + ripple) +
            0.026 * Math.cos(24 * u - ripple);
        if (edge <= 0) continue;
        const j = Math.round(clamp((pos + 1) * 0.5) * n);
        const tip = ends[j] - Math.abs(u + skew * pos) - 0.16 * dist * dist;
        if (tip <= 0) continue;
        const strand = wash ? 0 : grooves[j];
        const distance = Math.min(edge * radius, tip * half);
        const pool =
          wash && !wet ? Math.max(0, 1 - Math.abs(distance - 1.6) * 0.55) : 0;
        const coverage =
          alpha *
          Math.min(1, distance / (wet ? radius * 0.69 : 0.72)) *
          (1 + pool * 0.38);
        const p = yy * w + xx,
          i = p * 4;
        const streak = wash
          ? -pool * 15 + pos * pigment * 0.4
          : strand * (thick ? 43 : 24) + pos * pigment;
        d[i] += (color[0] + streak - d[i]) * coverage;
        d[i + 1] += (color[1] + streak * 0.8 - d[i + 1]) * coverage;
        d[i + 2] +=
          (color[2] + strand * 25 - pos * pigment * 0.5 - d[i + 2]) * coverage;
        if (oil || fine) {
          const margin = Math.min(edge * radius, tip * half);
          const lip = Math.max(0, 1 - Math.abs(margin - 1.2) * 0.75);
          relief[p] +=
            (load *
              (0.54 + 0.21 * edge + strand + lip * (thick ? 0.86 : 0.36)) -
              relief[p] * 0.76) *
            coverage;
        }
      }
    }
  }
  // Broad masses first. Smaller marks are reserved for salient changes in
  // value and colour, leaving skies and other quiet passages intact.
  const widths = wash
    ? [150, 72, 34, 16, 7]
    : ink
      ? [122, 55, 24, 11, 5]
      : thick
        ? [114, 62, 34, 19, 10]
        : style === "post"
          ? [78, 42, 22, 13, 7]
          : oil
            ? [79, 39, 18, 11, 6]
            : style === "baroque"
              ? [112, 58, 27, 14, 6]
              : [92, 46, 20, 10, 5];
  if (face) widths.push(3);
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
      diameter * scaleFactor * (face ? 0.78 : architecture || fine ? 0.84 : 1),
    );
    const step =
      size *
      (layer === 0
        ? 0.64
        : layer === 1
          ? 0.83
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
      if (wash && (L > 232 || (L > 193 && random() < 0.67))) continue;
      if (ink && L > 209 && layer < 3) continue;
      if (!face && style === "baroque" && layer > 2 && L < 60 && random() < 0.7)
        continue;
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
        // Never correct a stroke back towards the original pixel. Last marks
        // describe a few edges and light accents, not every window or leaf.
        const cutoff = [0, 0, 15, 42, 72, 85][layer];
        if (face && layer >= 4) {
          // Small high-contrast islands can have near-zero gradient
          // at the centre (a catchlight surrounded by a dark iris).
          const localRange = Math.max(
            Math.abs(L - sample(1.6, 0)),
            Math.abs(L - sample(-1.6, 0)),
            Math.abs(L - sample(0, 1.6)),
            Math.abs(L - sample(0, -1.6)),
          );
          if (
            strength < (layer === 5 ? 36 : 21) &&
            localRange < (layer === 5 ? 29 : 18)
          )
            continue;
        } else {
          const fill = style === "post" ? 0.94 : oil ? 0.52 : fine ? 0.46 : 0.3;
          const odds = layer === 2 ? fill : layer === 3 ? fill * 0.19 : 0;
          if (strength < cutoff && random() > odds) continue;
          if (layer === 4 && random() > (ink ? 0.53 : fine ? 0.71 : 0.38))
            continue;
        }
      }
      let angle = Math.atan2(gx, -gy);
      if (strength < 35) {
        angle = direction ?? (ink ? -0.98 : match.id === 125234 ? 0 : -0.14);
        angle += signed() * (ink ? 0.83 : 0.41);
      } else angle += signed() * (strength > 65 ? 0.1 : 0.29);
      // Keep quiet reflections horizontal. Straight pulls articulate façades
      // without attempting to reproduce the grid of every window.
      if ((oil || fine || ink || wash) && architecture) {
        const skyOrWater = y < 0.4 * h && strength < 27;
        angle = skyOrWater
          ? signed() * 0.1
          : (Math.abs(gx) * 1.35 > Math.abs(gy) || strength < 24
              ? Math.PI / 2
              : 0) +
            signed() * 0.095;
      } else if ((oil || wash) && water && y > 0.58 * h && strength < 36) {
        angle = signed() * 0.12;
      }
      if (style === "post" && strength < (architecture ? 45 : 104))
        angle =
          (direction ?? -0.24) +
          1.12 * Math.sin((7 * x) / w + (3 * y) / h) +
          0.7 * Math.sin((12 * y) / h) +
          signed() * 0.13;
      if (thick && strength < 58 && !architecture && (!water || y < 0.58 * h))
        angle = -0.56 + signed() * 0.27;
      const col = mix(data, p, L, strength);
      const isEdge = strength > 65 && layer > 0;
      let width = size * (0.89 + random() * 0.59) * (isEdge ? 0.72 : 1);
      let len = size * (1.86 + random() * 1.72) * (ink ? 1.21 : 1);
      if (style === "impression") len *= architecture ? 0.9 : 0.73;
      if (style === "post") {
        len *= 1.3;
        width *= 0.68;
      }
      if (ink && layer >= 3) width *= 0.56;
      if (wash && layer >= 3) len *= 0.78;
      if (!face && style === "baroque" && L > 175 && layer > 1) width *= 1.38;
      if (wash && layer < 2) width *= 1.27;
      if (isEdge) {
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
      }
      const alpha = wash
        ? (0.19 + 0.52 * Math.pow(1 - L / 255, 0.75)) * (layer < 2 ? 0.74 : 1)
        : layer === 0
          ? 0.99
          : ink
            ? 0.46 + random() * 0.38
            : fine
              ? 0.72
              : 0.96;
      dab(x, y, angle, len, width, col, alpha);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const intensity = thick
    ? 72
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
    const shade = intensity * slope + signed() * (ink || wash ? 3.6 : 1.8);
    d[i] += shade;
    d[i + 1] += shade;
    d[i + 2] += shade;
  }
  ctx.putImageData(output, 0, 0);
  return makeBlob(surface);
}
