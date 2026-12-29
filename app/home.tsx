"use client";
import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Brush,
  Check,
  ChevronsLeftRight,
  Expand,
  Sparkles,
  Upload,
} from "lucide-react";
import { Artwork, Catalog, Mode, samples } from "./studio";

export function Brand() {
  return (
    <span className="brand">
      <svg viewBox="0 0 52 52" width="45" height="45" aria-hidden="true">
        <defs>
          <clipPath id="seal">
            <circle cx="26" cy="26" r="24" />
          </clipPath>
        </defs>
        <g clipPath="url(#seal)">
          <circle cx="26" cy="26" r="24" fill="var(--accent)" />
          <path
            fill="#fff8e7"
            d="M-2 32L9 26l4 1 8-11 11 12 5-6 16 10-4 18H0Z"
          />
          <path
            fill="#293e38"
            d="M-2 34l12-6 3 1 7-9-2 8 4-2 4 5 8-2 3-4 16 13v13H-2Z"
          />
          <path
            fill="#fff6dc"
            d="M0 34l32 1-5 2 22 1-21 1 7 4-8 8h-9l12-8-10-4 4-2z"
          />
          <path
            fill="none"
            stroke="#fff6dc"
            strokeWidth="1.1"
            d="M24 12q3 0 4 2 1-3 5-3M33 16q2 .3 3 1.7 1-2 3.4-2.4"
          />
        </g>
      </svg>
      日常入画
    </span>
  );
}
export function StyleStrip({
  catalog,
  selection,
  choose,
  compact = false,
}: {
  catalog: Catalog;
  selection: string;
  choose: (s: string) => void;
  compact?: boolean;
}) {
  return (
    <section className={compact ? "style-strip compact" : "style-strip"}>
      <div className="section-head">
        <h2>转绘风格</h2>
        <span className="section-rule" />
        <button
          className={
            "auto impasto " + (selection === "impasto" ? "picked" : "")
          }
          aria-pressed={selection === "impasto"}
          title="在印象派和后印象派原作中匹配，用厚油彩重画"
          onClick={() => choose(selection === "impasto" ? "auto" : "impasto")}
        >
          <Brush size={15} />
          厚涂油画
        </button>
        <button
          className={"auto " + (selection === "auto" ? "picked" : "")}
          aria-pressed={selection === "auto"}
          onClick={() => choose("auto")}
        >
          <Sparkles size={15} />
          智能匹配{selection === "auto" && <Check size={15} />}
        </button>
      </div>
      <div className="style-list">
        {catalog.styles.map((s) => (
          <button
            key={s.id}
            aria-pressed={selection === s.id}
            className={selection === s.id ? "active" : ""}
            onClick={() => choose(selection === s.id ? "auto" : s.id)}
            title={s.note}
          >
            <span>
              <img alt="" src={s.cover} />
              {selection === s.id && <Check size={19} />}
            </span>
            {s.name}
          </button>
        ))}
      </div>
    </section>
  );
}

const tour = [436535, 95272, 45434, 136510, 435809, 125234, 437430, 131335];
const featured: Record<string, number> = {
  impasto: 436535,
  impression: 95272,
  ink: 142579,
  renaissance: 435809,
  baroque: 437881,
  ukiyo: 45434,
  bauhaus: 136592,
  abstract: 143278,
};
type Props = {
  mode: Mode;
  catalog: Catalog;
  selection: string;
  choose: (s: string) => void;
  upload: () => void;
  demo: () => void;
  sample: (s: string, v: string) => void;
  show: (w: Artwork) => void;
};
export function Home({
  mode,
  catalog,
  selection,
  choose,
  upload,
  demo,
  sample,
  show,
}: Props) {
  const [index, setIndex] = useState(0);
  const [override, setOverride] = useState<number>();
  const work = catalog.works.find((w) => w.id === (override || tour[index]));
  const example = override === -1;
  const isPaint = mode === "paint";
  function slide(step: number) {
    setOverride(undefined);
    setIndex((i) => (i + step + tour.length) % tour.length);
  }
  function select(style: string) {
    choose(style);
    setOverride(style === "retro" ? -1 : featured[style]);
    if (style === "auto" || !featured[style]) setIndex(0);
  }
  return (
    <main className="home inner">
      <div className="hero">
        <section className="welcome">
          <div className="kicker">
            <i />
            {isPaint ? "PHOTO TO ART" : "PHOTO & POETRY"}
          </div>
          <h1>
            {isPaint ? "让日常，" : "让生活，"}
            <em>{isPaint ? "入画" : "成诗"}</em>
            <b>
              日<br />常
            </b>
          </h1>
          <p>
            {isPaint ? (
              <>
                上传一张照片，寻找与它相似的名画，
                <br />
                让画家的笔触，重新描绘你的日常。
              </>
            ) : (
              <>
                选择一张照片，遇见一句契合的原诗，
                <br />
                将生活的片刻，珍藏成一张艺术海报。
              </>
            )}
          </p>
          <div className="upload-actions">
            <button className="primary upload" onClick={upload}>
              <Upload size={21} />
              上传照片
            </button>
            {isPaint && (
              <button className="small-link" onClick={demo}>
                <ChevronsLeftRight size={17} /> 看厚涂对比
              </button>
            )}
          </div>
          <div className="subdued hint">
            或拖放照片至此 <span>·</span> JPG / PNG / WebP，最大 20 MB
          </div>
          <div className="samples">
            <span>试试示例</span>
            <div>
              {samples.map(([s, v]) => (
                <button
                  title={v}
                  aria-label={"示例 · " + v}
                  onClick={() => sample(s, v)}
                  key={s}
                >
                  <img alt="" src={"/samples/" + s + ".jpg"} />
                </button>
              ))}
            </div>
          </div>
        </section>
        {isPaint ? (
          <div className="exhibit">
            {work && (
              <div className="print">
                {example ? (
                  <div className="art-crop">
                    <img src="/art/retro.svg" alt="复古未来原创风格示意" />
                  </div>
                ) : (
                  <button
                    className="art-crop"
                    onClick={() => show(work)}
                    aria-label="欣赏馆藏原作"
                  >
                    <img
                      key={work.src}
                      src={work.src}
                      alt={work.title}
                      className={"work-" + work.id}
                    />
                    <span className="enlarge">
                      <Expand size={17} />
                    </span>
                  </button>
                )}
                <div className="caption">
                  {example ? (
                    <span>复古未来 · 原创风格示意</span>
                  ) : (
                    <button onClick={() => show(work)}>
                      <strong>《{work.title}》</strong>
                      <span>
                        {work.author} · {work.date}
                      </span>
                    </button>
                  )}
                  <div>
                    <button aria-label="上一幅" onClick={() => slide(-1)}>
                      <ArrowLeft size={17} />
                    </button>
                    <button aria-label="下一幅" onClick={() => slide(1)}>
                      <ArrowRight size={17} />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div
            className="poster-demo"
            onClick={() => sample("lake", "湖光山色")}
          >
            <button className="demo-card demo-back">
              <img src="/samples/flowers.jpg" alt="花卉" />
              <i>Le jardin</i>
            </button>
            <button
              className="demo-card demo-front"
              aria-label="试用山居秋暝海报"
            >
              <img src="/samples/lake.jpg" alt="湖光山色" />
              <div>
                <strong>
                  空山新雨后，
                  <br />
                  天气晚来秋。
                </strong>
                <small>王维 · 山居秋暝</small>
              </div>
            </button>
          </div>
        )}
      </div>
      {isPaint ? (
        <StyleStrip catalog={catalog} selection={selection} choose={select} />
      ) : (
        <section className="poster-info">
          <h2>从一张照片，到一首诗</h2>
          <div>
            {["原照取景", "多语种原诗", "版式微调", "高清导出"].map((v, i) => (
              <span key={v}>
                <em>0{i + 1}</em>
                {v}
              </span>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
