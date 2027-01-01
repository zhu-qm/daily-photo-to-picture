import { openDB } from "idb";
import type { Brushwork } from "./brushwork";

export type Mode = "paint" | "poster";
export const cloudProviders = ["openai", "deepseek"] as const;
type CloudProvider = (typeof cloudProviders)[number];
export type Provider = "local" | CloudProvider;
export type Service = {
  label: string;
  ready: boolean;
  vision: string;
  image: string;
  usage: { vision: number; image: number };
  cost: {
    currency: string;
    spent: number;
    vision: number;
    image: number;
    budget: number;
  };
  limit: number;
};
export type Settings = Record<CloudProvider, Service>;
export type Artwork = {
  id: number;
  style: string;
  title: string;
  original: string;
  author: string;
  artist: string;
  museum: string;
  technique?: string;
  date: string;
  link: string;
  src: string;
  brush: string;
  artistId: string;
  brushwork?: Brushwork | null;
  palette: number[][];
  impasto: boolean;
  bio: string;
  movement: string;
};
export type Style = { id: string; name: string; cover: string; note: string };
export type Poem = {
  id: string;
  lang: string;
  title: string;
  author: string;
  link: string;
  verse: string;
};
export type Catalog = {
  works: Artwork[];
  styles: Style[];
  subjects: string[];
  poems: Poem[];
};
export type Analysis = {
  // Retired providers can appear in saved metadata, never in active settings.
  provider: Provider | "qwen";
  model: string;
  features: Record<string, unknown>;
  tags: string[];
  scene?: string | null;
  focus: [number, number];
};
export type AnalysisCache = Partial<Record<Provider, Analysis>>;

export type Match = {
  basis?: "内容" | "构图" | "意境" | "局部";
  id: number | null;
  style: string;
  reason: string;
  palette: number[][];
};
export type Result = {
  match: Match;
  candidates: Match[];
  poems: string[];
  broadened: boolean;
};
export type Frame = {
  fit: "contain" | "cover";
  x: number;
  y: number;
  size: number;
};
export type PaintGuide = {
  palette: [number, number, number][];
  strength: number;
  stroke: number;
  direction: "contour" | "horizontal" | "vertical" | "diagonal";
};
// Coordinates in the complete, orientation-corrected input. Never a crop.
export type SubjectRegion = [number, number, number, number];
export function focusOf(
  region?: SubjectRegion,
  automatic: [number, number] = [0.5, 0.5],
): [number, number] {
  if (!region) return automatic;
  return [(region[0] + region[2]) / 2, (region[1] + region[3]) / 2];
}

// Protect the full selection, blending into its surroundings over a rounded
// perimeter. Keep the transition narrow even when the selection is large.
export function regionWeight(region: SubjectRegion, x: number, y: number) {
  const [l, t, r, b] = region;
  const dx = Math.max(l - x, 0, x - r);
  const dy = Math.max(t - y, 0, y - b);
  const radius = 0.028 + 0.09 * Math.min(r - l, b - t);
  const f = Math.min(1, Math.sqrt(dx * dx + dy * dy) / radius);
  return 1 - f * f * (3 - 2 * f);
}

export const feedbackKeys = [
  "photo",
  "marks",
  "subject",
  "palette",
  "style",
] as const;
export type Feedback = (typeof feedbackKeys)[number];
export type PaintControls = {
  expression: number;
  fidelity: number;
  feedback?: Feedback[];
};
export const defaultControls: PaintControls = { expression: 60, fidelity: 75 };
export type Painting = {
  versionId?: string;
  focus?: [number, number];
  region?: SubjectRegion;
  controls?: PaintControls;
  image: Blob;
  aligned?: boolean;
  pinned?: boolean;
  match: Match;
  work?: Artwork;
  model: string;
  style: string;
  guide?: PaintGuide;
};
export type Illustration = {
  image: Blob;
  region?: SubjectRegion;
  cloud?: boolean;
  version?: number;
};
export type Draft = {
  pinned?: Match;
  controls: PaintControls;
  region?: SubjectRegion;
};
export type Entry = {
  id: string;
  source: string;
  time: number;
  thumb: Blob;
  mode: Mode;
  subject: string;
  analysis?: Analysis;
  analyses?: AnalysisCache;
  draft?: Draft;
  language: string;
  frame: Frame;
  caption?: string;
  illustration?: Illustration;
  poem?: Poem;
  paint?: Painting;
  style: string;
};
export const modes = { paint: "艺术转绘", poster: "生活海报" };
export const samples = [
  ["lake", "湖光山色"],
  ["street", "城市天际线"],
  ["cat", "猫"],
  ["flowers", "花卉"],
];
export const languages = {
  auto: "自动选句",
  zh: "中文",
  en: "英语",
  fr: "法语",
  ja: "日语",
  none: "无字版",
};
export const defaultFrame: Frame = {
  fit: "contain",
  x: 0.5,
  y: 0.5,
  size: 1,
};

const db = () =>
  openDB("daily-art", 1, {
    upgrade(db) {
      db.createObjectStore("photos");
      const works = db.createObjectStore("works", { keyPath: "id" });
      works.createIndex("bySource", "source");
    },
  });
// Serialize small editor updates. A late write must never recreate a deleted
// draft or replace a painting committed in another tab.
let pendingDraft = Promise.resolve();
type DraftPatch = Pick<
  Entry,
  | "mode"
  | "style"
  | "subject"
  | "language"
  | "frame"
  | "caption"
  | "analysis"
  | "analyses"
  | "draft"
>;
export function updateDraft(
  id: string,
  original: string,
  source: string,
  patch: DraftPatch,
) {
  const write = pendingDraft.then(async () => {
    const t = (await db()).transaction("works", "readwrite");
    const current: Entry | undefined =
      (await t.store.get(id)) ??
      (original !== id ? await t.store.get(original) : undefined);
    if (current && !current.paint && current.source === source) {
      await t.store.put({
        ...current,
        ...patch,
        id,
        time: Math.max(Date.now(), current.time + 1),
      });
    }
    await t.done;
  });
  pendingDraft = write.catch(() => {});
  return write;
}

export async function historyList(): Promise<Entry[]> {
  await pendingDraft;
  const database = await db();
  return (await database.getAll("works")).sort((a, b) => b.time - a.time);
}
// A painting can have many poster layouts. Show the actual painting once.
export async function paintVersions(source: string, current?: string) {
  const entries: Entry[] = await (
    await db()
  ).getAllFromIndex("works", "bySource", source);
  const seen = new Set([current]);
  const versions: { id: string; time: number; art: Painting }[] = [];
  // Use first appearance so a later poster save cannot move an old
  // painting ahead of the most recent redraw.
  for (const entry of entries.sort((a, b) => a.time - b.time)) {
    if (!entry.paint) continue;
    const id = entry.paint.versionId ?? entry.id;
    if (seen.has(id)) continue;
    seen.add(id);
    versions.push({ id, time: entry.time, art: entry.paint });
  }
  return versions.reverse();
}
export type GalleryCopy = {
  works: Entry[];
  photos: Map<string, Blob>;
};

// Read the two stores together, even if another tab deletes a work mid-export.
export async function galleryCopy(): Promise<GalleryCopy> {
  await pendingDraft;
  const t = (await db()).transaction(["works", "photos"]);
  const photos = t.objectStore("photos");
  const [works, keys, files] = await Promise.all([
    t.objectStore("works").getAll() as Promise<Entry[]>,
    photos.getAllKeys() as Promise<string[]>,
    photos.getAll() as Promise<Blob[]>,
    t.done,
  ]);
  return { works, photos: new Map(keys.map((key, i) => [key, files[i]])) };
}

export function additions(current: Entry[], incoming: Entry[]) {
  // The initial save replaces an upload draft under the same id. Keep both
  // revisions when merging a pre-save backup with a post-save gallery.
  const revision = (e: Entry) => e.id.split("~")[0] + "~" + e.time;
  const seen = new Set(current.map(revision));
  const ids = new Set(current.map((e) => e.id));
  const result: Entry[] = [];
  for (const entry of incoming) {
    const key = revision(entry);
    if (seen.has(key)) continue;
    const id = ids.has(entry.id) ? key : entry.id;
    result.push({ ...entry, id });
    ids.add(id);
    seen.add(key);
  }
  return result;
}

export async function mergeGallery(copy: GalleryCopy) {
  // Recheck after confirmation under the write lock. Decode/ZIP work must
  // already be complete so that the browser cannot auto-commit between files.
  const t = (await db()).transaction(["works", "photos"], "readwrite");
  const works = t.objectStore("works"),
    photos = t.objectStore("photos");
  try {
    const incoming = additions(await works.getAll(), copy.works);
    for (const key of new Set(incoming.map((e) => e.source))) {
      if (!(await photos.count(key)))
        await photos.add(copy.photos.get(key)!, key);
    }
    for (const entry of incoming) await works.add(entry);
    await t.done;
    return incoming.length;
  } catch (error) {
    // A synchronous clone/quota error must roll back earlier inserts too.
    try {
      t.abort();
    } catch {
      /* already aborted */
    }
    await t.done.catch(() => {});
    throw Error(
      error instanceof DOMException && error.name === "QuotaExceededError"
        ? "浏览器空间不足，导入已撤销。请释放空间后重试，勿清除站点数据。"
        : "画廊写入失败，未导入任何作品。请检查浏览器的存储权限和剩余空间。",
    );
  }
}
export async function archive(entry: Entry, source: Blob) {
  await pendingDraft;
  const t = (await db()).transaction(["works", "photos"], "readwrite");
  if (!(await t.objectStore("photos").count(entry.source)))
    await t.objectStore("photos").put(source, entry.source);
  const works = t.objectStore("works");
  const existing: Entry | undefined = await works.get(entry.id);
  // Concurrent edits of one draft should both survive as separate versions.
  await works.put(existing?.paint ? { ...entry, id: uid() } : entry);
  await t.done;
}
export async function retrieve(entry: Entry): Promise<Blob> {
  const photo = await (await db()).get("photos", entry.source);
  if (!photo) throw Error("未找到原照。请检查当前浏览器的存储空间。");
  return photo;
}
export async function forget(entry: Entry) {
  const t = (await db()).transaction(["works", "photos"], "readwrite");
  await t.objectStore("works").delete(entry.id);
  if (!(await t.objectStore("works").index("bySource").count(entry.source)))
    await t.objectStore("photos").delete(entry.source);
  await t.done;
}
export async function api(path: string, data?: FormData | object) {
  const form = data instanceof FormData;
  const r = await fetch(
    "/api/" + path,
    data
      ? {
          method: "POST",
          headers: form
            ? { "X-Studio": "1" }
            : { "X-Studio": "1", "Content-Type": "application/json" },
          body: form ? data : JSON.stringify(data),
        }
      : { cache: "no-store" },
  );
  if (!r.ok) {
    const error = await r.json().catch(() => ({}));
    throw Error(
      typeof error.detail === "string"
        ? error.detail
        : "请求失败，请确认后端正在运行。",
    );
  }
  return r;
}
export function download(blob: Blob, title: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "日常入画-" + title + "." + (blob.type.split("/")[1] || "png");
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export function makeBlob(
  c: HTMLCanvasElement,
  type = "image/png",
  quality = 0.96,
): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob(
      (b) => (b ? resolve(b) : reject(Error("设备内存不足，无法导出图像。"))),
      type,
      quality,
    ),
  );
}
export function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.round(w);
  c.height = Math.round(h);
  return c;
}
export async function scale(blob: Blob, side: number) {
  const im = await createImageBitmap(blob, { imageOrientation: "from-image" });
  const f = Math.min(1, side / Math.max(im.width, im.height));
  const c = canvas(im.width * f, im.height * f);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(im, 0, 0, c.width, c.height);
  im.close();
  return c;
}
export async function clean(blob: Blob) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(blob.type) ||
    blob.size > 20 * 1024 * 1024
  )
    throw Error("请选择 20 MB 以内的 JPG、PNG 或 WebP 照片。");
  const c = await scale(blob, 4096).catch(() => {
    throw Error("这张照片无法解码，请换一张试试。");
  });
  if (Math.min(c.width, c.height) < 12)
    throw Error("照片太小，请换一张清晰的照片。");
  return makeBlob(c, "image/jpeg", 0.96);
}
export const uid = () =>
  typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
        v.toString(16).padStart(2, "0"),
      ).join("");
