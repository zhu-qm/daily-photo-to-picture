import {
  canvas,
  defaultControls,
  focusOf,
  regionWeight,
  type SubjectRegion,
  makeBlob,
  scale,
  type Match,
  type PaintGuide,
} from "./studio";

import { bearing, type Brushwork } from "./brushwork";
import { blockIn, brushFlow } from "./composition";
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
  controls = defaultControls,
  automatic: [number, number] = [0.5, 0.5],
  region?: SubjectRegion,
  hand?: Brushwork | null,
) {
  const focus = focusOf(region, automatic);
  // Derive the effective drawing settings anew for each render. Never move
  // the user's sliders or accumulate adjustments over successive paintings.
  const feedback = controls.feedback ?? [];
  const stylize = feedback.includes("style");
  const emphasize = feedback.includes("marks");
  const harmonize = feedback.includes("palette");
  const expression = stylize
    ? 0.4 + (0.6 * controls.expression) / 100
    : controls.expression / 100;
  const fidelity = feedback.includes("subject")
    ? 0.72 + (0.28 * controls.fidelity) / 100
    : controls.fidelity / 100;
  const photoStudy = await scale(photo, 1600);
  const { width: w, height: h } = photoStudy,
    surface = canvas(w, h);
  const ctx = surface.getContext("2d")!;
  const style = match.style;
  const motion = hand?.motion;
  const soft = hand?.softness ?? 0.25;
  const pressure = hand?.load ?? 1;
  const chisel = motion === "plane" || motion === "facet" || motion === "tile";
  const stipple = motion === "dot";
  const curl = motion === "curl" || (!hand && style === "post");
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
  const source = blockIn(
    photoStudy,
    style,
    face,
    architecture,
    feedback.length
      ? { ...controls, expression: expression * 100, fidelity: fidelity * 100 }
      : controls,
    focus,
    region,
  );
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
    hand,
    style,
    size: Math.max(0.22, scaleFactor) * (emphasize ? 1.22 : 1),
    harmonize,
    stylize,
    random,
    ramp,
    guide,
    face,
    architecture,
    expression,
    fidelity,
    region,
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
  const flow = brushFlow(source, focus);
  const output = ctx.createImageData(w, h),
    d = output.data;
  const relief = new Float32Array(w * h);
  const paper = wash
    ? [254, 250, 240]
    : ink
      ? [251, 248, 237]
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
    const temperature =
      signed() *
      (hand?.color ?? 1) *
      (style === "impression" ? 27 : oil ? 15 : ink ? 1 : 5) *
      (0.46 + 0.9 * expression) *
      (harmonize ? 0.35 : 1);
    const value = signed() * (oil ? 11 : fine ? 3 : 5);
    const tint =
      (guide?.strength ??
        (ink ? 0.025 : oil ? 0.16 : style === "renaissance" ? 0.16 : 0.21)) *
        (0.5 + 0.82 * expression) +
      (stylize ? (ink ? 0.018 : 0.11) : 0);
    const color = [];
    for (let k = 0; k < 3; k++) {
      const n = rgb[4 * p + k];
      let c = n;
      if (ink)
        c =
          paper[k] -
          Math.pow(clamp(1.16 - z * (1.32 + 0.32 * expression)), 1.36) * 232 -
          Math.min(26, contrast * 0.15) +
          (n - lum) * 0.042;
      else if (style === "baroque")
        c = (0.86 * n + 0.14 * lum) * (0.59 + 0.68 * z) + [16, 4, -6][k];
      else if (style === "renaissance")
        c = 0.75 * n + 0.085 * lum + Math.sqrt(z) * [55, 39, 22][k];
      else if (wash) {
        const stain = (n - lum) * (1.29 + 0.84 * expression);
        c =
          lum + stain + (1 - z) * [16, 11, 21][k] + 34 * Math.sin(Math.PI * z);
      } else {
        const warm = z * z;
        c =
          lum * (style === "impression" ? 1.1 : 1.02) +
          (n - lum) *
            (1.16 +
              expression * (style === "post" ? 1.23 : thick ? 0.93 : 0.69)) +
          (1 - z) * [16, 7, 35][k] +
          warm * [13, 2, -5][k];
        if (style === "impression")
          c += expression * ((1 - z) * [6, 4, 31][k] + z * [14, 10, -8][k]);
        if (thick)
          c += expression * ((1 - z) * [-7, 0, -16][k] + z * [12, 5, -4][k]);
      }
      c += value + temperature * (1 - k);
      // Mix neighbouring pigments on the brush before it touches the ground.
      if (motion === "flick") c += (1 - z) * [0, 4, 16][k] + z * [4, 9, -3][k];
      if (motion === "cross" && oil) c += (lum - c) * 0.18;
      if (motion === "facet" && !wash)
        c +=
          (Math.round(lum / 28) * 28 - lum) * 0.7 + (z - 0.5) * [19, 4, -23][k];
      if (motion === "glint" && lum > 195) c += (lum - 195) * 0.26;
      // Constrain the pigment mixtures before laying a single mark.
      if (harmonize) c += ((ink ? lum : ref[k]) - c) * (ink ? 0.14 : 0.23);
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
    character = 1,
  ) {
    const a = Math.cos(angle),
      b = Math.sin(angle);
    const half = len * 0.5,
      radius = width * 0.5;
    const bend = curl
      ? (hand ? hand.bend * 0.45 : 0.72) * Math.cos((y * 8) / h - (x * 4) / w)
      : signed() *
        (ink ? 0.68 : wash ? 0.32 : thick ? 0.12 : 0.3) *
        (hand?.bend ?? 1);
    const taper = stipple
      ? 0.96
      : chisel
        ? 0.06 + random() * 0.07
        : curl && hand
          ? 0.55
          : ink
            ? 0.88
            : wash
              ? 0.82
              : thick
                ? 0.08 + random() * 0.18
                : oil
                  ? 0.23 + random() * 0.33
                  : 0.44;
    const skew =
        signed() * (stipple ? 0.05 : chisel ? 0.16 : thick ? 0.43 : 0.22),
      dry =
        motion === "dry"
          ? 0.47
          : ink
            ? 0.26 + 0.2 * (1 - soft)
            : wash
              ? 0.11 * (1 - soft)
              : thick
                ? 0.075
                : oil
                  ? 0.14
                  : 0.06;
    // A drying wash leaves a pigment rim. Wet joins have a wider, softer fringe.
    const wet =
      wash &&
      width > 8 &&
      random() < (hand ? 0.19 + 0.8 * soft : 0.76) * (emphasize ? 0.68 : 1);
    const feather = wet
      ? radius * 0.69
      : 0.72 + (hand && !thick ? radius * soft * soft * 0.53 * character : 0);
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
    const load =
      (0.65 + random() * 0.7) *
      Math.min(1, width / 8 + 0.24) *
      (thick || (fine && pressure > 1.2) ? 0.39 + light(color) / 210 : 1) *
      (1 + (pressure - 1) * character);
    const pigment = (random() - 0.5) * (oil ? 46 : fine ? 8 : 19);
    const dryInk = ink && width < 14;
    for (let yy = top; yy <= bottom; yy++) {
      let u = ((left - x) * a + (yy - y) * b) / half;
      let v = (-(left - x) * b + (yy - y) * a) / radius;
      for (let xx = left; xx <= right; xx++, u += a / half, v -= b / radius) {
        if (Math.abs(u) > 1.22) continue;
        const pos = v + bend * (u * u - 0.35);
        const dist = Math.abs(pos);
        let edge = stipple ? 1 - u * u - pos * pos : 1 - taper * u * u - dist;
        if (curl && hand) edge -= u * 0.21;
        if (wash)
          edge +=
            0.064 * Math.sin(11 * u + ripple) +
            0.026 * Math.cos(24 * u - ripple);
        if (edge <= 0) continue;
        const j = Math.round(clamp((pos + 1) * 0.5) * n);
        const tip = ends[j] - Math.abs(u + skew * pos) - 0.16 * dist * dist;
        if (tip <= 0) continue;
        const strand = wash ? 0 : grooves[j];
        if (dryInk && strand < -0.084 && u > -0.45 + strand) continue;
        const distance = Math.min(edge * radius, tip * half);
        const pool =
          wash && !wet ? Math.max(0, 1 - Math.abs(distance - 1.6) * 0.55) : 0;
        const coverage = Math.min(
          1,
          alpha * Math.min(1, distance / feather) * (1 + pool * 0.47),
        );
        const p = yy * w + xx,
          i = p * 4;
        const streak = wash
          ? -pool * 15 + pos * pigment * 0.4
          : strand * (thick ? 43 : fine ? 9 : 24) + pos * pigment;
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
        ? [132, 74, 39, 18, 8]
        : stipple
          ? [78, 38, 13, 8, 5]
          : style === "post"
            ? [78, 42, 22, 13, 7]
            : oil
              ? [77, 36, 15, 9, 5]
              : style === "baroque"
                ? [112, 58, 27, 14, 6]
                : [94, 43, 17, 8, 4];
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
      diameter *
        scaleFactor *
        (emphasize && layer < 3 ? 1.27 : 1) *
        (face ? 0.78 : architecture || fine ? 0.84 : 1) *
        (layer < 3
          ? 0.8 + expression * 0.48
          : 1.16 - 0.43 * fidelity + 0.19 * expression),
    );
    // Start with continuous ground. Let the middle paint layers carry
    // the individual gesture, then pull it back around small features.
    const gesture = hand
      ? (layer === 0 ? 0 : layer === 1 ? 0.6 : 1) * (0.72 + 0.4 * expression)
      : 0;
    const step =
      size *
      (1 + ((hand?.spacing ?? 1) - 1) * gesture) *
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
      const zone = flow.at(x, y);
      const priority = region ? regionWeight(region, x / w, y / h) : 0;
      const attention = Math.max(
        flow.detail[zone] * fidelity,
        priority * (0.7 + 0.3 * fidelity),
      );
      const accent = attention > 0.46 && layer >= 3;
      // Vary mark size and density by whole planes. Quiet open areas keep
      // the broad underpainting, transitions receive clusters of finer notes.
      const open =
        hand && !face && !stipple
          ? clamp(1 - flow.detail[zone] * 1.55 - priority) *
            (0.52 +
              0.22 * Math.sin((19 * x) / w + (9 * y) / h) +
              0.19 * Math.sin((13 * y) / h - (11 * x) / w))
          : 0;
      if (wash && (L > 232 || (L > 193 && !accent && random() < 0.67)))
        continue;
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
        const cutoff =
          [0, 0, 15, 42, 72, 85][layer] *
          (1.06 + 0.36 * expression - 0.82 * attention);
        if ((face || priority > 0.55) && layer >= 4) {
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
          const fill =
            style === "post"
              ? 0.83
              : thick
                ? 0.33
                : oil
                  ? 0.64
                  : fine
                    ? 0.49
                    : 0.24;
          const odds =
            layer === 2
              ? stipple
                ? 1
                : motion === "level"
                  ? fill * 0.63
                  : fill
              : layer === 3
                ? stipple
                  ? 0.58
                  : fill * 0.19
                : 0;
          if (strength < cutoff && random() > odds * (1 - open * 0.92))
            continue;
          if (
            layer === 4 &&
            random() > (ink ? 0.42 : fine ? 0.54 : 0.27) + attention * 0.76
          )
            continue;
        }
      }
      let angle = Math.atan2(gx, -gy);
      if (strength < 35) {
        angle = direction ?? (ink ? -0.98 : -0.14);
        angle += signed() * (ink ? 0.83 : 0.41);
      } else angle += signed() * (strength > 65 ? 0.1 : 0.29);
      // Follow the larger form through quiet passages. Fine edges retain
      // the local tangent rather than acquiring the texture of the sky.
      if (layer > 0 && strength < 92 && flow.coherence[zone] > 0.18) {
        const delta = flow.angle[zone] - angle;
        angle +=
          (delta - Math.round(delta / Math.PI) * Math.PI) *
          flow.coherence[zone] *
          (0.96 - strength / 125);
      }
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
      if (!hand && style === "post" && strength < (architecture ? 45 : 104))
        angle =
          (direction ?? -0.24) +
          1.12 * Math.sin((7 * x) / w + (3 * y) / h) +
          0.7 * Math.sin((12 * y) / h) +
          signed() * 0.13;
      if (
        thick &&
        strength < 58 &&
        !architecture &&
        (!water || y < 0.58 * h) &&
        flow.coherence[zone] < 0.38
      )
        angle =
          (direction ?? -0.47) +
          0.38 * Math.sin((6 * x) / w - (5 * y) / h) +
          signed() * 0.21;
      const character =
        Math.min(1, gesture) * (accent ? 0.29 : face && layer >= 3 ? 0.36 : 1);
      if (hand && character && strength < 96) {
        const freedom =
          (architecture && strength > 23 ? 0.18 : 1) *
          (direction !== undefined ? 0.72 : 1) *
          clamp((96 - strength) / 52);
        angle = bearing(
          hand.motion,
          angle,
          x / w,
          y / h,
          character * freedom,
          signed(),
          flow.angle[zone],
          flow.coherence[zone],
          water && y > 0.58 * h,
        );
      }
      const col = mix(data, p, L, strength);
      const isEdge = strength > 65 && layer > 0;
      let width = size * (0.89 + random() * 0.59) * (isEdge ? 0.72 : 1);
      let len = size * (1.86 + random() * 1.72) * (ink ? 1.21 : 1);
      if (style === "impression") {
        len *= architecture ? 0.83 : 0.66;
        if (layer >= 2) width *= 0.83;
      }
      if (thick && layer <= 2) {
        len *= 0.92;
        width *= 1.13;
      }
      if (!hand && style === "post") {
        len *= 1.3;
        width *= 0.68;
      }
      if (ink && layer >= 3) width *= 0.56;
      if (wash && layer >= 3) len *= 0.74;
      if (accent) {
        width *= 1 - 0.31 * attention;
        len *= 1 - 0.28 * attention;
      }
      if (!face && style === "baroque" && L > 175 && layer > 1) width *= 1.38;
      if (wash && layer < 2) width *= 1.27;
      if (hand && character) {
        // Establish the mark before testing its reach against the silhouette.
        const weight = character * (isEdge ? 0.63 : 1);
        width *= 1 + weight * (hand.width - 1 + 0.43 * open);
        len *= 1 + weight * (hand.length - 1 + 0.5 * open);
        if (stipple && layer >= 2 && !accent)
          len = width * (1.03 + random() * 0.44);
        if (motion === "glint" && layer >= 3 && L > 190) len *= 0.53;
        if (motion === "cross" && !isEdge) len *= 0.87 + (y / h) * 0.24;
      }
      if (isEdge) {
        // Shorten a mark before it crosses a neighbouring silhouette.
        const dx = Math.cos(angle),
          dy = Math.sin(angle);
        if (
          Math.max(
            Math.abs(sample(dx, dy) - L),
            Math.abs(sample(-dx, -dy) - L),
          ) >
          51 - 26 * fidelity
        )
          len *= 0.62;
        else if (architecture && oil) len *= 1.32;
      }
      const alpha = wash
        ? (0.21 + 0.57 * Math.pow(1 - L / 255, 0.75)) *
          (layer < 2 ? 0.72 : accent ? 1.12 : 0.92)
        : layer === 0
          ? 0.99
          : ink
            ? 0.46 + random() * 0.38
            : fine
              ? style === "renaissance"
                ? 0.49
                : 0.68
              : 0.96;
      const deposit =
        alpha * (1 + character * (pressure - 1) * (oil ? 0.41 : 0.55));
      dab(x, y, angle, len, width, col, deposit, character);
      // Pull a smaller related stroke alongside the first. Sample the same
      // plane on both sides, so a bundle cannot jump across a strong edge.
      if (
        hand &&
        (curl ||
          motion === "facet" ||
          motion === "dry" ||
          (motion === "wash" && ink)) &&
        layer >= 2 &&
        layer <= 3 &&
        !accent &&
        strength < 57 &&
        random() < 0.69
      ) {
        const off = (random() < 0.5 ? -1 : 1) * width * 0.61;
        const u = x - off * Math.sin(angle),
          v = y + off * Math.cos(angle);
        if (Math.abs(lum[at(u, v)] - L) < 22) {
          const delta =
            (ink ? -40 : random() < 0.5 ? 26 : -21) * (harmonize ? 0.5 : 1);
          const echo = col.map((z, k) =>
            clamp(z + delta * (k === 2 ? 0.46 : 1), 255),
          );
          const moss = ink && motion === "wash";
          dab(
            u,
            v,
            angle + signed() * (curl ? 0.08 : 0.04),
            len * (moss ? 0.24 : 0.82),
            width * (curl ? 0.32 : 0.56),
            echo,
            deposit * 0.87,
            character,
          );
        }
      }
      // Break the local colour into paired notes. Keep these inside the
      // established planes so they do not move an eye or a roof line.
      if (
        (style === "impression" || stipple) &&
        layer === 2 &&
        strength < 75 &&
        random() <
          (motion === "flick"
            ? 0.86
            : motion === "cross"
              ? 0.61
              : stipple
                ? 0.88
                : hand
                  ? 0.28
                  : 0.56)
      ) {
        const warm = random() < 0.5;
        const echo = col.map(
          (c, k) =>
            c + (warm ? [43, 28, -9] : [-18, 3, 38])[k] * (0.35 + expression),
        );
        const offset = width * 0.37;
        dab(
          x - offset * Math.sin(angle),
          y + offset * Math.cos(angle),
          angle + (motion === "cross" ? 1.31 : signed() * 0.24),
          len * (stipple ? 0.68 : 0.79),
          width * (stipple ? 0.73 : 0.42),
          echo,
          0.87,
        );
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  // The last accents straddle a change of plane. Pick the lit or shaded
  // side of the edge, then pull a knife, pointed nib or dry brush along it.
  // Skip competing transitions (foliage, tiled walls, fur).
  if (!face && (thick || ink || wash || fine || (hand && oil && !stipple))) {
    const spacing = Math.max(2, 9 * scaleFactor);
    const field = patches(source, spacing * 0.6);
    const tone = (x: number, y: number) => field.lum[field.at(x, y)];
    for (let v = 0; v < h; v += spacing)
      for (let u = 0; u < w; u += spacing) {
        const x = u + random() * spacing,
          y = v + random() * spacing;
        const zone = flow.at(x, y);
        if (random() > (0.17 + fidelity * 0.82) * flow.detail[zone]) continue;
        const gx = tone(x + spacing, y) - tone(x - spacing, y);
        const gy = tone(x, y + spacing) - tone(x, y - spacing);
        const gradient = Math.hypot(gx, gy);
        if (gradient < (thick ? 27 : 38)) continue;
        const nx = gx / gradient,
          ny = gy / gradient;
        const lightSide =
          thick || (fine && random() < 0.78) || (oil && random() < 0.61);
        const reach = spacing * (lightSide ? 0.62 : -0.62);
        const px = x + reach * nx,
          py = y + reach * ny;
        const sample = field.at(px, py),
          L = field.lum[sample];
        if ((lightSide && L < 112) || (!lightSide && L > 145)) continue;
        const half = spacing * (0.85 + random());
        if (
          Math.abs(tone(px + ny * half, py - nx * half) - L) > 39 ||
          Math.abs(tone(px - ny * half, py + nx * half) - L) > 39
        )
          continue;
        const base = mix(field.data, sample, L, gradient);
        const lift = lightSide ? (thick ? 42 : 19) : ink ? -29 : -17;
        const color = base.map((c) =>
          clamp(c + lift * (0.5 + expression * 0.75), 255),
        );
        const thickness = thick
          ? 0.73
          : wash
            ? motion === "wash"
              ? 0.73
              : 0.45
            : ink
              ? 0.38
              : oil
                ? 0.48
                : 0.25;
        dab(
          px,
          py,
          Math.atan2(nx, -ny),
          half * (hand ? 1.85 * clamp(hand.length, 1.21) : 2),
          spacing * thickness,
          color,
          thick ? 0.97 : wash && motion === "wash" ? 0.89 : 0.64,
        );
      }
  }
  const intensity = thick
    ? 58 + 38 * expression
    : style === "post"
      ? 47
      : oil
        ? 17 + 16 * expression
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
