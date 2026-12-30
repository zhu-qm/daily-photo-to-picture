import { canvas } from "./studio";
import { patches } from "./drawing";

const clamp = (x: number) => Math.min(1, Math.max(0, x));

// Establish the large shapes before deciding how to paint them. Merge neighbours
// by their region means, not just a single edge (which can swallow a gradient).
// The working drawing deliberately has no high-resolution texture channel.
export function blockIn(
  source: HTMLCanvasElement,
  style: string,
  face: boolean,
  architecture: boolean,
) {
  const { width: w, height: h } = source;
  const flat = /^(abstract|bauhaus|modern|ukiyo|retro)$/.test(style);
  const longest = Math.max(w, h);
  const side = face
    ? 580
    : architecture
      ? 310
      : flat
        ? 235
        : style === "pen"
          ? 265
          : 228;
  const { data, cols, rows, lum } = patches(
    source,
    Math.max(1, longest / side),
  );
  const n = cols * rows;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const weight = new Uint32Array(n).fill(1);
  const rgb = Float32Array.from(data);
  function root(i: number): number {
    while (i !== parent[i]) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  // Merge near-uniform areas first, then small stray marks. In portraits
  // isolated contrasts (irises, eye lights, etc.) carry disproportionate weight.
  const limit = face ? 19 : architecture ? 15 : flat ? 23 : 21;
  function union(i: number, j: number, step: number) {
    let a = root(i),
      b = root(j);
    if (a === b) return;
    if (weight[a] < weight[b]) [a, b] = [b, a];
    const red = rgb[a * 4] - rgb[b * 4],
      green = rgb[a * 4 + 1] - rgb[b * 4 + 1],
      blue = rgb[a * 4 + 2] - rgb[b * 4 + 2];
    const d = (red * red + green * green * 2 + blue * blue) * 0.25;
    const t =
      step > 0
        ? step
        : weight[b] <= (face ? 2 : 3)
          ? limit * (face ? 1.3 : 1.8)
          : 0;
    if (d >= t * t) return;
    const f = weight[b] / (weight[a] + weight[b]);
    for (let k = 0; k < 3; k++)
      rgb[a * 4 + k] += (rgb[b * 4 + k] - rgb[a * 4 + k]) * f;
    parent[b] = a;
    weight[a] += weight[b];
  }
  for (const step of [6, 13, limit * 0.68, limit, 0]) {
    for (let p = 0; p < n; p++) {
      if (p >= cols) union(p, p - cols, step);
      if (p % cols) union(p, p - 1, step);
    }
  }
  // A single pool of light for chiaroscuro. Choose it from broad, illuminated
  // changes of plane rather than the brightest pixel (often just the sky).
  const blocks = patches(source, Math.max(1, longest / 18));
  let best = -1,
    fx = 0.5,
    fy = 0.5;
  for (let p = 0; p < blocks.lum.length; p++) {
    const u = ((p % blocks.cols) + 0.5) / blocks.cols,
      v = (Math.floor(p / blocks.cols) + 0.5) / blocks.rows;
    const light = blocks.lum[p];
    const score =
      (light + Math.abs(light - (blocks.lum[p + blocks.cols] ?? light)) * 0.9) *
      Math.exp(-((u - 0.5) ** 2 + (v - 0.5) ** 2) * (face ? 12 : 4));
    if (score > best) {
      fx = u;
      fy = v;
      best = score;
    }
  }
  const small = canvas(cols, rows);
  const ctx = small.getContext("2d")!;
  const image = ctx.createImageData(cols, rows);
  for (let p = 0; p < n; p++) {
    const q = root(p);
    const u = ((p % cols) + 0.5) / cols,
      v = (Math.floor(p / cols) + 0.5) / rows;
    const local = face ? 0.48 : flat ? 0.13 : 0.16;
    const l = lum[p] / 255;
    const spot = Math.exp(
      -((u - fx) ** 2 * 4 + (v - fy + (u - fx) * 0.42) ** 2 * 2.7),
    );
    for (let k = 0; k < 3; k++) {
      let c = rgb[q * 4 + k] * (1 - local) + data[p * 4 + k] * local;
      if (style === "baroque")
        c = c * (0.52 + 0.69 * spot) + [21, 9, 3][k] * spot * l;
      if (style === "renaissance" && !face) {
        const distance = 0.54 * clamp(1 - v * 1.45);
        c += ([157, 181, 186][k] - c) * distance;
      }
      if (style === "ink") {
        const air = face
          ? 0
          : architecture
            ? clamp(0.37 - v * 0.54)
            : Math.max(
                0.42 - v * 0.72,
                0.27 * Math.exp(-((v - 0.57) ** 2) / 0.007),
              ) * clamp(l * 2);
        c += (255 - c) * air;
      }
      image.data[4 * p + k] = c;
    }
    image.data[p * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  const model = canvas(w, h);
  model.getContext("2d")!.drawImage(small, 0, 0, w, h);
  return model;
}
