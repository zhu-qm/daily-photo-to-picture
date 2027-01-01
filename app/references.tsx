import { ArrowRight, Check } from "lucide-react";
import type { Artwork, Match } from "./studio";

export function References({
  selected,
  candidates,
  works,
  pinned,
  select,
  detail,
  painted,
}: {
  selected: Match;
  candidates?: Match[];
  works: Artwork[];
  pinned?: Match;
  select: (match?: Match) => void;
  detail: (work: Artwork, reason: string) => void;
  painted?: Match;
}) {
  const current = works.find((w) => w.id === selected.id);
  if (!current) return <p className="no-reference">{selected.reason}</p>;
  const suggested = candidates ?? [selected];
  // A later analysis may have moved the chosen work out of the top three.
  const options =
    pinned && !suggested.some((m) => m.id === pinned.id)
      ? [pinned, ...suggested.slice(0, 2)]
      : suggested;
  const changed = painted && painted.id !== current.id;
  return (
    <section className="references" aria-label="参考原作">
      <div className="reference-head">
        <span>参考原作</span>
        {pinned ? (
          <button onClick={() => select()}>恢复智能匹配</button>
        ) : (
          <small>
            {options.length > 1
              ? "已选首幅 · 可点选其他原作"
              : "当前画风可用原作"}
          </small>
        )}
      </div>
      {options.length > 1 && (
        <div className="reference-list" role="group" aria-label="候选原作">
          {options.map((m) => {
            const work = works.find((w) => w.id === m.id);
            if (!work) return null;
            const active = current.id === work.id;
            const basis =
              active && pinned && !suggested.includes(m) ? "已选" : m.basis;
            const label =
              "选择参考原作《" +
              work.title +
              "》 · " +
              work.author +
              (basis ? " · " + basis : "");
            return (
              <button
                key={work.id}
                aria-pressed={active}
                aria-label={label}
                title={label}
                onClick={() => select(m)}
              >
                <span className="reference-image" data-basis={basis}>
                  <img src={work.src} alt="" />
                  {active && (
                    <span>
                      <Check size={14} strokeWidth={2.5} />
                    </span>
                  )}
                </span>
                <span className="reference-name">{work.title}</span>
              </button>
            );
          })}
        </div>
      )}
      <button
        className="match"
        onClick={() => detail(current, selected.reason)}
      >
        <span aria-live="polite">
          <small>
            {pinned ? "已指定" : "智能匹配"} · {current.movement}
          </small>
          <strong>{current.title}</strong>
          <span>
            {current.author} · {current.date}
          </span>
        </span>
        <ArrowRight size={16} />
      </button>
      <p className="reference-reason">
        {changed && <b>重画后生效。 </b>}
        {selected.reason}
      </p>
    </section>
  );
}
