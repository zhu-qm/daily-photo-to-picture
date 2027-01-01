import {
  BlobReader,
  BlobWriter,
  TextReader,
  TextWriter,
  ZipReader,
  ZipWriter,
  type FileEntry,
} from "@zip.js/zip.js/lib/zip-core-custom.js";
import { z } from "zod";
import {
  defaultFrame,
  feedbackKeys,
  galleryCopy,
  type Catalog,
  type Entry,
  type GalleryCopy,
} from "./studio";

// Only the in-app gallery loads these codecs. Keep JPEG/PNG bytes intact and
// store them without deflate so the ZIP can also be browsed without the app.
const manifestName = "gallery.json";
const maxImage = 64 * 1024 * 1024;
const maxManifest = 16 * 1024 * 1024;
const types = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
const uuid = "[0-9a-f]{32}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
const id = z.string().regex(new RegExp("^(" + uuid + ")$"));
const entryId = z.string().regex(new RegExp("^(" + uuid + ")(~[0-9]+)?$"));
const timestamp = z.int().positive().max(8640000000000000);
const unit = z.number().min(0).max(1);
const region = z
  .tuple([unit, unit, unit, unit])
  .refine(([l, t, r, b]) => l < r && t < b)
  .optional();
const channel = z.int().min(0).max(255);
const palette = z.array(z.tuple([channel, channel, channel])).max(6);
const name = z.string().max(512);
const analysis = z.object({
  provider: z.enum(["local", "openai", "deepseek", "qwen"]),
  model: name,
  tags: z.array(name).max(25),
  scene: name.nullish(),
  focus: z.tuple([unit, unit]),
  features: z.object({
    colors: z.array(channel).length(27),
    values: z.array(channel).length(16),
    lines: z.array(channel).length(16),
    siglip2: z
      .string()
      .regex(/^[A-Za-z0-9+/]{1024}$/)
      .optional(),
    texture: channel.optional(),
    palette: palette.optional(),
  }),
});
const control = z.int().min(0).max(100);
const controls = z.object({
  expression: control,
  fidelity: control,
  feedback: z
    .array(z.enum(feedbackKeys))
    .max(feedbackKeys.length)
    .refine((keys) => new Set(keys).size === keys.length)
    .optional(),
});
const match = z.object({
  id: z.int().positive().nullable(),
  style: name,
  reason: name,
  palette,
  basis: z.enum(["内容", "构图", "意境", "局部"]).optional(),
});
const painting = z.object({
  focus: z.tuple([unit, unit]).optional(),
  region,
  versionId: entryId.optional(),
  controls: controls.optional(),
  image: name,
  aligned: z.boolean().optional(),
  pinned: z.boolean().optional(),
  model: name,
  style: name,
  match,
  guide: z
    .object({
      palette: palette.min(3),
      strength: z.number().min(0.1).max(0.5),
      stroke: z.number().min(0.65).max(1.6),
      direction: z.enum(["contour", "horizontal", "vertical", "diagonal"]),
    })
    .optional(),
});
const savedEntry = z.object({
  id: entryId,
  source: id,
  time: timestamp,
  thumb: name,
  mode: z.enum(["paint", "poster"]),
  subject: name,
  analysis: analysis.optional(),
  analyses: z
    .object({
      local: analysis.optional(),
      deepseek: analysis.optional(),
      openai: analysis.optional(),
    })
    .optional(),
  draft: z.object({ pinned: match.optional(), controls, region }).optional(),
  language: z.enum(["auto", "zh", "ja", "en", "fr", "none"]),
  frame: z.object({
    fit: z.enum(["contain", "cover"]),
    x: unit,
    y: unit,
    size: z.number().min(0.7).max(1.2),
  }),
  caption: z.string().optional(),
  illustration: z
    .object({
      image: name,
      cloud: z.boolean().optional(),
      region,
      version: z.int().nonnegative().optional(),
    })
    .optional(),
  poem: name.optional(),
  paint: painting.optional(),
  style: name,
});
const manifest = z.object({
  format: z.literal("daily-photo-to-picture"),
  version: z.literal(1),
  created: timestamp,
  works: z.array(savedEntry).min(1),
});

class BackupError extends Error {}
function check(ok: unknown): asserts ok {
  if (!ok)
    throw new BackupError(
      "备份内容不完整或格式不兼容。请选择工作室导出的原始 ZIP 文件。",
    );
}

function validate(doc: z.infer<typeof manifest>, catalog: Catalog) {
  const ids = new Set<string>();
  for (const entry of doc.works) {
    const [base, version] = entry.id.split("~");
    const key = base + "~" + entry.time;
    check(!ids.has(key) && (!version || entry.id === key));
    ids.add(key);
    check(
      entry.style === "auto" ||
        catalog.styles.some((s) => s.id === entry.style),
    );
    if (entry.analyses) {
      for (const [provider, a] of Object.entries(entry.analyses))
        check(!a || a.provider === provider);
    }
    if (entry.draft) {
      check(!entry.paint);
      const picked = entry.draft.pinned;
      if (picked) {
        const original = catalog.works.find((w) => w.id === picked.id);
        check(
          original &&
            (entry.style === "auto" ? original.style : entry.style) ===
              picked.style &&
            (picked.style === original.style ||
              (picked.style === "impasto" &&
                ["post", "impression"].includes(original.style))),
        );
      }
    }
    if (entry.paint) {
      const style = entry.paint.match.style;
      check(
        entry.paint.style === "auto" ||
          catalog.styles.some((s) => s.id === entry.paint?.style),
      );
      check(
        catalog.styles.some((s) => s.id === style) ||
          catalog.works.some((w) => w.style === style),
      );
    }
    check(!entry.illustration || (entry.paint && entry.mode === "poster"));
    if (entry.poem !== undefined)
      check(catalog.poems.some((p) => p.id === entry.poem));
    if (entry.paint?.match.id != null)
      check(catalog.works.some((w) => w.id === entry.paint?.match.id));
  }
}

export async function exportGallery(catalog: Catalog) {
  const { works, photos } = await galleryCopy();
  if (!works.length) throw Error("画廊还没有可备份的作品。");
  const files = new Map<string, Blob>();
  function add(path: string, file?: Blob) {
    const ext = Object.entries(types).find(
      ([, mime]) => mime === file?.type,
    )?.[0];
    if (!file || !file.size || file.size > maxImage || !ext)
      throw Error("部分作品缺少可用的图片，未生成不完整的备份。请先检查画廊。");
    const fileName = path + "." + ext;
    files.set(fileName, file);
    return fileName;
  }
  for (const source of new Set(works.map((e) => e.source)))
    add("photos/" + source, photos.get(source));

  const parsed = manifest.safeParse({
    format: "daily-photo-to-picture",
    version: 1,
    created: Date.now(),
    works: works.map((e) => {
      const dir = "works/" + e.id + "/";
      return {
        ...e,
        frame: e.frame?.fit ? e.frame : defaultFrame,
        thumb: add(dir + "thumb", e.thumb),
        poem: e.poem?.id,
        paint: e.paint && {
          ...e.paint,
          image: add(dir + "painting", e.paint.image),
        },
        illustration: e.illustration && {
          ...e.illustration,
          image: add(dir + "illustration", e.illustration.image),
        },
      };
    }),
  });
  if (!parsed.success)
    throw Error("画廊中有无法识别的记录，未生成备份。请保留当前浏览器数据。");
  validate(parsed.data, catalog);
  const json = JSON.stringify(parsed.data);
  if (new Blob([json]).size > maxManifest)
    throw Error("作品信息量超过单个备份的上限，请保留浏览器数据。");
  const writer = new ZipWriter(new BlobWriter("application/zip"), {
    level: 0,
    useWebWorkers: false,
  });
  await writer.add(manifestName, new TextReader(json));
  for (const [path, file] of files)
    await writer.add(path, new BlobReader(file));
  return { blob: await writer.close(), count: works.length };
}

export type PendingImport = GalleryCopy & { created: number };

export async function inspectBackup(
  file: File,
  catalog: Catalog,
): Promise<PendingImport> {
  const reader = new ZipReader(new BlobReader(file), {
    checkCrc32: true,
    checkOverlappingEntry: true,
    useWebWorkers: false,
  });
  try {
    const files = new Map<string, FileEntry>();
    let bytes = 0;
    for await (const item of reader.getEntriesGenerator()) {
      bytes += item.uncompressedSize;
      check(
        !item.directory &&
          !item.encrypted &&
          item.compressionMethod === 0 &&
          item.uncompressedSize > 0 &&
          item.uncompressedSize <= maxImage &&
          bytes <= file.size &&
          !files.has(item.filename),
      );
      files.set(item.filename, item);
    }
    const index = files.get(manifestName);
    check(index && index.uncompressedSize <= maxManifest);
    files.delete(manifestName);
    const doc = manifest.parse(
      JSON.parse(await index.getData(new TextWriter())),
    );
    validate(doc, catalog);

    async function image(path: string, stem: string) {
      const ext = path.slice(stem.length + 1);
      const asset = files.get(path);
      check(asset && path === stem + "." + ext && Object.hasOwn(types, ext));
      files.delete(path);
      const blob = await asset.getData(
        new BlobWriter(types[ext as keyof typeof types]),
      );
      const bitmap = await createImageBitmap(blob);
      bitmap.close();
      return blob;
    }

    const photos = new Map<string, Blob>();
    const works: Entry[] = [];
    for (const e of doc.works) {
      if (!photos.has(e.source)) {
        const stem = "photos/" + e.source;
        const path = Object.keys(types)
          .map((ext) => stem + "." + ext)
          .find((path) => files.has(path));
        check(path);
        photos.set(e.source, await image(path, stem));
      }
      const dir = "works/" + e.id + "/";
      // Only resolve artwork images and links from our installed catalog.
      const work = catalog.works.find((w) => w.id === e.paint?.match.id);
      works.push({
        ...e,
        thumb: await image(e.thumb, dir + "thumb"),
        poem: catalog.poems.find((p) => p.id === e.poem),
        paint: e.paint && {
          ...e.paint,
          work,
          image: await image(e.paint.image, dir + "painting"),
        },
        illustration: e.illustration && {
          ...e.illustration,
          image: await image(e.illustration.image, dir + "illustration"),
        },
      });
    }
    check(files.size === 0);
    return {
      works: works.sort((a, b) => b.time - a.time),
      photos,
      created: doc.created,
    };
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw Error(
      "无法读取画廊备份。请检查 ZIP 是否完整，并使用兼容的工作室版本。",
    );
  } finally {
    await reader.close();
  }
}
