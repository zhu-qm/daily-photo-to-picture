"use client";
import { useState, useRef, useEffect } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Brush,
  Check,
  ChevronDown,
  ChevronsLeftRight,
  CloudUpload,
  Download,
  ExternalLink,
  Frame as FrameIcon,
  ImagePlus,
  Images,
  LoaderCircle,
  Move,
  Palette,
  RefreshCcw,
  RotateCcw,
  Save,
  Settings as Cog,
  Sparkles,
  X,
} from "lucide-react";
import { Brand, Home, StyleStrip } from "./home";
import {
  Modal,
  Detail,
  Gallery,
  ImpastoDemo,
  providerNames,
  SelectProvider,
  SettingsDialog,
  useImage,
  Viewer,
} from "./panels";
import {
  api,
  archive,
  clean,
  cloudProviders,
  defaultFrame,
  download,
  languages,
  makeBlob,
  modes,
  retrieve,
  scale,
  uid,
} from "./studio";
import type {
  Analysis,
  Artwork,
  Catalog,
  Entry,
  Frame,
  Layout,
  Match,
  Mode,
  PaintGuide,
  Painting,
  Poem,
  Provider,
  Result,
  Settings,
} from "./studio";
import { poster } from "./render";
import { study } from "./pigment";

const themes = { ivory: "暖白画廊", pine: "松墨书房", pond: "印象派" };
type Theme = keyof typeof themes;
type Session = { id: string; file: Blob; draft: string };

export default function Studio() {
  const [catalog, setCatalog] = useState<Catalog>();
  const [settings, setSettings] = useState<Settings>();
  const [vision, setVision] = useState<Provider>("local"),
    [image, setImage] = useState<Provider>("local");
  const [theme, setTheme] = useState<Theme>("ivory"),
    [menu, setMenu] = useState(false);
  const [mode, setMode] = useState<Mode>("paint"),
    [gallery, setGallery] = useState(false),
    [config, setConfig] = useState(false);
  const [photo, setPhoto] = useState<Session>(),
    [analysis, setAnalysis] = useState<Analysis>();
  const [subject, setSubject] = useState(""),
    [style, setStyle] = useState("auto");
  const [language, setLanguage] = useState("auto"),
    [frame, setFrame] = useState<Frame>(defaultFrame);
  const [poem, setPoem] = useState<Poem>(),
    [poemInfo, setPoemInfo] = useState(false);
  const [result, setResult] = useState<Result>(),
    [painting, setPainting] = useState<Painting>();
  const [matchInfo, show] = useState<{ work: Artwork; reason?: string }>();
  const [dragging, drag] = useState(false),
    [busy, working] = useState(""),
    [note, notify] = useState(""),
    [error, setError] = useState("");
  const [compare, setCompare] = useState(false),
    [demo, showDemo] = useState(false);
  const [preview, setPreview] = useState<Blob>(),
    [saved, setSaved] = useState(false);
  const originalURL = useImage(photo?.file),
    paintURL = useImage(painting?.image),
    posterURL = useImage(preview);
  const picker = useRef<HTMLInputElement>(null);
  const position = useRef<{ x: number; y: number; frame: Frame } | undefined>(
    undefined,
  );
  const previousSelection = useRef(""),
    recommendNumber = useRef(0);
  const paintMode = mode === "paint";
  const workById = (id?: number | null) =>
    catalog?.works.find((w) => w.id === id);
  const best = workById(result?.match.id);
  const ready = !!settings && !!catalog;
  const visionPending = vision !== "local" && analysis?.provider !== vision;
  function selectProvider(k: "vision" | "image", v: Provider) {
    (k === "vision" ? setVision : setImage)(v);
    localStorage.setItem("studio-" + k, v);
  }
  function quote(p: Provider, kind: "image" | "vision") {
    if (!settings || p === "local") return "";
    const c = settings[p].cost;
    return c?.[kind] > 0 ? "预计 " + c[kind] + " " + c.currency + "。" : "";
  }
  const currentPoem = poem?.id;
  // Keep a manual layout choice across changes to the photo crop or quote.
  function autoLayout(p?: Poem): Layout {
    if (!p || p.lang === "en" || p.id === "city") return "paper";
    if (p.lang === "fr" || p.id === "home" || p.id === "food") return "arch";
    return "circle";
  }
  function placePoem(p?: Poem) {
    setPoem(p);
    setFrame((old) => (old.manual ? old : { ...old, layout: autoLayout(p) }));
  }
  function fail(e: unknown) {
    setError(e instanceof Error ? e.message : "操作没有完成，请重试。");
  }
  async function run(text: string, task: () => Promise<void>) {
    if (busy) return;
    working(text);
    setError("");
    notify("");
    try {
      await task();
    } catch (e) {
      fail(e);
    } finally {
      working("");
    }
  }
  async function reload(initial = false) {
    const r: Settings = await (await api("settings")).json();
    setSettings(r);
    if (initial) {
      function choice(k: string): Provider {
        const v = localStorage.getItem("studio-" + k);
        // A retired or unconfigured selection must not redirect photos to a different service.
        return (
          cloudProviders.find(
            (id) => (v === null || v === id) && r[id].ready,
          ) ?? "local"
        );
      }
      setVision(choice("vision"));
      setImage(choice("image"));
    }
  }
  useEffect(() => {
    const t = localStorage.getItem("studio-theme");
    if (t === "pond" || t === "pine") setTheme(t);
    api("catalog")
      .then((r) => r.json())
      .then(setCatalog)
      .catch(fail);
    reload(true).catch(fail);
  }, []);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => notify(""), 3300);
    return () => clearTimeout(t);
  }, [note]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu(false);
        drag(false);
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  async function read(file: Blob, p: Provider) {
    const body = new FormData();
    body.append("file", file, "photo.jpg");
    body.append("provider", p);
    return (await (await api("analyze", body)).json()) as Analysis;
  }
  // Painting and the matching card can request the same freshly analysed photo.
  const pendingMatch = useRef<
    { key: string; request: Promise<Result> } | undefined
  >(undefined);
  function recommend(a: Analysis) {
    const query = {
      features: a.features,
      tags: a.tags,
      subject,
      style,
      language,
    };
    const queryKey = JSON.stringify(query);
    if (pendingMatch.current?.key === queryKey)
      return pendingMatch.current.request;
    const request = api("recommend", query)
      .then((r) => r.json() as Promise<Result>)
      .catch((e) => {
        if (pendingMatch.current?.request === request)
          pendingMatch.current = undefined;
        throw e;
      });
    pendingMatch.current = { key: queryKey, request };
    return request;
  }
  const key = [photo?.id, language, subject, analysis?.model].join("/");
  useEffect(() => {
    const n = ++recommendNumber.current;
    if (!analysis || !photo) return;
    setResult(undefined);
    recommend(analysis)
      .then((r) => {
        if (n !== recommendNumber.current) return;
        setResult(r);
        if (previousSelection.current !== key) {
          previousSelection.current = key;
          placePoem(catalog?.poems.find((p) => p.id === r.poems[0]));
        }
      })
      .catch(fail);
  }, [key, style, analysis]);
  useEffect(() => {
    if (!photo || paintMode) return;
    let current = true;
    setSaved(false);
    const t = setTimeout(() => {
      poster(photo.file, poem, frame, 1080)
        .then((b) => {
          if (current) setPreview(b);
        })
        .catch(fail);
    }, 55);
    return () => {
      current = false;
      clearTimeout(t);
    };
  }, [photo?.id, poem, frame, mode]);
  function chooseMode(m: Mode) {
    setGallery(false);
    setMode(m);
    setMenu(false);
    setError("");
  }
  function home() {
    setGallery(false);
    setPhoto(undefined);
    setPainting(undefined);
    setPreview(undefined);
    setAnalysis(undefined);
    setError("");
    setStyle("auto");
    setMenu(false);
  }
  function upload() {
    picker.current?.click();
  }
  async function begin(file: Promise<Blob> | Blob, hint = "") {
    await run("正在分析色彩和构图", async () => {
      const blob = await clean(await file);
      const a = await read(blob, "local");
      const s = { id: uid(), draft: uid(), file: blob };
      setPhoto(s);
      setAnalysis(a);
      setSubject(hint);
      setPainting(undefined);
      setPreview(undefined);
      setPoem(undefined);
      setLanguage("auto");
      setResult(undefined);
      setCompare(false);
      setFrame(defaultFrame);
      setGallery(false);
      setSaved(false);
      if (!paintMode) setStyle("auto");
      try {
        const thumb = await makeBlob(
          await scale(blob, 420),
          "image/jpeg",
          0.84,
        );
        await archive(
          {
            id: s.draft,
            source: s.id,
            thumb,
            mode,
            subject: hint,
            style: paintMode ? style : "auto",
            analysis: a,
            frame: defaultFrame,
            language: "auto",
            time: Date.now(),
          },
          blob,
        );
      } catch {
        notify("浏览器空间不足，草稿未保存。仍可下载。");
      }
    });
  }
  async function fromGallery(e: Entry) {
    await run("正在恢复作品", async () => {
      const file = await retrieve(e);
      setPhoto({ id: e.source, file, draft: uid() });
      setPainting(e.paint);
      setAnalysis(e.analysis);
      setMode(e.mode);
      setStyle(e.style);
      setLanguage(e.language);
      setSubject(e.subject);
      setFrame(e.frame);
      setPoem(e.poem);
      setPreview(undefined);
      setCompare(false);
      setGallery(false);
      previousSelection.current =
        e.mode === "poster" && !!e.poem
          ? [e.source, e.language, e.subject, e.analysis?.model].join("/")
          : "";
    });
  }
  async function save(blob: Blob, art?: Painting, a = analysis) {
    if (!photo) return;
    try {
      const thumb = await makeBlob(await scale(blob, 500), "image/jpeg", 0.88);
      await archive(
        {
          id: photo.draft,
          source: photo.id,
          thumb,
          mode,
          subject,
          analysis: a,
          style,
          frame,
          language,
          poem: paintMode ? undefined : poem,
          paint: art,
          time: Date.now(),
        },
        photo.file,
      );
      setPhoto({ ...photo, draft: uid() });
      setSaved(true);
      notify("已保存到本地画廊");
    } catch {
      setError("浏览器空间不足或存储被禁用，未能保存。请直接下载作品。");
    }
  }
  async function understand() {
    if (!photo || !analysis) return;
    if (!visionPending) return analysis;
    const a = await read(photo.file, vision);
    setAnalysis(a);
    if (!subject) setFrame((f) => ({ ...f, x: a.focus[0], y: a.focus[1] }));
    return a;
  }
  function materials(file: Blob, m: Match) {
    const body = new FormData();
    body.append("file", file, "photo.jpg");
    body.append("work_id", String(m.id || 0));
    body.append("style", style === "impasto" ? style : m.style);
    return body;
  }
  function exportKit() {
    if (!photo || !result) return;
    run("正在整理照片、参考画和重绘指令", async () => {
      const r = await api("paint-kit", materials(photo.file, result.match));
      download(await r.blob(), "重绘素材");
      notify("按编号上传图片，再使用 prompt.txt 的指令");
    });
  }
  async function paint() {
    if (!photo || !analysis || !result) return;
    await run(visionPending ? "正在分析画面" : "正在匹配馆藏", async () => {
      try {
        const a = await understand();
        if (!a) return;
        const r = a === analysis ? result : await recommend(a);
        const m = r.match,
          ref = workById(m.id);
        const recipe = style === "impasto" ? { ...m, style } : m;
        const subjects = subject ? [subject] : a.tags;
        let blob: Blob;
        let guide: PaintGuide | undefined;
        let model = "本地画笔习作";
        if (image === "local") {
          working("正在铺色与刻画笔触");
          await new Promise((resolve) => setTimeout(resolve, 40));
          blob = await study(photo.file, recipe, undefined, subjects);
        } else {
          working(
            (image === "deepseek"
              ? "DeepSeek 正在分析画法 · "
              : "图像模型正在整幅重绘 · ") +
              (ref ? "参考《" + ref.title + "》" : "仅按流派"),
          );
          const body = materials(photo.file, m);
          body.append("provider", image);
          const response = await api("paint", body);
          if (image === "deepseek") {
            const plan: { guide: PaintGuide; model: string } =
              await response.json();
            guide = plan.guide;
            if (!guide) throw Error("缺少 DeepSeek 画法参数，已保留上一版。");
            working("正在按 DeepSeek 的建议在本地绘制");
            blob = await study(photo.file, recipe, guide, subjects);
            model = plan.model + " 指导 · 本地绘制";
          } else {
            blob = await response.blob();
            model = settings![image].image + " · 整幅重绘";
          }
        }
        const art = {
          image: blob,
          match: m,
          work: ref,
          model,
          guide,
          style,
        };
        setPainting(art);
        setCompare(false);
        await save(blob, art, a);
      } finally {
        reload().catch(fail);
      }
    });
  }
  function exportPoster(size: number) {
    if (!photo) return;
    run("正在导出海报", async () => {
      const b = await poster(photo.file, poem, frame, size);
      download(b, poem?.title || "生活海报");
      notify("已导出 " + size + " 像素海报");
    });
  }
  function changePoem() {
    if (!result || !catalog) return;
    const i = result.poems.indexOf(currentPoem || "");
    placePoem(
      catalog.poems.find(
        (p) => p.id === result.poems[(i + 1) % result.poems.length],
      ),
    );
  }
  function shift(e: React.PointerEvent<HTMLDivElement>) {
    if (!position.current) return;
    const start = position.current;
    const box = e.currentTarget.getBoundingClientRect();
    const ratio = (n: number) => Math.max(0, Math.min(1, n));
    setFrame({
      ...start.frame,
      x: ratio(start.frame.x - ((e.clientX - start.x) / box.width) * 1.8),
      y: ratio(start.frame.y - ((e.clientY - start.y) / box.height) * 1.8),
    });
  }
  const detail = painting?.work;
  const other = paintMode ? "poster" : "paint";
  return (
    <div
      className={"site " + theme}
      onClick={() => setMenu(false)}
      onDragOver={(e) => {
        e.preventDefault();
        if (!busy && ready) drag(true);
      }}
      onDrop={(e) => {
        e.preventDefault();
        drag(false);
        if (ready && e.dataTransfer.files[0]) begin(e.dataTransfer.files[0]);
      }}
    >
      <input
        hidden
        ref={picker}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) begin(f);
          e.target.value = "";
        }}
      />
      <header>
        <div className="inner topbar">
          <button aria-label="日常入画首页" onClick={home}>
            <Brand />
          </button>
          <nav>
            {(["paint", "poster"] as const).map((m) => (
              <button
                className={!gallery && m === mode ? "current" : ""}
                key={m}
                onClick={() => chooseMode(m)}
              >
                {m === "paint" ? <Brush /> : <FrameIcon />}
                {modes[m]}
              </button>
            ))}
            <button
              className={gallery ? "current" : ""}
              onClick={() => setGallery(true)}
            >
              <Images />
              我的画廊
            </button>
          </nav>
          <div className="tools">
            <div className="theme-menu">
              <button
                className="theme-button"
                aria-label="切换主题"
                aria-expanded={menu}
                onClick={(e) => {
                  e.stopPropagation();
                  setMenu(!menu);
                }}
              >
                <Palette size={18} />
                <span>{themes[theme]}</span>
                <ChevronDown size={14} />
              </button>
              {menu && (
                <div className="popover">
                  {(Object.keys(themes) as Theme[]).map((t) => (
                    <button
                      key={t}
                      onClick={() => {
                        setTheme(t);
                        localStorage.setItem("studio-theme", t);
                      }}
                    >
                      <i className={"spot " + t} />
                      {themes[t]}
                      {theme === t && <Check size={15} />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <i />
            <button
              className="icon"
              title="模型设置"
              aria-label="模型设置"
              onClick={() => {
                reload().catch(fail);
                setConfig(true);
              }}
            >
              <Cog size={21} />
            </button>
          </div>
        </div>
      </header>
      {error && (
        <div className="error inner" role="alert">
          {error}
          <button aria-label="关闭提示" onClick={() => setError("")}>
            <X size={18} />
          </button>
        </div>
      )}
      {!catalog || !ready ? (
        <div className="loading">
          <LoaderCircle className="spin" />
          正在打开工作室…
        </div>
      ) : gallery ? (
        <Gallery
          open={fromGallery}
          upload={upload}
          close={() => setGallery(false)}
          fail={fail}
        />
      ) : !photo ? (
        <Home
          key={mode}
          mode={mode}
          catalog={catalog}
          selection={style}
          choose={setStyle}
          show={(work) => show({ work })}
          demo={() => showDemo(true)}
          upload={upload}
          sample={(s, v) =>
            begin(
              fetch("/samples/" + s + ".jpg").then((r) => r.blob()),
              v,
            )
          }
        />
      ) : (
        <main className="inner workshop">
          <div className="work-head title-row">
            <button onClick={home}>
              <ArrowLeft size={17} />
              返回首页
            </button>
            <button onClick={upload}>
              <ImagePlus size={17} />
              更换照片
            </button>
          </div>
          <div className="desk">
            <div className="stage">
              <div className="artboard">
                {paintMode ? (
                  <Viewer
                    key={paintURL}
                    original={originalURL}
                    image={painting ? paintURL : undefined}
                    compare={compare}
                  />
                ) : (
                  <div
                    className="poster-preview"
                    onPointerDown={(e) => {
                      position.current = { x: e.clientX, y: e.clientY, frame };
                      e.currentTarget.setPointerCapture(e.pointerId);
                    }}
                    onPointerMove={shift}
                    onLostPointerCapture={() => (position.current = undefined)}
                  >
                    {!!posterURL && (
                      <img
                        draggable="false"
                        src={posterURL}
                        alt="生活海报预览"
                      />
                    )}
                  </div>
                )}
              </div>
              <div className="stage-bar">
                {paintMode ? (
                  painting ? (
                    <>
                      <button onClick={() => setCompare(!compare)}>
                        <ChevronsLeftRight size={18} />
                        {compare ? "关闭对比" : "对比原照"}
                      </button>
                      <button
                        onClick={() => download(painting.image, "转绘作品")}
                      >
                        <Download size={17} />
                        下载作品
                      </button>
                    </>
                  ) : (
                    <span>原始照片</span>
                  )
                ) : (
                  <>
                    <span>
                      <Move size={15} />
                      拖动照片调整取景
                    </span>
                    <button
                      disabled={!preview || saved}
                      onClick={() =>
                        preview && run("正在保存海报", () => save(preview))
                      }
                    >
                      <Save size={16} />
                      {saved ? "已保存" : "保存到画廊"}
                    </button>
                  </>
                )}
              </div>
              {paintMode && painting && (
                <div className="used">
                  <span>
                    {painting.model} ·{" "}
                    {painting.style === "impasto" && "厚涂油画 · "}
                    {detail
                      ? detail.author + "《" + detail.title + "》"
                      : "仅按流派转绘"}
                  </span>
                  {detail && (
                    <button
                      onClick={() =>
                        show({ work: detail, reason: painting.match.reason })
                      }
                    >
                      查看原作与画家简介 <ArrowRight size={14} />
                    </button>
                  )}
                </div>
              )}
            </div>

            <section className="controls">
              <div className="title-row">
                <h2>{modes[mode]}</h2>
                <button
                  className="small-link"
                  onClick={() => chooseMode(other)}
                >
                  {paintMode ? "用原照做海报" : "用原照转绘"}
                  <ArrowRight size={15} />
                </button>
              </div>
              <label>
                照片题材
                <select
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                >
                  <option value="">
                    {analysis?.provider === "local"
                      ? "自动 · 仅光色与构图"
                      : "自动 · 智能识别"}
                  </option>
                  {catalog.subjects.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              {paintMode ? (
                <>
                  <StyleStrip
                    compact
                    catalog={catalog}
                    selection={style}
                    choose={setStyle}
                  />
                  {result &&
                    (best ? (
                      <button
                        className="match"
                        onClick={() =>
                          show({ work: best, reason: result.match.reason })
                        }
                      >
                        <img src={best.src} alt={best.title} />
                        <span>
                          <small>匹配原作 · {best.movement}</small>
                          <strong>{best.title}</strong>
                          <span>
                            {best.author} · {best.date}
                          </span>
                        </span>
                        <ArrowRight size={16} />
                      </button>
                    ) : (
                      <p>{result.match.reason}</p>
                    ))}
                  {best && <p className="reason">{result?.match.reason}</p>}
                  <label>
                    绘制方式
                    <SelectProvider
                      value={image}
                      role="image"
                      settings={settings}
                      onChange={(v) => selectProvider("image", v)}
                    />
                  </label>
                  <button
                    className="primary full"
                    disabled={!result}
                    onClick={paint}
                  >
                    <Sparkles size={18} />
                    {image === "local"
                      ? painting
                        ? "从原照重画习作"
                        : "绘制本地习作"
                      : image === "deepseek"
                        ? painting
                          ? "重新获取画法并绘制"
                          : "DeepSeek 指导习作"
                        : painting
                          ? "从原照再次重绘"
                          : "开始整幅重绘"}
                  </button>
                  <p className="usage">
                    {visionPending
                      ? providerNames[vision] + " 将分析一次并更新匹配。"
                      : ""}
                    {image === "local"
                      ? "浏览器按色块与轮廓绘制。整幅生成可选 OpenAI。"
                      : providerNames[image] +
                        " 将接收照片" +
                        (best ? "与参考图" : "") +
                        (image === "deepseek"
                          ? "，提供一次画法建议，由浏览器绘制。"
                          : "，由图像模型从头画一遍，计费一次。")}
                    {visionPending && quote(vision, "vision")}
                    {quote(image, "image")}
                    <button onClick={() => setConfig(true)}>模型设置</button>
                  </p>
                  <div className="kit-row">
                    <button onClick={() => showDemo(true)}>
                      <ChevronsLeftRight size={16} />
                      看厚涂对比
                    </button>
                    <button
                      disabled={!result}
                      onClick={exportKit}
                      title="下载原照副本、可用的参考画和重绘指令，供其他绘图工具使用。不会调用云端。"
                    >
                      <Download size={15} />
                      下载重绘素材
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <label>
                    诗歌语言
                    <select
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                    >
                      {Object.entries(languages).map(([k, n]) => (
                        <option value={k} key={k}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  {poem ? (
                    <div className="verse">
                      <strong>{poem.title}</strong>
                      <p>{poem.verse}</p>
                      <small>
                        {poem.author}
                        {result?.broadened ? " · 按意境匹配" : ""}
                      </small>
                      <div className="title-row">
                        {(result?.poems.length || 0) > 1 ? (
                          <button onClick={changePoem}>
                            <RefreshCcw size={14} />
                            换一首
                          </button>
                        ) : (
                          <small>当前只有一首匹配</small>
                        )}
                        <button onClick={() => setPoemInfo(true)}>
                          查看出处
                          <ArrowRight size={14} />
                        </button>
                      </div>
                    </div>
                  ) : language !== "none" && result ? (
                    <p>暂无契合的原诗，已预览无诗版。可切换语种或调整题材。</p>
                  ) : null}
                  <div className="options">
                    <label>
                      海报版式
                      <select
                        value={frame.manual ? frame.layout : "auto"}
                        onChange={(e) =>
                          setFrame({
                            ...frame,
                            layout:
                              e.target.value === "auto"
                                ? autoLayout(poem)
                                : (e.target.value as Layout),
                            manual: e.target.value !== "auto",
                          })
                        }
                      >
                        <option value="auto">
                          自动 ·{" "}
                          {
                            { circle: "圆窗", arch: "拱门", paper: "画册" }[
                              autoLayout(poem)
                            ]
                          }
                        </option>
                        <option value="circle">
                          圆窗
                          {poem && ["zh", "ja"].includes(poem.lang)
                            ? "竖题"
                            : "留白"}
                        </option>
                        <option value="arch">拱门光影</option>
                        <option value="paper">画册横题</option>
                      </select>
                    </label>
                    <label>
                      取景缩放
                      <input
                        type="range"
                        aria-label="取景缩放"
                        min="1"
                        max="3"
                        step=".05"
                        value={frame.zoom}
                        onChange={(e) =>
                          setFrame({ ...frame, zoom: +e.target.value })
                        }
                      />
                      <button
                        aria-label="重置取景"
                        onClick={() =>
                          setFrame({
                            ...defaultFrame,
                            layout: frame.layout,
                            manual: frame.manual,
                          })
                        }
                      >
                        <RotateCcw size={15} />
                      </button>
                    </label>
                  </div>
                  {visionPending && (
                    <button
                      className="small-link"
                      onClick={() =>
                        run("正在分析画面", async () => {
                          try {
                            await understand();
                          } finally {
                            reload().catch(fail);
                          }
                        })
                      }
                    >
                      {providerNames[vision]} 分析原照并重新选诗 · 1 次
                    </button>
                  )}
                  <button
                    className="primary full"
                    disabled={!preview}
                    onClick={() => exportPoster(3000)}
                  >
                    <Download size={18} />
                    导出高清海报
                  </button>
                  <p className="usage">
                    PNG · 2250 × 3000 px{" "}
                    <button onClick={() => exportPoster(1600)}>
                      下载小尺寸
                    </button>
                  </p>
                </>
              )}
            </section>
          </div>
        </main>
      )}
      {config && (
        <SettingsDialog
          settings={settings}
          vision={vision}
          image={image}
          pick={selectProvider}
          close={() => setConfig(false)}
        />
      )}
      {demo && (
        <ImpastoDemo
          close={() => showDemo(false)}
          choose={() => {
            setStyle("impasto");
            showDemo(false);
            if (!photo) notify("已选厚涂油画，请上传照片或选择示例");
          }}
        />
      )}
      {matchInfo && <Detail {...matchInfo} close={() => show(undefined)} />}
      {poemInfo && poem && (
        <Modal title={poem.title} close={() => setPoemInfo(false)}>
          <div className="verse">
            <p>{poem.verse}</p>
            <small>{poem.author}</small>
          </div>
          {poem.id === "river" && (
            <p>“啼不住”采用所引版本标注的异文。正文另作“啼不尽”。</p>
          )}
          {poem.id === "food" && (
            <p>此处依所引版本作“开筵”，另有版本作“开轩”。</p>
          )}
          <a href={poem.link} target="_blank" rel="noreferrer">
            查阅原文与出处
            <ExternalLink size={16} />
          </a>
        </Modal>
      )}
      {dragging && (
        <div className="cover drop" onDragLeave={() => drag(false)}>
          <CloudUpload size={50} />
          松开以上传照片
        </div>
      )}
      {busy && (
        <div className="cover wait" role="status">
          <span>
            <LoaderCircle className="spin" />
            {busy}
          </span>
        </div>
      )}
      {note && (
        <div className="toast" role="status">
          {note}
        </div>
      )}
    </div>
  );
}
