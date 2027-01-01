// Editorial settings arrive with the installed catalogue. Never accept
// stroke geometry, pressure, etc. from a model response or a gallery ZIP.
export type Brushwork = {
  label: string;
  instruction: string;
  motion:
    | "flick"
    | "cross"
    | "arc"
    | "level"
    | "slant"
    | "plane"
    | "curl"
    | "facet"
    | "dot"
    | "tile"
    | "glint"
    | "wash"
    | "dry"
    | "curve"
    | "grid"
    | "cut";
  length: number;
  width: number;
  spacing: number;
  bend: number;
  load: number;
  softness: number;
  color: number;
};

// Axes repeat every half-turn. Blend through the shorter angle even when
// opposite sides of an object have opposite gradient signs.
function lean(a: number, b: number, weight: number) {
  const delta = b - a;
  return a + (delta - Math.round(delta / Math.PI) * Math.PI) * weight;
}

// Bias related strokes as a group in the interiors. Preserve long architectural
// edges, faces, and the tangent of a high-contrast boundary.
export function bearing(
  motion: Brushwork["motion"],
  base: number,
  x: number,
  y: number,
  amount: number,
  jitter: number,
  tangent: number,
  coherence: number,
  water: boolean,
) {
  if (!amount || motion === "dot" || motion === "glint") return base;
  let aim: number;
  switch (motion) {
    case "level":
      aim = 0.055 * jitter;
      break;
    case "flick":
      aim = 0.15 * jitter + 0.12 * Math.sin(18 * y + 6 * x);
      break;
    case "cross":
      aim = (jitter > 0 ? -1.28 : 0.39) + (Math.abs(jitter) - 0.5) * 0.36;
      break;
    case "tile":
      aim = Math.PI / 2 + 0.26 * jitter;
      break;
    case "facet":
      // A group of parallel strokes changes inclination at the next plane.
      aim =
        lean(
          -0.83,
          (Math.round((tangent * 4) / Math.PI) * Math.PI) / 4,
          coherence * 0.58,
        ) +
        0.065 * jitter;
      break;
    case "slant":
      aim = -0.63 + 0.21 * jitter;
      break;
    case "curl":
      aim =
        lean(
          -0.14 +
            0.84 * Math.sin(9 * x + 5 * y) +
            0.59 * Math.sin(14 * y - 4 * x),
          tangent,
          Math.min(1, coherence * 1.4),
        ) +
        jitter * 0.09;
      break;
    case "dry":
      aim = lean(-1.12, tangent, 0.55 * coherence) + 0.12 * jitter;
      break;
    case "arc":
    case "wash":
    case "plane":
      aim =
        lean(base, tangent, coherence) +
        jitter * (motion === "plane" ? 0.04 : 0.19);
      break;
    default:
      return base;
  }
  if (water) aim = lean(aim, 0, motion === "curl" ? 0.32 : 0.77);
  return lean(base, aim, amount);
}
