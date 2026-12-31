import { useRef, useState, type PointerEvent } from "react";
import { ScanLine, RotateCcw } from "lucide-react";
import { Modal } from "./panels";
import { focusOf, type SubjectRegion } from "./studio";

type Point = [number, number];
type Props = {
  src: string;
  automatic: Point;
  region?: SubjectRegion;
  painting: boolean;
  hint: string;
  apply: (area?: SubjectRegion) => void;
};
type Gesture = {
  id: number;
  start: Point;
  original?: SubjectRegion;
  moving: boolean;
  corner?: string;
};
const clamp = (n: number, max = 1) => Math.max(0, Math.min(n, max));
const percent = (n: number) => n * 100 + "%";
function locate([x, y]: Point) {
  const row = y < 1 / 3 ? "上" : y > 2 / 3 ? "下" : "中";
  return x < 1 / 3
    ? "左" + row
    : x > 2 / 3
      ? "右" + row
      : row === "中"
        ? "中央"
        : row + "方";
}
function around(x: number, y: number, w = 0.25, h = 0.25): SubjectRegion {
  const left = clamp(x - w / 2, 1 - w),
    top = clamp(y - h / 2, 1 - h);
  return [left, top, left + w, top + h];
}

export function FocusControl(props: Props) {
  const [open, setOpen] = useState(false);
  const { region, automatic } = props;
  return (
    <>
      <button
        className="focus-control"
        aria-label="调整主体"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <ScanLine size={18} />
        主体保护
        <span>
          {region ? "手动" : "自动"} · {locate(focusOf(region, automatic))}
        </span>
        <strong>调整</strong>
      </button>
      {open && <FocusEditor {...props} close={() => setOpen(false)} />}
    </>
  );
}

function FocusEditor({
  src,
  region,
  automatic,
  painting,
  hint,
  apply,
  close,
}: Props & { close: () => void }) {
  const [draft, setDraft] = useState(region);
  const drag = useRef<Gesture | null>(null);
  function point(event: PointerEvent<HTMLDivElement>): Point {
    const box = event.currentTarget.getBoundingClientRect();
    return [
      clamp((event.clientX - box.left) / box.width),
      clamp((event.clientY - box.top) / box.height),
    ];
  }
  function update(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    const [x, y] = point(event),
      [sx, sy] = gesture.start;
    const area = gesture.original;
    if (gesture.corner && area) {
      const [l, t, r, b] = area;
      const west = gesture.corner.endsWith("w");
      const north = gesture.corner.startsWith("n");
      const next: SubjectRegion = [l, t, r, b];
      const min = 0.02;
      if (west) next[0] = clamp(l + x - sx, r - min);
      else next[2] = Math.max(l + min, clamp(r + x - sx));
      if (north) next[1] = clamp(t + y - sy, b - min);
      else next[3] = Math.max(t + min, clamp(b + y - sy));
      setDraft(next);
    } else if (gesture.moving && area) {
      const [cx, cy] = focusOf(area);
      setDraft(
        around(cx + x - sx, cy + y - sy, area[2] - area[0], area[3] - area[1]),
      );
    } else if (Math.max(Math.abs(x - sx), Math.abs(y - sy)) < 0.015) {
      setDraft(around(sx, sy));
    } else {
      setDraft(
        around(
          (sx + x) / 2,
          (sy + y) / 2,
          Math.max(0.02, Math.abs(x - sx)),
          Math.max(0.02, Math.abs(y - sy)),
        ),
      );
    }
  }
  const [cx, cy] = focusOf(draft, automatic);
  const w = draft ? draft[2] - draft[0] : 0.25,
    h = draft ? draft[3] - draft[1] : 0.25;
  return (
    <Modal wide title="调整主体" close={close}>
      <p>
        {painting
          ? "请在转绘作品上标出要保留的主体。"
          : "请在原照上标出要保留的主体。"}
        拖动框选，轻点快速选中。拖动框内可移动，拖动四角可缩放。选区不会裁切画面。
      </p>
      <div className="focus-stage">
        <div
          className="focus-image"
          tabIndex={0}
          role="group"
          aria-label="主体选区"
          aria-describedby="focus-help"
          onPointerDown={(e) => {
            if (drag.current || !e.isPrimary || e.button !== 0) return;
            const start = point(e);
            const [x, y] = start;
            const moving =
              !!draft &&
              x > draft[0] &&
              x < draft[2] &&
              y > draft[1] &&
              y < draft[3];
            // The four 24px handles can overlap on a small phone selection.
            // Reserve its centre for moving and choose the nearest corner
            // elsewhere, regardless of which overlapping handle is on top.
            let corner = (e.target as HTMLElement).dataset.corner;
            if (corner && draft) {
              const bounds = e.currentTarget.getBoundingClientRect();
              const tiny = w * bounds.width < 24 || h * bounds.height < 24;
              if (tiny)
                corner =
                  moving &&
                  Math.abs(x - cx) < w * 0.33 &&
                  Math.abs(y - cy) < h * 0.33
                    ? undefined
                    : (y < cy ? "n" : "s") + (x < cx ? "w" : "e");
            }
            drag.current = {
              id: e.pointerId,
              start,
              original: draft,
              moving,
              corner,
            };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={update}
          onPointerUp={(e) => {
            if (drag.current?.id !== e.pointerId) return;
            update(e);
            drag.current = null;
          }}
          onLostPointerCapture={(e) => {
            if (drag.current?.id !== e.pointerId) return;
            setDraft(drag.current.original);
            drag.current = null;
          }}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 0.05 : 0.01;
            const dx =
              e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
            const dy =
              e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
            const scale =
              e.key === "+" || e.key === "=" ? 1.1 : e.key === "-" ? 0.9 : 1;
            if (!dx && !dy && scale === 1) return;
            e.preventDefault();
            setDraft(
              around(
                cx + dx,
                cy + dy,
                Math.max(0.02, clamp(w * scale)),
                Math.max(0.02, clamp(h * scale)),
              ),
            );
          }}
        >
          <img
            src={src}
            alt={painting ? "转绘作品" : "原始照片"}
            draggable={false}
          />
          {draft ? (
            <span
              className="focus-box"
              style={{
                left: percent(draft[0]),
                top: percent(draft[1]),
                width: percent(w),
                height: percent(h),
              }}
            >
              {["nw", "ne", "sw", "se"].map((corner) => (
                <span key={corner} data-corner={corner} aria-hidden="true" />
              ))}
            </span>
          ) : (
            <span
              className="focus-dot"
              style={{ left: percent(cx), top: percent(cy) }}
            />
          )}
        </div>
      </div>
      <div className="focus-meta">
        <strong aria-live="polite">
          {draft
            ? "手动选区 · " +
              Math.round(w * 100) +
              "% × " +
              Math.round(h * 100) +
              "%"
            : "自动焦点 · " + locate(automatic)}
        </strong>
        <button disabled={!draft} onClick={() => setDraft(undefined)}>
          <RotateCcw size={15} />
          恢复自动
        </button>
      </div>
      <p id="focus-help" className="subdued">
        {hint} 可用方向键移动选区，＋ / − 调整大小。
      </p>
      <div className="actions">
        <button onClick={close}>取消</button>
        <button
          className="primary"
          onClick={() => {
            apply(draft);
            close();
          }}
        >
          应用选区
        </button>
      </div>
    </Modal>
  );
}
