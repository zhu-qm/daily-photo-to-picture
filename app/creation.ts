import {
  api,
  type Analysis,
  type Match,
  type PaintControls,
  type Provider,
  type SubjectRegion,
} from "./studio";
import { clearPaper } from "./vignette";

export async function readPhoto(
  file: Blob,
  provider: Provider,
  paintProvider?: Provider,
) {
  const body = new FormData();
  body.append("file", file, "photo.jpg");
  body.append("provider", provider);
  if (paintProvider) body.append("paint_provider", paintProvider);
  const response = await api("analyze", body);
  const reservation = response.headers.get("X-Paint-Reservation");
  if (paintProvider && !reservation)
    throw Error("未收到转绘额度预留凭据，未发起绘制。请检查前后端版本。");
  try {
    return { analysis: (await response.json()) as Analysis, reservation };
  } catch (e) {
    if (reservation) await cancelReservation("paint", reservation);
    throw e;
  }
}

export async function cancelReservation(
  kind: "paint" | "illustration",
  token: string,
) {
  // Idempotent even if the provider failed after the call was counted.
  const body = new FormData();
  body.append("reservation", token);
  await api("cancel-" + kind, body).catch(() => undefined);
}

export function paintingFocus(
  response: Response,
): [number, number] | undefined {
  // A missing or malformed hint must not discard a paid result.
  const raw = response.headers.get("X-Painting-Focus");
  if (!raw) return;
  try {
    const point: unknown = JSON.parse(raw);
    if (
      Array.isArray(point) &&
      point.length === 2 &&
      point.every((v) => typeof v === "number" && v >= 0 && v <= 1)
    )
      return [point[0], point[1]];
  } catch {
    return;
  }
}

function addControls(
  body: FormData,
  values: PaintControls,
  area?: SubjectRegion,
) {
  if (area) body.append("region", JSON.stringify(area));
  body.append("expression", String(values.expression));
  body.append("fidelity", String(values.fidelity));
  for (const key of values.feedback ?? []) body.append("feedback", key);
}

export function materials(
  file: Blob,
  m: Match,
  values: PaintControls,
  region?: SubjectRegion,
) {
  const body = new FormData();
  body.append("file", file, "photo.jpg");
  body.append("work_id", String(m.id || 0));
  body.append("style", m.style);
  addControls(body, values, region);
  return body;
}

export async function drawIllustration(
  source: Blob,
  style: string,
  values: PaintControls,
  options: {
    region?: SubjectRegion;
    reservation?: string;
    workId?: number | null;
  },
) {
  const body = new FormData();
  body.append("file", source, "painting");
  if (options.workId) body.append("work_id", String(options.workId));
  if (options.reservation) body.append("reservation", options.reservation);
  body.append("style", style);
  addControls(body, values, options.region);
  const response = await api("illustrate", body);
  return clearPaper(await response.blob());
}
