"use client";
import { useEffect, useState, useRef } from "react";
import {
  BookOpen,
  Check,
  ChevronsLeftRight,
  Download,
  ExternalLink,
  ImagePlus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { PendingImport } from "./backup";
import {
  type Artwork,
  type Catalog,
  type Entry,
  type Provider,
  type Settings,
  cloudProviders,
  additions,
  download,
  historyList,
  mergeGallery,
  forget,
  modes,
} from "./studio";

export function useImage(file?: Blob) {
  const [url, set] = useState<string>();
  useEffect(() => {
    if (!file) {
      set(undefined);
      return;
    }
    const s = URL.createObjectURL(file);
    set(s);
    return () => URL.revokeObjectURL(s);
  }, [file]);
  return url;
}
export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className={wide ? "wide" : ""}
      ref={ref}
      onCancel={close}
      aria-label={title}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="dialog-body">
        <div className="title-row">
          <h2>{title}</h2>
          <button className="icon" aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Viewer({
  original,
  image,
  compare,
}: {
  original?: string;
  image?: string;
  compare: boolean;
}) {
  const [slider, setSlider] = useState(50);
  return (
    <div className="viewer">
      <img src={image || original} alt={image ? "转绘结果" : "原始照片"} />
      {image && compare && (
        <>
          <img
            className="original"
            src={original}
            style={{ clipPath: "inset(0 " + (100 - slider) + "% 0 0)" }}
            alt="原始照片"
          />
          <div className="slider-bar" style={{ left: slider + "%" }}>
            <ChevronsLeftRight size={24} />
          </div>
          <input
            className="comparison"
            aria-label="原图对比位置"
            type="range"
            min={0}
            max={100}
            value={slider}
            onChange={(e) => setSlider(+e.target.value)}
          />
          <span>原图</span>
          <span>转绘</span>
        </>
      )}
    </div>
  );
}

export function Detail({
  work,
  reason,
  close,
}: {
  work: Artwork;
  reason?: string;
  close: () => void;
}) {
  const [full, set] = useState(false);
  return (
    <Modal wide title={work.title} close={close}>
      <div className={"detail " + (full ? "expanded" : "")}>
        <button
          className="detail-art"
          onClick={() => set(!full)}
          aria-label="放大或还原原作"
        >
          <img src={work.src} alt={work.original} />
        </button>
        <section>
          <span className="subdued">
            {work.movement} · {work.date}
          </span>
          <p className="foreign">{work.original}</p>
          {work.technique && (
            <p className="subdued">原作媒材 · {work.technique}</p>
          )}
          {reason && (
            <>
              <h3>为什么匹配这幅画</h3>
              <p>{reason}</p>
            </>
          )}
          <h3>画法观察</h3>
          <p>{work.brush}</p>
          {work.brushwork && (
            <>
              <h3>转绘用笔 · {work.brushwork.label}</h3>
              <p>{work.brushwork.instruction}</p>
            </>
          )}
          <h3>认识画家 · {work.author}</h3>
          <p>{work.bio}</p>
          <small>{work.artist}</small>
          <a target="_blank" rel="noreferrer" href={work.link}>
            {work.museum} · 查看馆藏 <ExternalLink size={14} />
          </a>
        </section>
      </div>
    </Modal>
  );
}
export const providerNames: Record<Provider, string> = {
  local: "本地体验",
  openai: "OpenAI",
  deepseek: "DeepSeek",
};
export function SelectProvider({
  value,
  settings,
  onChange,
  role,
}: {
  value: Provider;
  settings?: Settings;
  onChange: (v: Provider) => void;
  role: "vision" | "image";
}) {
  return (
    <select
      aria-label={role === "image" ? "转绘模型" : "分析模型"}
      value={value}
      onChange={(e) => onChange(e.target.value as Provider)}
    >
      <option value="local">
        {role === "image" ? "本地画笔 · 预览" : "本地题材与光色"}
      </option>
      {settings &&
        cloudProviders.map((id) => (
          <option key={id} disabled={!settings[id].ready} value={id}>
            {role === "image"
              ? id === "openai"
                ? "OpenAI 整幅重绘"
                : "DeepSeek 指导 · 本地预览"
              : providerNames[id] + " · " + settings[id][role]}
            {!settings[id].ready && "（未配置）"}
          </option>
        ))}
    </select>
  );
}
export function SettingsDialog({
  settings,
  vision,
  image,
  pick,
  close,
}: {
  settings?: Settings;
  vision: Provider;
  image: Provider;
  pick: (k: "vision" | "image", v: Provider) => void;
  close: () => void;
}) {
  return (
    <Modal title="模型设置" close={close}>
      <p>
        想要画家重新取舍细节，可用 DeepSeek 分析照片，再选 OpenAI 整幅重绘。
        单独选 DeepSeek
        指导习作时，它提供配色和笔触参数，由浏览器逐笔绘制。云端调用由所选账号计费。
      </p>
      <div className="options">
        <label>
          画面分析
          <SelectProvider
            role="vision"
            value={vision}
            onChange={(v) => pick("vision", v)}
            settings={settings}
          />
        </label>
        <label>
          艺术转绘
          <SelectProvider
            role="image"
            value={image}
            onChange={(v) => pick("image", v)}
            settings={settings}
          />
        </label>
      </div>
      {settings &&
        cloudProviders.map((id) => {
          const c = settings[id];
          const calls = c.usage.vision + c.usage.image;
          return (
            <div className="provider" key={c.label}>
              <strong>{c.label}</strong>
              <span>{c.ready ? "已配置" : "未配置"}</span>
              <small>
                今日分析 {c.usage.vision} 次 ·{" "}
                {id === "deepseek" ? "画法建议" : "转绘"} {c.usage.image} 次 ·{" "}
                {c.limit ? "每日上限 " + c.limit + " 次" : "未设次数上限"}
              </small>
              {!!c.limit && calls >= 0.8 * c.limit && (
                <b>
                  {calls >= c.limit ? "今日已达上限" : "今日调用次数接近上限"}
                </b>
              )}
              {c.cost?.vision > 0 && c.cost?.image > 0 && (
                <small>
                  今日估算 {c.cost.spent} {c.cost.currency}
                  {c.cost.budget > 0 ? " · 预算 " + c.cost.budget : ""}
                </small>
              )}
              {c.cost?.budget > 0 && c.cost.spent >= c.cost.budget * 0.8 && (
                <b>今日估算费用已达到预算的 80% 或以上</b>
              )}
            </div>
          );
        })}
      <p className="subdued">
        在项目 .env 中填写 DEEPSEEK_API_KEY 或
        OPENAI_API_KEY，重启后端并刷新。首次配置可复制 .env.example。用
        DAILY_CALL_LIMIT 设置每家服务的每日调用上限。次数含失败请求。
      </p>
      <button className="primary full" onClick={close}>
        <Check size={17} />
        完成
      </button>
    </Modal>
  );
}
function GalleryItem({
  entry,
  open,
  remove,
}: {
  entry: Entry;
  open: () => void;
  remove: () => void;
}) {
  const url = useImage(entry.thumb);
  const name =
    entry.mode === "poster"
      ? entry.caption?.trim().split("\n")[0] ||
        entry.poem?.title ||
        (entry.paint ? "无字海报" : "海报草稿")
      : entry.paint
        ? entry.paint.work?.title || "流派转绘"
        : "转绘草稿";
  return (
    <article className="item">
      <button onClick={open} className="thumb">
        <img alt={name} src={url} />
      </button>
      <div>
        <button onClick={open} className="gallery-name">
          {name}
          <small>
            {modes[entry.mode]} ·{" "}
            {new Date(entry.time).toLocaleString("zh-CN", {
              month: "numeric",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </small>
        </button>
        <button className="icon" aria-label="删除作品" onClick={remove}>
          <Trash2 size={17} />
        </button>
      </div>
    </article>
  );
}
function BackupThumb({ file }: { file: Blob }) {
  const url = useImage(file);
  return <img alt="" src={url} />;
}

export function Gallery({
  open,
  upload,
  close,
  fail,
  catalog,
  run,
  notify,
}: {
  open: (entry: Entry) => void;
  upload: () => void;
  close: () => void;
  fail: (e: unknown) => void;
  catalog: Catalog;
  run: (message: string, task: () => Promise<void>) => Promise<void>;
  notify: (message: string) => void;
}) {
  const [rows, set] = useState<Entry[]>(),
    [deleting, del] = useState<Entry>(),
    [pending, preview] = useState<PendingImport>();
  const picker = useRef<HTMLInputElement>(null);
  const incoming = pending ? additions(rows ?? [], pending.works) : [];
  useEffect(() => {
    historyList().then(set).catch(fail);
  }, []);
  function backup() {
    run("正在打包画廊，请保持页面打开", async () => {
      const { exportGallery } = await import("./backup");
      const { blob, count } = await exportGallery(catalog);
      const stamp = new Date().toLocaleDateString("sv-SE");
      download(blob, "画廊备份-" + stamp);
      notify(
        "已打包 " + count + " 件作品，请在下载中确认 ZIP 文件并妥善保管。",
      );
    });
  }
  function inspect(file: File) {
    run("正在核对作品和照片，请保持页面打开", async () => {
      const { inspectBackup } = await import("./backup");
      const copy = await inspectBackup(file, catalog);
      set(await historyList());
      preview(copy);
    });
  }
  function restore(copy: PendingImport) {
    preview(undefined);
    run("正在合并画廊", async () => {
      const added = await mergeGallery(copy);
      set(await historyList());
      const skipped = copy.works.length - added;
      notify(
        `已导入 ${added} 件作品${skipped ? "，跳过 " + skipped + " 件重复记录" : ""}。`,
      );
    });
  }
  return (
    <main className="inner gallery">
      <div className="title-row">
        <h1>我的画廊{rows && <small>{rows.length} 件</small>}</h1>
        <button className="primary" onClick={upload}>
          <ImagePlus size={17} />
          新建作品
        </button>
      </div>
      <div className="gallery-tools">
        <p>作品仅存于此浏览器。请定期备份，妥善保管含照片副本的 ZIP 文件。</p>
        <div>
          <button
            disabled={!rows?.length}
            onClick={backup}
            title="含照片副本、画作和编辑信息，请妥善保管"
          >
            <Download size={16} />
            导出备份
          </button>
          <button disabled={!rows} onClick={() => picker.current?.click()}>
            <Upload size={16} />
            导入备份
          </button>
          <input
            ref={picker}
            hidden
            type="file"
            accept=".zip,application/zip"
            aria-label="选择画廊备份"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) inspect(file);
            }}
          />
        </div>
      </div>
      {rows?.length === 0 && (
        <div className="empty">
          <BookOpen size={40} strokeWidth={1.25} />
          <h2>还没有收藏的作品</h2>
          <button onClick={close}>返回创作空间</button>
        </div>
      )}
      <div className="items">
        {rows?.map((e) => (
          <GalleryItem
            key={e.id}
            entry={e}
            open={() => open(e)}
            remove={() => del(e)}
          />
        ))}
      </div>
      {pending && (
        <Modal title="导入画廊备份" close={() => preview(undefined)}>
          <p>
            {new Date(pending.created).toLocaleDateString("zh-CN")} ·{" "}
            {pending.works.length} 件作品 · {pending.photos.size} 张原照
          </p>
          <div className="backup-strip">
            {(incoming.length ? incoming : pending.works)
              .slice(0, 4)
              .map((e) => (
                <BackupThumb file={e.thumb} key={e.id} />
              ))}
          </div>
          <p>
            {incoming.length
              ? `将新增 ${incoming.length} 件${pending.works.length > incoming.length ? "，跳过 " + (pending.works.length - incoming.length) + " 件重复记录" : ""}。已有作品全部保留。`
              : "这些作品已在画廊中，无需重复导入。"}
          </p>
          <div className="actions">
            <button onClick={() => preview(undefined)}>
              {incoming.length ? "取消" : "返回画廊"}
            </button>
            {!!incoming.length && (
              <button className="primary" onClick={() => restore(pending)}>
                确认导入
              </button>
            )}
          </div>
        </Modal>
      )}
      {deleting && (
        <Modal title="删除这件作品？" close={() => del(undefined)}>
          <p>此操作无法撤销，其他版本仍会保留。</p>
          <div className="actions">
            <button onClick={() => del(undefined)}>取消</button>
            <button
              className="primary"
              onClick={async () => {
                try {
                  await forget(deleting);
                  set(rows?.filter((e) => e.id !== deleting.id));
                  del(undefined);
                } catch (e) {
                  fail(e);
                }
              }}
            >
              确认删除
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
