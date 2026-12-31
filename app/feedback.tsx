import { useEffect, useState } from "react";
import { ArrowRight, Check, Columns2, Download, Sparkles } from "lucide-react";
import { Modal, providerNames, useImage } from "./panels";
import {
  api,
  download,
  feedbackKeys,
  makeBlob,
  paintVersions,
  scale,
  type Catalog,
  type Feedback,
  type Painting,
  type Provider,
} from "./studio";

const choices: Record<Feedback, [string, string]> = {
  photo: ["太像照片", "概括背景碎纹"],
  marks: ["笔触不明显", "拉开笔触尺度"],
  subject: ["主体失真", "加强轮廓和五官"],
  palette: ["色彩不协调", "统一色调"],
  style: ["画风不准确", "强化流派特征"],
};

function directions(keys: Feedback[]) {
  return keys.map((key) => choices[key][1]).join("、");
}

function styleName(art: Painting, catalog: Catalog) {
  const style = art.style === "impasto" ? art.style : art.match.style;
  return (
    catalog.styles.find((s) => s.id === style)?.name ??
    art.work?.movement ??
    "艺术转绘"
  );
}

function Version({
  art,
  title,
  catalog,
}: {
  art: Painting;
  title: string;
  catalog: Catalog;
}) {
  const url = useImage(art.image);
  const controls = art.controls;
  return (
    <figure>
      <img src={url} alt={title} />
      <figcaption>
        <strong>
          {title} · {styleName(art, catalog)}
        </strong>
        {art.model}
        {controls && (
          <span>
            强度 {controls.expression} · 保真度 {controls.fidelity}
          </span>
        )}
        {!!controls?.feedback?.length && (
          <span>{directions(controls.feedback)}</span>
        )}
      </figcaption>
    </figure>
  );
}

type VersionsProps = {
  source: string;
  art: Painting;
  unsaved?: Painting;
  catalog: Catalog;
};

function Versions({
  source,
  art,
  unsaved,
  catalog,
  close,
}: VersionsProps & { close: () => void }) {
  type History = Awaited<ReturnType<typeof paintVersions>>;
  const [entries, setEntries] = useState<History>();
  const [index, choose] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    paintVersions(source, art.versionId)
      .catch((): History => {
        if (active) setFailed(true);
        return [];
      })
      .then((list) => {
        if (!active) return;
        if (unsaved?.versionId && !list.some((e) => e.id === unsaved.versionId))
          list.unshift({ id: unsaved.versionId, art: unsaved, time: 0 });
        setEntries(list);
      });
    return () => {
      active = false;
    };
  }, [source, art.versionId, unsaved]);
  const other = entries?.[index];
  return (
    <Modal title="版本对比" wide close={close}>
      {failed && <p role="alert">无法读取本地画廊。</p>}
      {entries && other ? (
        <>
          <div className="version-tools">
            <select
              aria-label="选择对比版本"
              value={index}
              onChange={(e) => choose(Number(e.target.value))}
            >
              {entries.map(({ id, art, time }, i) => (
                <option key={id} value={i}>
                  {time
                    ? new Date(time).toLocaleString("zh-CN", { hour12: false })
                    : "上次预览 · 未保存"}{" "}
                  · {styleName(art, catalog)} · {art.model}
                </option>
              ))}
            </select>
            <button
              className="small-link"
              onClick={() => download(other.art.image, "对比版本")}
            >
              <Download size={15} />
              下载此版
            </button>
          </div>
          <div className="version-images">
            <Version
              key={other.id}
              art={other.art}
              title="对比版本"
              catalog={catalog}
            />
            <Version art={art} title="当前作品" catalog={catalog} />
          </div>
        </>
      ) : (
        !failed && (
          <p>
            {entries
              ? "这张原照还没有其他版本。重画并保存后，可以在这里并排查看。"
              : "正在读取本地画廊…"}
          </p>
        )
      )}
    </Modal>
  );
}

type Review = { summary: string; issues: Feedback[]; provider: Provider };
type FeedbackProps = VersionsProps & {
  file: Blob;
  style: string;
  selected: Feedback[];
  change: (keys: Feedback[]) => void;
  vision: Provider;
  cost: string;
  configure: () => void;
  run: (message: string, task: () => Promise<void>) => Promise<void>;
  refresh: () => void;
};

export function RepaintFeedback({
  file,
  style,
  selected,
  change,
  vision,
  cost,
  configure,
  run,
  refresh,
  ...versions
}: FeedbackProps) {
  const { art } = versions;
  const [compare, setCompare] = useState(false);
  const [review, setReview] = useState<Review>();
  const [failure, setFailure] = useState("");
  const applied = art.controls?.feedback;
  const unchanged = selected.length && selected.join() === applied?.join();
  function assess() {
    if (vision === "local") return;
    run("正在对照原照与当前画作", async () => {
      setFailure("");
      try {
        const body = new FormData();
        body.append("provider", vision);
        body.append("style", style);
        body.append("work_id", String(art.match.id || 0));
        // Send only small, metadata-free copies for this optional call.
        for (const [key, blob] of [
          ["file", file],
          ["painting", art.image],
        ] as const)
          body.append(
            key,
            await makeBlob(await scale(blob, 768), "image/jpeg", 0.94),
            key + ".jpg",
          );
        const result = await (await api("critique", body)).json();
        setReview({ ...result, provider: vision });
      } catch (error) {
        setFailure(
          error instanceof Error ? error.message : "评画失败，当前作品已保留。",
        );
      } finally {
        refresh();
      }
    });
  }
  function toggle(key: Feedback) {
    change(
      feedbackKeys.filter((k) =>
        k === key ? !selected.includes(k) : selected.includes(k),
      ),
    );
  }
  return (
    <section className="repaint" aria-label="重绘反馈">
      <div className="title-row">
        <h3>哪里需要调整？</h3>
        <button className="small-link" onClick={() => setCompare(true)}>
          <Columns2 size={15} />
          对比版本
        </button>
      </div>
      {!!applied?.length && <p>本版已应用 · {directions(applied)}</p>}
      <div className="issue-list" role="group" aria-label="选择重绘问题">
        {feedbackKeys.map((key) => (
          <button
            key={key}
            aria-pressed={selected.includes(key)}
            title={choices[key][1]}
            onClick={() => toggle(key)}
          >
            {selected.includes(key) && <Check size={14} />}
            {choices[key][0]}
          </button>
        ))}
        {selected.length > 0 && (
          <button className="small-link" onClick={() => change([])}>
            清空
          </button>
        )}
      </div>
      <div aria-live="polite">
        {selected.length ? (
          <p>
            {unchanged
              ? "沿用本版调整，可增减选项后从原照重画。"
              : "下次重画会" + directions(selected) + "。"}
            {selected.includes("subject") && "可在「调整主体」中框选重点。"}
            <button
              className="small-link"
              onClick={() => {
                const submit = document.getElementById("paint-submit");
                submit?.scrollIntoView({ block: "center" });
                submit?.focus({ preventScroll: true });
              }}
            >
              前往绘制设置 <ArrowRight size={14} />
            </button>
          </p>
        ) : (
          <p>可多选。重画从原照开始，保留当前画作。</p>
        )}
      </div>
      <div className="review-action">
        {vision === "local" ? (
          <>
            <span>手动反馈在本地完成</span>
            <button className="small-link" onClick={configure}>
              <Sparkles size={14} />
              设置 AI 评画
            </button>
          </>
        ) : (
          <>
            <span>
              将原照和画作缩略图发给 {providerNames[vision]}，计 1 次分析。
              {cost}
            </span>
            <button className="small-link" onClick={assess}>
              <Sparkles size={14} />
              AI 评画
            </button>
          </>
        )}
      </div>
      {failure && (
        <p className="review-error" role="alert">
          {failure}
        </p>
      )}
      {review && (
        <div className="critique" role="status">
          <p>
            {providerNames[review.provider]} ·{" "}
            {styleName(art, versions.catalog)} · {review.summary}
          </p>
          {review.issues.length > 0 && (
            <p>
              建议调整 · {directions(review.issues)}{" "}
              <button
                className="small-link"
                disabled={review.issues.every((key) => selected.includes(key))}
                onClick={() =>
                  change(
                    feedbackKeys.filter(
                      (key) =>
                        selected.includes(key) || review.issues.includes(key),
                    ),
                  )
                }
              >
                采纳建议
              </button>
            </p>
          )}
        </div>
      )}
      {compare && <Versions {...versions} close={() => setCompare(false)} />}
    </section>
  );
}
