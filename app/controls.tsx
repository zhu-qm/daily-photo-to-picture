import { ExternalLink, RefreshCcw, RotateCcw } from "lucide-react";
import {
  defaultControls,
  languages,
  type PaintControls,
  type Frame,
  type Poem,
} from "./studio";

export function BrushControls({
  controls,
  setControls,
  changedControls,
}: {
  controls: PaintControls;
  setControls: (values: PaintControls) => void;
  changedControls: boolean;
}) {
  return (
    <div className="brush-controls" role="group" aria-label="画法调节">
      <div className="title-row">
        <strong>画法调节</strong>
        <button
          className="small-link"
          onClick={() => setControls({ ...controls, ...defaultControls })}
          disabled={
            controls.expression === defaultControls.expression &&
            controls.fidelity === defaultControls.fidelity
          }
        >
          <RotateCcw size={13} />
          恢复默认
        </button>
      </div>
      {(["expression", "fidelity"] as const).map((key) => {
        const value = controls[key];
        const title = key === "expression" ? "转绘强度" : "主体保真度";
        const words =
          key === "expression"
            ? ["细腻", "鲜明", "写意"]
            : ["概括", "均衡", "精细"];
        const word = words[value < 35 ? 0 : value < 70 ? 1 : 2];
        return (
          <label key={key}>
            <span>{title}</span>
            <input
              type="range"
              min="0"
              max="100"
              step="5"
              value={value}
              aria-label={title}
              aria-valuetext={word + " " + value}
              onChange={(e) =>
                setControls({
                  ...controls,
                  [key]: Number(e.target.value),
                })
              }
            />
            <span className="brush-value">
              {word} <b>{value}</b>
            </span>
          </label>
        );
      })}
      <small>
        {changedControls
          ? "新参数将在重画时生效，当前作品和海报保持原样。"
          : "强度决定用笔和色块的变化，保真度控制轮廓与细节。"}
      </small>
    </div>
  );
}

export function FrameControls({
  frame,
  setFrame,
}: {
  frame: Frame;
  setFrame: (values: Frame) => void;
}) {
  return (
    <div className="options">
      <label>
        上半幅
        <select
          aria-label="原照取景"
          value={frame.fit}
          onChange={(e) =>
            setFrame({
              ...frame,
              fit: e.target.value as Frame["fit"],
              x: 0.5,
              y: 0.5,
            })
          }
        >
          <option value="contain">保留完整原照</option>
          <option value="cover">铺满并调整取景</option>
        </select>
      </label>
      <label>
        插画大小
        <input
          type="range"
          min=".7"
          max="1.2"
          step=".05"
          value={frame.size}
          aria-label="插画大小"
          onChange={(e) => setFrame({ ...frame, size: +e.target.value })}
        />
        <button
          title="重置插画大小"
          aria-label="重置插画大小"
          onClick={() => setFrame({ ...frame, size: 1 })}
        >
          <RotateCcw size={15} />
        </button>
      </label>
    </div>
  );
}

export function Lettering({
  caption,
  setCaption,
  captionError,
  autoLabel,
  language,
  setLanguage,
  poem,
  openSource,
  changePoem,
}: {
  caption: string;
  setCaption: (v: string) => void;
  captionError: boolean;
  autoLabel: string;
  language: string;
  setLanguage: (v: string) => void;
  poem?: Poem;
  openSource: () => void;
  changePoem?: () => void;
}) {
  return (
    <div className="lettering">
      <div className="title-row">
        <label htmlFor="caption">海报题字</label>
        {caption.trim() ? (
          <button className="small-link" onClick={() => setCaption("")}>
            清空题字
          </button>
        ) : (
          <select
            aria-label="自动题字"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
          >
            {Object.entries(languages).map(([k, n]) => (
              <option value={k} key={k}>
                {n}
              </option>
            ))}
          </select>
        )}
      </div>
      <textarea
        id="caption"
        rows={2}
        value={caption}
        aria-invalid={captionError}
        placeholder={autoLabel || "写一两行短句，或保留空白"}
        onChange={(e) => setCaption(e.target.value)}
      />
      {captionError ? (
        <small role="alert">请精简至两行以内，每行最多 32 个字符。</small>
      ) : caption.trim() ? (
        <small>已用你的题字，可换行一次。</small>
      ) : poem && autoLabel ? (
        <div className="verse attribution">
          <button onClick={openSource} title="查看出处" aria-label="查看出处">
            <span>
              {poem.author} · <span>{poem.title}</span>
            </span>
            <ExternalLink size={13} />
          </button>
          {changePoem && (
            <button onClick={changePoem}>
              <RefreshCcw size={13} />
              换一句
            </button>
          )}
        </div>
      ) : (
        <small>
          {language === "none"
            ? "当前无字，输入内容即可题字。"
            : "这幅插画暂留空白，也可以自己题字。"}
        </small>
      )}
    </div>
  );
}
