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
  Palette,
  RefreshCcw,
  RotateCcw,
  Save,
  Settings as Cog,
  Sparkles,
  X,
} from "lucide-react";
import { FocusControl } from "./focus";
import { Brand, Home, StyleStrip } from "./home";
import {
  Modal,
  Detail,
  Gallery,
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
  defaultControls,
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
  Illustration,
  Match,
  Mode,
  PaintGuide,
  Painting,
  Poem,
  Provider,
  Result,
  Settings,
  SubjectRegion,
} from "./studio";
import { poster, linesOf, shortVerse } from "./render";
import { illustrate, clearPaper } from "./vignette";
import { study } from "./pigment";

const themes = { ivory: "暖白画廊", pine: "松墨书房", pond: "印象派" };
type Theme = keyof typeof themes;
type Session = { id: string; file: Blob; draft: string };
const localIllustrationVersion = 4;
function sameRegion(a?: SubjectRegion, b?: SubjectRegion) {
  return (
    a === b || !!(a && b && a.every((v, i) => Math.abs(v - b[i]) < 0.00001))
  );
}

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
  const [controls, setControls] = useState(defaultControls);
  const [region, setRegion] = useState<SubjectRegion>();
  // A remote painting may recompose the photo. Let its illustration use
  // independent coordinates without moving the focus in the original.
  const [paintedRegion, setPaintedRegion] = useState<SubjectRegion>();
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
  const [compare, setCompare] = useState(false);
  const [caption, setCaption] = useState("");
  const [illustration, setIllustration] = useState<Illustration>();
  const [preview, setPreview] = useState<{
      blob: Blob;
      illustration: Illustration;
      frame: Frame;
      label: string;
    }>(),
    [savedPoster, setSavedPoster] = useState<{
      illustration: Illustration;
      frame: Frame;
      label: string;
      caption: string;
      language: string;
      poem?: string;
    }>();
  const originalURL = useImage(photo?.file),
    paintURL = useImage(painting?.image),
    posterURL = useImage(preview?.blob);
  const picker = useRef<HTMLInputElement>(null);
  const position = useRef<{ x: number; y: number; frame: Frame } | undefined>(
    undefined,
  );
  const previousSelection = useRef(""),
    recommendNumber = useRef(0);
  const paintMode = mode === "paint";
  const separate = !!painting && !painting.aligned;
  const illustrationRegion = separate ? paintedRegion : region;
  const onArtwork = !paintMode && separate;
  const focusImage = onArtwork ? paintURL : originalURL;
  function changeRegion(next?: SubjectRegion) {
    if (sameRegion(next, onArtwork ? paintedRegion : region)) return;
    if (onArtwork) setPaintedRegion(next);
    else setRegion(next);
    if ((!separate || onArtwork) && !illustration?.cloud) {
      setIllustration(undefined);
      setPreview(undefined);
    }
  }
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
  const usedControls = painting?.controls ?? defaultControls;
  const changedControls =
    painting &&
    (controls.expression !== usedControls.expression ||
      controls.fidelity !== usedControls.fidelity);
  const currentPoem = poem?.id;
  const artStyle =
    painting?.style === "impasto" ? "impasto" : painting?.match.style || "";
  const styleName =
    catalog?.styles.find((s) => s.id === artStyle)?.name ||
    painting?.work?.movement;
  const autoLabel =
    language === "none" ||
    (language === "auto" &&
      (["abstract", "bauhaus"].includes(artStyle) || result?.broadened))
      ? ""
      : shortVerse(poem);
  const label = caption.trim() || autoLabel;
  const lines = linesOf(label);
  const captionError =
    lines.length > 2 || lines.some((line) => [...line].length > 32);
  const saved =
    savedPoster &&
    savedPoster.illustration === illustration &&
    savedPoster.frame === frame &&
    savedPoster.label === label &&
    savedPoster.caption === caption &&
    savedPoster.language === language &&
    savedPoster.poem === currentPoem;
  const printable =
    preview &&
    preview.illustration === illustration &&
    frame === preview.frame &&
    label === preview.label &&
    !captionError;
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
  // In an unlabelled, very quiet photo, a few small contrasts can carry
  // the entire subject. Keep them without guessing an identity or a tag
  // for the museum, poetry or cloud matching requests.
  function drawingTags(a?: Analysis) {
    if (subject) return [subject];
    if (!a) return [];
    return a.provider === "local" && Number(a.features.texture) < 16
      ? [...a.tags, "保留细节"]
      : a.tags;
  }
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
          const cat =
            language === "auto" &&
            (subject === "猫" || (!subject && analysis.tags.includes("猫")));
          const first = cat && r.poems.includes("cat") ? "cat" : r.poems[0];
          setPoem(catalog?.poems.find((p) => p.id === first));
        }
      })
      .catch(fail);
  }, [key, style, analysis]);
  // Opening the poster directly needs one actual painting too. No cloud request
  // is made here, even when a paid provider was selected for manual painting.
  useEffect(() => {
    if (paintMode || painting || !photo || !analysis || !result) return;
    let active = true;
    const m = result.match;
    study(
      photo.file,
      m,
      undefined,
      drawingTags(analysis),
      controls,
      analysis.focus,
      region,
    )
      .then((image) => {
        if (active)
          setPainting({
            image,
            controls,
            region,
            aligned: true,
            match: m,
            work: workById(m.id),
            model: "本地画笔习作",
            style,
          });
      })
      .catch((e) => {
        if (active) fail(e);
      });
    return () => {
      active = false;
    };
  }, [
    paintMode,
    painting,
    photo?.file,
    analysis,
    result,
    subject,
    style,
    controls,
    region,
  ]);
  useEffect(() => {
    if (paintMode || !photo || !painting || illustration) return;
    let active = true;
    illustrate(
      painting.image,
      artStyle,
      drawingTags(analysis),
      analysis?.focus || [0.5, 0.5],
      painting.aligned ? photo.file : undefined,
      illustrationRegion,
    )
      .then((image) => {
        if (active)
          setIllustration({
            image,
            region: illustrationRegion,
            version: localIllustrationVersion,
          });
      })
      .catch((e) => {
        if (active) fail(e);
      });
    return () => {
      active = false;
    };
  }, [
    paintMode,
    photo?.file,
    painting,
    illustration,
    analysis,
    artStyle,
    subject,
    illustrationRegion,
  ]);

  useEffect(() => {
    if (paintMode || !photo || !illustration || captionError) return;
    let active = true;
    const t = setTimeout(() => {
      poster(photo.file, illustration.image, frame, linesOf(label), 1200)
        .then((blob) => {
          if (active) setPreview({ blob, illustration, frame, label });
        })
        .catch((e) => {
          if (active) fail(e);
        });
    }, 80);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [photo?.file, illustration, label, captionError, frame, paintMode]);
  function chooseMode(m: Mode) {
    setGallery(false);
    setMode(m);
    setMenu(false);
    setError("");
  }
  function home() {
    setGallery(false);
    setPhoto(undefined);
    setSavedPoster(undefined);
    setPainting(undefined);
    setIllustration(undefined);
    setCaption("");
    setPreview(undefined);
    setAnalysis(undefined);
    setError("");
    setStyle("auto");
    setControls(defaultControls);
    setRegion(undefined);
    setPaintedRegion(undefined);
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
      setControls(defaultControls);
      setRegion(undefined);
      setPaintedRegion(undefined);
      setAnalysis(a);
      setSubject(hint);
      setPainting(undefined);
      setIllustration(undefined);
      setCaption("");
      setPreview(undefined);
      setPoem(undefined);
      setLanguage("auto");
      setResult(undefined);
      setCompare(false);
      setFrame(defaultFrame);
      setGallery(false);
      setSavedPoster(undefined);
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
      setControls(e.paint?.controls ?? defaultControls);
      setRegion(
        e.paint?.aligned && e.illustration
          ? e.illustration.region
          : e.paint?.region,
      );
      setPaintedRegion(
        e.illustration ? e.illustration.region : e.paint?.region,
      );
      setAnalysis(e.analysis);
      setResult(undefined);
      setMode(e.mode);
      setStyle(e.style);
      setLanguage(e.language);
      setSubject(e.subject);
      setFrame(e.frame?.fit ? e.frame : defaultFrame);
      setCaption(e.caption ?? "");
      // Rebuild legacy local cutouts from the saved painting in this draft.
      // Keep generated artwork and the original gallery entry intact.
      const oldLocal =
        e.paint &&
        e.illustration &&
        !e.illustration.cloud &&
        (e.illustration.version ?? 0) < localIllustrationVersion;
      setIllustration(oldLocal ? undefined : e.illustration);
      setSavedPoster(
        e.mode === "poster" && e.illustration && !oldLocal && e.frame?.fit
          ? {
              illustration: e.illustration,
              frame: e.frame,
              label: e.caption?.trim() || shortVerse(e.poem),
              caption: e.caption ?? "",
              language: e.language,
              poem: e.poem?.id,
            }
          : undefined,
      );
      setPoem(e.poem);
      setPreview(undefined);
      setCompare(false);
      setGallery(false);
      previousSelection.current =
        !!e.poem || (e.mode === "poster" && !!e.illustration)
          ? [e.source, e.language, e.subject, e.analysis?.model].join("/")
          : "";
    });
  }
  async function save(
    art: Painting,
    options: {
      drawing?: Illustration;
      rendered?: Blob;
      analysis?: Analysis;
      pairStage?: "painting" | "poster";
    } = {},
  ) {
    if (!photo) return;
    const { drawing, rendered, pairStage } = options;
    const keepLayout = drawing || pairStage === "painting";
    try {
      // Persist the exact returned blobs, even when React has not yet
      // committed the new painting or updated the displayed poster.
      const previewSource = drawing
        ? (rendered ??
          (await poster(photo.file, drawing.image, frame, lines, 500)))
        : art.image;
      const thumb = await makeBlob(
        await scale(previewSource, 500),
        "image/jpeg",
        0.88,
      );
      await archive(
        {
          // Both stages run in the same closure. Never let the second
          // overwrite the first by reusing the original draft id.
          id: pairStage === "poster" ? uid() : photo.draft,
          source: photo.id,
          thumb,
          mode: drawing ? "poster" : "paint",
          subject,
          analysis: options.analysis ?? analysis,
          style: art.style,
          frame,
          language,
          poem: keepLayout && autoLabel ? poem : undefined,
          caption: keepLayout ? caption : undefined,
          illustration: drawing,
          paint: art,
          time: Date.now(),
        },
        photo.file,
      );
      setPhoto({ ...photo, draft: uid() });
      if (drawing) {
        setSavedPoster({
          illustration: drawing,
          frame,
          label,
          caption,
          language,
          poem: currentPoem,
        });
        notify("海报和插画已保存到本地画廊");
      } else if (!pairStage) notify("画作已保存到本地画廊");
    } catch {
      if (pairStage === "painting") {
        download(art.image, "整幅重绘");
        throw Error(
          "本地画廊保存失败，已尝试下载新画作。未发送第二次请求，当前海报已保留。",
        );
      }
      if (drawing?.cloud && !rendered) {
        download(drawing.image, "海报插画");
        setError(
          "新插画已生成，海报未能保存。已尝试下载插画，请在离开前导出海报或重试保存。",
        );
      } else setError("浏览器空间不足或存储被禁用，未能保存。请直接下载作品。");
    }
  }
  async function understand() {
    if (!photo || !analysis) return;
    if (!visionPending) return analysis;
    const a = await read(photo.file, vision);
    setAnalysis(a);
    if (!subject && !illustration?.cloud) setIllustration(undefined);
    return a;
  }
  function addControls(
    body: FormData,
    values: typeof controls,
    area?: SubjectRegion,
  ) {
    if (area) body.append("region", JSON.stringify(area));
    body.append("expression", String(values.expression));
    body.append("fidelity", String(values.fidelity));
  }
  function materials(file: Blob, m: Match, values = controls) {
    const body = new FormData();
    body.append("file", file, "photo.jpg");
    body.append("work_id", String(m.id || 0));
    body.append("style", m.style);
    addControls(body, values, region);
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
        const subjects = drawingTags(a);
        let blob: Blob;
        let guide: PaintGuide | undefined;
        let model = "本地画笔习作";
        if (image === "local") {
          working("正在铺色与刻画笔触");
          await new Promise((resolve) => setTimeout(resolve, 40));
          blob = await study(
            photo.file,
            m,
            undefined,
            subjects,
            controls,
            a.focus,
            region,
          );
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
            blob = await study(
              photo.file,
              m,
              guide,
              subjects,
              controls,
              a.focus,
              region,
            );
            model = plan.model + " 指导 · 本地绘制";
          } else {
            blob = await response.blob();
            model = settings![image].image + " · 整幅重绘";
          }
        }
        const art = {
          image: blob,
          controls,
          region,
          aligned: image === "local" || image === "deepseek",
          match: m,
          work: ref,
          model,
          guide,
          style,
        };
        setIllustration(undefined);
        setPreview(undefined);
        setPainting(art);
        setPaintedRegion(region);
        setCompare(false);
        await save(art, { analysis: a });
      } finally {
        reload().catch(fail);
      }
    });
  }
  function exportPoster(size: number) {
    if (!photo || !illustration || !printable) return;
    run("正在导出海报", async () => {
      const b = await poster(
        photo.file,
        illustration.image,
        frame,
        lines,
        size,
      );
      download(b, "生活海报");
      notify("已导出 " + size + " 像素海报");
    });
  }
  async function drawIllustration(source: Blob, reservation?: string) {
    const body = new FormData();
    body.append("file", source, "painting");
    if (reservation) body.append("reservation", reservation);
    body.append("style", artStyle);
    addControls(body, usedControls, illustrationRegion);
    const response = await api("illustrate", body);
    return clearPaper(await response.blob());
  }
  function drawPair() {
    if (!photo || !painting?.aligned || !settings?.openai.ready || captionError)
      return;
    run("1 / 2 · 正在检查两次额度并重绘原照", async () => {
      let reservation: string | null = null;
      try {
        const body = materials(
          photo.file,
          {
            ...painting.match,
            style: artStyle,
          },
          usedControls,
        );
        const response = await api("paint-pair", body);
        reservation = response.headers.get("X-Illustration-Reservation");
        const image = await response.blob();
        const art: Painting = {
          ...painting,
          controls: usedControls,
          region,
          image,
          aligned: false,
          guide: undefined,
          model: settings.openai.image + " · 整幅重绘",
        };
        // Keep a paid first result independently. If the second request
        // fails the poster is untouched and only the illustration needs retrying.
        await save(art, { pairStage: "painting" });
        if (!reservation)
          throw Error("画作已保存，未收到插画额度预留凭据，第二步未启动。");
        working("2 / 2 · 正在从新画作创作独立插画");
        try {
          const drawing = {
            image: await drawIllustration(image, reservation),
            region,
            cloud: true,
          };
          reservation = null;
          setPainting(art);
          setPaintedRegion(region);
          setStyle(art.style);
          setIllustration(drawing);
          await save(art, { drawing, pairStage: "poster" });
        } catch (e) {
          const reason = e instanceof Error ? e.message : "插画生成失败。";
          throw Error(
            reason + " 当前海报已保留。可从画廊打开新画作，单独重画插画。",
          );
        }
      } finally {
        if (reservation) {
          // Idempotent if the second request has already been counted.
          const cancel = new FormData();
          cancel.append("reservation", reservation);
          await api("cancel-illustration", cancel).catch(() => undefined);
        }
        reload().catch(fail);
      }
    });
  }
  function refine() {
    if (!painting || captionError) return;
    run("正在从转绘作品重新提炼主体", async () => {
      try {
        const image = await drawIllustration(painting.image);
        const drawing = { image, region: illustrationRegion, cloud: true };
        setIllustration(drawing);
        await save(painting, { drawing });
      } finally {
        reload().catch(fail);
      }
    });
  }
  function changePoem() {
    if (!result || !catalog) return;
    const i = result.poems.indexOf(currentPoem || "");
    setPoem(
      catalog.poems.find(
        (p) => p.id === result.poems[(i + 1) % result.poems.length],
      ),
    );
  }
  function shift(e: React.PointerEvent<HTMLDivElement>) {
    if (!position.current || frame.fit !== "cover") return;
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
          catalog={catalog}
          run={run}
          notify={notify}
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
          <div className={paintMode ? "desk" : "desk poster-desk"}>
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
                    className={"poster-preview fit-" + frame.fit}
                    onPointerDown={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      if (
                        frame.fit !== "cover" ||
                        e.clientY > rect.top + rect.height / 2
                      )
                        return;
                      position.current = { x: e.clientX, y: e.clientY, frame };
                      e.currentTarget.setPointerCapture(e.pointerId);
                    }}
                    onPointerMove={shift}
                    onLostPointerCapture={() => (position.current = undefined)}
                  >
                    {!preview && !error && (
                      <span className="poster-progress" role="status">
                        <LoaderCircle className="spin" size={17} />
                        {!painting
                          ? "正在从原照绘制习作"
                          : !illustration
                            ? "正在提炼主体轮廓"
                            : "正在排版"}
                      </span>
                    )}
                    {!!posterURL && preview && (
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
                      {frame.fit === "cover"
                        ? "拖动上半幅调整取景"
                        : "3 ∶ 4 竖版 · 上下等高"}
                    </span>
                    <button
                      disabled={!printable || saved}
                      onClick={() =>
                        printable &&
                        painting &&
                        illustration &&
                        run("正在保存海报", () =>
                          save(painting, {
                            drawing: illustration,
                            rendered: preview.blob,
                          }),
                        )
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
                    {painting.model} · {styleName || "艺术转绘"} ·{" "}
                    {detail
                      ? detail.author + "《" + detail.title + "》"
                      : "仅按流派转绘"}
                  </span>
                  {painting.controls && (
                    <small>
                      转绘强度 {usedControls.expression} · 主体保真度{" "}
                      {usedControls.fidelity}
                    </small>
                  )}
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

            <section
              className={paintMode ? "controls" : "controls poster-controls"}
            >
              <div className="title-row">
                <h2>{modes[mode]}</h2>
                <button
                  className="small-link"
                  onClick={() => chooseMode(other)}
                >
                  {paintMode
                    ? painting
                      ? "用这幅画做海报"
                      : "制作生活海报"
                    : "返回转绘选画风"}
                  <ArrowRight size={15} />
                </button>
              </div>
              <label>
                照片题材
                <select
                  value={subject}
                  onChange={(e) => {
                    setSubject(e.target.value);
                    if (!illustration?.cloud) setIllustration(undefined);
                  }}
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
              {focusImage && (
                <FocusControl
                  src={focusImage}
                  automatic={analysis?.focus ?? [0.5, 0.5]}
                  painting={onArtwork}
                  region={onArtwork ? paintedRegion : region}
                  apply={changeRegion}
                  hint={
                    paintMode
                      ? "下次转绘时优先刻画选区内的细节。"
                      : illustration?.cloud
                        ? "保留当前云端插画，重新画插画或恢复本地插画时生效。"
                        : "立即从画作重新提炼本地插画，保留上半幅照片。"
                  }
                />
              )}
              {paintMode &&
                painting &&
                !sameRegion(painting.region, region) && (
                  <p className="reason">主体已调整，重画后生效。</p>
                )}
              {!paintMode &&
                illustration?.cloud &&
                !sameRegion(illustration.region, illustrationRegion) && (
                  <p className="reason">
                    已保留云端插画。重画插画或恢复本地插画时使用新选区。
                  </p>
                )}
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
                  <div
                    className="brush-controls"
                    role="group"
                    aria-label="画法调节"
                  >
                    <div className="title-row">
                      <strong>画法调节</strong>
                      <button
                        className="small-link"
                        onClick={() => setControls(defaultControls)}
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
                      const title =
                        key === "expression" ? "转绘强度" : "主体保真度";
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
                      ? "本地习作用于预览色块和笔触，可能仍有滤镜感。需要画家式再创作，请选 OpenAI 整幅重绘。"
                      : providerNames[image] +
                        " 将接收照片" +
                        (best ? "与参考图" : "") +
                        (image === "deepseek"
                          ? "，提供一次参数建议。浏览器绘制预览，画家式再创作请选 OpenAI 整幅重绘。"
                          : "，由图像模型从头画一遍，计费一次。")}
                    {visionPending && quote(vision, "vision")}
                    {quote(image, "image")}
                    <button onClick={() => setConfig(true)}>模型设置</button>
                  </p>
                  <div className="kit-row">
                    <span>含原照副本与重绘指令</span>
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
                  <div className="poster-source">
                    {paintURL && (
                      <img src={paintURL} alt="插画使用的转绘作品" />
                    )}
                    <div>
                      <strong>{styleName || "正在匹配画风"}</strong>
                      <small>
                        {illustration?.cloud
                          ? "从转绘作品提炼 · OpenAI"
                          : painting
                            ? painting.aligned
                              ? "本地习作 · 插画预览"
                              : "整幅重绘 · 本地插画预览"
                            : "先在本地完成转绘"}
                      </small>
                    </div>
                    {painting && (
                      <button
                        className="small-link"
                        onClick={() => chooseMode("paint")}
                      >
                        查看画作 <ArrowRight size={14} />
                      </button>
                    )}
                  </div>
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
                        onChange={(e) =>
                          setFrame({ ...frame, size: +e.target.value })
                        }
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
                  {painting && !settings.openai.ready && (
                    <p className="usage">
                      本地插画用于预览构图。配置 OpenAI
                      后，可用图像模型从画作重新创作插画。
                      <button onClick={() => setConfig(true)}>模型设置</button>
                    </p>
                  )}
                  {settings.openai.ready && painting?.aligned && (
                    <div className="refine">
                      <button
                        className="small-link"
                        disabled={captionError}
                        onClick={drawPair}
                      >
                        <Sparkles size={15} />用 OpenAI 重绘原照和插画 · 2 次
                      </button>
                      <small>
                        先检查站点的两次额度与预算。发送原照和可用的参考画，再发送新画作。分别计费，画作和海报分别保存。
                        {quote("openai", "image") &&
                          "每次" + quote("openai", "image")}
                      </small>
                    </div>
                  )}
                  {painting &&
                    (settings.openai.ready || illustration?.cloud) && (
                      <div className="refine">
                        {settings.openai.ready && (
                          <>
                            <button
                              className="small-link"
                              disabled={captionError}
                              onClick={refine}
                            >
                              <Sparkles size={15} />用 OpenAI 重新画插画
                            </button>
                            <small>
                              仅发送转绘作品，计费 1 次。成功后自动保存海报。
                              {quote("openai", "image")}
                            </small>
                          </>
                        )}
                        {illustration?.cloud && (
                          <button
                            className="small-link"
                            onClick={() => setIllustration(undefined)}
                          >
                            恢复本地插画
                          </button>
                        )}
                      </div>
                    )}
                  <div className="lettering">
                    <div className="title-row">
                      <label htmlFor="caption">海报题字</label>
                      {caption.trim() ? (
                        <button
                          className="small-link"
                          onClick={() => setCaption("")}
                        >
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
                      <small role="alert">
                        请精简至两行以内，每行最多 32 个字符。
                      </small>
                    ) : caption.trim() ? (
                      <small>已用你的题字，可换行一次。</small>
                    ) : poem && autoLabel ? (
                      <div className="verse attribution">
                        <button
                          onClick={() => setPoemInfo(true)}
                          title="查看出处"
                          aria-label="查看出处"
                        >
                          <span>
                            {poem.author} · <span>{poem.title}</span>
                          </span>
                          <ExternalLink size={13} />
                        </button>
                        {(result?.poems.length || 0) > 1 && (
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
                    disabled={!printable}
                    onClick={() => exportPoster(3000)}
                  >
                    <Download size={18} />
                    导出高清海报
                  </button>
                  <p className="usage">
                    PNG · 2250 × 3000 px{" "}
                    <button
                      disabled={!printable}
                      onClick={() => exportPoster(1600)}
                    >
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
