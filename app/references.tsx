import { useState } from "react";
import { ArrowRight, Check, Paintbrush, Search } from "lucide-react";
import { Modal } from "./panels";
import type { Artwork, Match } from "./studio";

export function References({
  style,
  selected,
  candidates,
  works,
  pinned,
  select,
  detail,
  painted,
}: {
  style: string;
  selected: Match;
  candidates?: Match[];
  works: Artwork[];
  pinned?: Match;
  select: (match?: Match) => void;
  detail: (work: Artwork, reason: string) => void;
  painted?: Match;
}) {
  const [browse, setBrowse] = useState(false);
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
        <button aria-haspopup="dialog" onClick={() => setBrowse(true)}>
          <Paintbrush size={14} />
          按画家选
        </button>
      </div>
      {browse && (
        <ArtistPicker
          works={works}
          current={current}
          style={style}
          close={() => setBrowse(false)}
          choose={(work) => {
            const candidate = suggested.find((item) => item.id === work.id);
            select(
              candidate ?? {
                id: work.id,
                style: style === "auto" ? work.style : style,
                palette: work.palette,
                reason: "手选原作 · 只借鉴画法，保留照片中的主体与构图。",
              },
            );
            setBrowse(false);
          }}
        />
      )}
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
      <div className="brush-note">
        <span>{current.brushwork?.label ?? current.movement}</span>
        {pinned && <button onClick={() => select()}>恢复智能匹配</button>}
      </div>
      <p className="reference-reason">
        {changed && <b>重画后生效。 </b>}
        {selected.reason}
      </p>
    </section>
  );
}

function ArtistPicker({
  works,
  current,
  style,
  close,
  choose,
}: {
  works: Artwork[];
  current: Artwork;
  style: string;
  close: () => void;
  choose: (work: Artwork) => void;
}) {
  const [search, setSearch] = useState("");
  const [artist, setArtist] = useState(current.artistId);
  const eligible = works.filter(
    (w) =>
      style === "auto" || (style === "impasto" ? w.impasto : w.style === style),
  );
  const artists = Array.from(
    new Map(eligible.map((w) => [w.artistId, w.author])),
  ).sort((a, b) => a[1].localeCompare(b[1], "zh-CN"));
  const query = search.toLowerCase().trim();
  const visible = eligible.filter(
    (w) =>
      (!artist || artist === w.artistId) &&
      [w.author, w.title, w.artist, w.original, w.brushwork?.label].some((s) =>
        s?.toLowerCase().includes(query),
      ),
  );
  return (
    <Modal wide title="按画家选原作" close={close}>
      <div className="artist-filters">
        <label>
          <Search size={16} />
          <input
            type="search"
            aria-label="搜索画家或作品"
            placeholder="搜索画家或作品"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setArtist("");
            }}
          />
        </label>
        <select
          aria-label="选择画家"
          value={artist}
          onChange={(e) => {
            setArtist(e.target.value);
            setSearch("");
          }}
        >
          <option value="">全部画家（{artists.length}）</option>
          {artists.map(([key, name]) => (
            <option value={key} key={key}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <p className="subdued" aria-live="polite">
        {style === "auto"
          ? "选择原作后沿用它的画法"
          : "仅显示适合当前画风的原作"}{" "}
        · {visible.length} 幅
      </p>
      {visible.length ? (
        <div className="artist-grid" key={artist + ":" + search}>
          {visible.map((w) => (
            <button
              key={w.id}
              aria-pressed={w.id === current.id}
              onClick={() => choose(w)}
            >
              <span className="artist-img">
                <img loading="lazy" src={w.src} alt="" />
                {current.id === w.id && (
                  <span>
                    <Check size={15} />
                    已选
                  </span>
                )}
              </span>
              <strong>{w.title}</strong>
              <small>
                {artist && style === "auto" && w.brushwork
                  ? w.movement
                  : w.author}{" "}
                · {w.brushwork?.label ?? w.movement}
              </small>
              <span className="method">{w.brush}</span>
            </button>
          ))}
        </div>
      ) : (
        <p>
          没有找到适合的原作。请换个关键词
          {style === "auto" ? "。" : "，或回到智能匹配后搜索全部馆藏。"}
        </p>
      )}
    </Modal>
  );
}
