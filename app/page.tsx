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
  Save,
  Settings as Cog,
  Sparkles,
  X,
} from "lucide-react";
import { BrushControls, FrameControls, Lettering } from "./controls";
import { References } from "./references";
import { RepaintFeedback } from "./feedback";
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
  updateDraft,
  clean,
  cloudProviders,
  defaultControls,
  defaultFrame,
  download,
  makeBlob,
  modes,
  retrieve,
  scale,
  uid,
} from "./studio";
import type {
  Analysis,
  AnalysisCache,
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
import { illustrate } from "./vignette";
import {
  readPhoto,
  materials,
  drawIllustration,
  cancelReservation,
  paintingFocus,
} from "./creation";
import { study } from "./pigment";

const themes = { ivory: "暖白画廊", pine: "松墨书房", pond: "印象派" };
type Theme = keyof typeof themes;
type Session = { id: string; file: Blob; draft: string; editing?: string };
type Recommendation = { scope: string; data?: Result; error?: string };

const localIllustrationVersion = 5;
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
  const analyses = useRef<AnalysisCache>({});
  const savedDraft = useRef<string | null>(null);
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
  const [pinned, setPinned] = useState<Match>();
  const [recommendation, setRecommendation] = useState<Recommendation>();
  const [retry, setRetry] = useState(0);
  const scope = JSON.stringify([photo?.id, style, subject]);
  const current = recommendation?.scope === scope ? recommendation : undefined;
  const result = current?.data;
  const selection = pinned ?? result?.match;

  const [painting, setPainting] = useState<Painting>();
  const savedVersion = useRef<string | undefined>(undefined);
  const [unsaved, setUnsaved] = useState<Painting>();
  function replacePainting(next?: Painting, restored = false) {
    setUnsaved(
      next && !restored && painting?.versionId !== savedVersion.current
        ? painting
        : undefined,
    );
    savedVersion.current = restored ? next?.versionId : undefined;
    setPainting(next);
  }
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
  const illustrationFocus = separate ? painting?.focus : analysis?.focus;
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
  const best = workById(selection?.id);
  const ready = !!settings && !!catalog;
  const visionPending = vision !== "local" && analysis?.provider !== vision;
  function selectProvider(k: "vision" | "image", v: Provider) {
    if (k === "image") {
      setImage(v);
      localStorage.setItem("studio-image", v);
      return;
    }
    if (vision === v) return;
    const choose = (a?: Analysis) => {
      setVision(v);
      localStorage.setItem("studio-vision", v);
      if (a && a !== analysis) {
        setRecommendation(undefined);
        activate(a);
      }
    };
    // No paid analysis just for changing a setting. Older backups may
    // only have a cloud analysis and need one fresh local read.
    const cached = analyses.current[v] ?? analyses.current.local;
    if (photo && !cached) {
      void run("正在恢复本地分析", async () =>
        choose((await readPhoto(photo.file, "local")).analysis),
      );
    } else choose(cached);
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
      scene: a.scene,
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
  const key = [
    photo?.id,
    language,
    subject,
    analysis?.provider,
    analysis?.model,
  ].join("/");
  useEffect(() => {
    const n = ++recommendNumber.current;
    if (!analysis || !photo) return;
    // Keep a usable result for this photo, subject and style while refreshing.
    recommend(analysis)
      .then((r) => {
        if (n !== recommendNumber.current) return;
        setRecommendation({ scope, data: r });
        if (previousSelection.current !== key) {
          previousSelection.current = key;
          const cat =
            language === "auto" &&
            (subject === "猫" || (!subject && analysis.tags.includes("猫")));
          const first = cat && r.poems.includes("cat") ? "cat" : r.poems[0];
          setPoem(catalog?.poems.find((p) => p.id === first));
        }
      })
      .catch((err: unknown) => {
        if (n !== recommendNumber.current) return;
        const message = err instanceof Error ? err.message : "暂时无法匹配原作";
        setRecommendation((prev) => ({
          scope,
          data: prev?.scope === scope ? prev.data : undefined,
          error: message,
        }));
      });
    return () => {
      recommendNumber.current++;
    };
  }, [key, scope, analysis, retry]);
  useEffect(() => {
    if (!photo?.editing || !analysis || gallery) return;
    const patch = {
      mode,
      subject,
      style,
      language,
      frame,
      caption,
      analysis,
      analyses: { ...analyses.current },
      draft: { pinned, region, controls },
    };
    const signature = JSON.stringify([photo.draft, patch]);
    // Opening a saved draft is a read. Do not change its time, or fork
    // a restored revision until its first actual edit.
    if (savedDraft.current === null) {
      savedDraft.current = signature;
      return;
    }
    if (savedDraft.current === signature) return;
    savedDraft.current = signature;
    updateDraft(photo.draft, photo.editing, photo.id, patch).catch(() => {
      if (savedDraft.current === signature) {
        savedDraft.current = "";
        notify("草稿更新失败，请检查浏览器空间。");
      }
    });
  }, [
    photo,
    analysis,
    gallery,
    mode,
    subject,
    style,
    language,
    frame,
    caption,
    pinned,
    region,
    controls,
  ]);
  // Opening the poster directly needs one actual painting too. No cloud request
  // is made here, even when a paid provider was selected for manual painting.
  useEffect(() => {
    if (paintMode || painting || !photo || !analysis || !selection) return;
    let active = true;
    const m = selection;
    study(
      photo.file,
      m,
      undefined,
      drawingTags(analysis),
      controls,
      analysis.focus,
      region,
      workById(m.id)?.brushwork,
    )
      .then((image) => {
        if (active)
          setPainting({
            versionId: uid(),
            image,
            controls,
            region,
            aligned: true,
            pinned: !!pinned,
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
    selection,
    pinned,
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
      illustrationFocus ?? [0.5, 0.5],
      painting.aligned ? photo.file : undefined,
      illustrationRegion,
      workById(painting.match.id)?.brushwork,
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
    illustrationFocus,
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
    replacePainting();
    setIllustration(undefined);
    setCaption("");
    setPreview(undefined);
    setAnalysis(undefined);
    analyses.current = {};
    setPinned(undefined);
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
    await run("正在分析题材与构图", async () => {
      const blob = await clean(await file);
      const { analysis: a } = await readPhoto(blob, "local");
      const s = { id: uid(), draft: uid(), file: blob };
      setPhoto(s);
      setControls(defaultControls);
      setRegion(undefined);
      setPaintedRegion(undefined);
      analyses.current = { local: a };
      setAnalysis(a);
      setSubject(hint);
      setPinned(undefined);
      replacePainting();
      setIllustration(undefined);
      setCaption("");
      setPreview(undefined);
      setPoem(undefined);
      setLanguage("auto");
      setRecommendation(undefined);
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
        savedDraft.current = null;
        setPhoto({ ...s, editing: s.draft });
      } catch {
        notify("浏览器空间不足，草稿未保存。仍可下载。");
      }
    });
  }
  async function fromGallery(e: Entry) {
    await run("正在恢复作品", async () => {
      const file = await retrieve(e);
      const restored: AnalysisCache = { ...e.analyses };
      if (e.analysis && e.analysis.provider !== "qwen")
        restored[e.analysis.provider] = e.analysis;
      if (!restored[vision] && !restored.local)
        restored.local = (await readPhoto(file, "local")).analysis;
      analyses.current = restored;
      savedDraft.current = null;
      const activeAnalysis = restored[vision] ?? restored.local;
      setPhoto({
        id: e.source,
        file,
        draft: e.paint || e.id.includes("~") ? uid() : e.id,
        editing: e.paint ? undefined : e.id,
      });
      replacePainting(
        e.paint && { ...e.paint, versionId: e.paint.versionId ?? e.id },
        true,
      );
      setControls(e.paint?.controls ?? e.draft?.controls ?? defaultControls);
      setRegion(
        e.paint?.aligned && e.illustration
          ? e.illustration.region
          : (e.paint?.region ?? e.draft?.region),
      );
      // In the first version with manual selections the photo box was
      // copied onto remote paintings. Do not reuse an unconfirmed copy.
      const inherited =
        e.paint &&
        !e.paint.aligned &&
        !e.paint.focus &&
        sameRegion(e.illustration?.region, e.paint.region);
      setPaintedRegion(inherited ? undefined : e.illustration?.region);
      setAnalysis(activeAnalysis);
      setPinned(
        e.draft?.pinned ??
          (e.paint?.pinned &&
          e.paint.style === e.style &&
          workById(e.paint.match.id)
            ? e.paint.match
            : undefined),
      );
      setRecommendation(undefined);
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
        // Version 5 only changes manually selected silhouettes.
        (e.illustration.version ?? 0) <
          (e.illustration.region ? localIllustrationVersion : 4);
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
          ? [
              e.source,
              e.language,
              e.subject,
              activeAnalysis?.provider,
              activeAnalysis?.model,
            ].join("/")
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
          analyses: { ...analyses.current },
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
      if (pairStage !== "painting") savedVersion.current = art.versionId;
      setPhoto({ ...photo, draft: uid(), editing: undefined });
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
  function activate(a: Analysis) {
    if (a.provider !== "qwen") analyses.current[a.provider] = a;
    const autoMoved =
      !separate &&
      !region &&
      a.focus.some((value, i) => value !== analysis?.focus[i]);
    const tagsChanged =
      drawingTags(a).join(" ") !== drawingTags(analysis).join(" ");
    setAnalysis(a);
    if (!illustration?.cloud && (autoMoved || tagsChanged)) {
      setIllustration(undefined);
      setPreview(undefined);
    }
  }
  async function understand(next?: Provider) {
    if (!photo || !analysis) return;
    if (!visionPending) return { analysis, reservation: null };
    const response = await readPhoto(photo.file, vision, next);
    activate(response.analysis);
    return response;
  }
  function exportKit() {
    if (!photo || !selection) return;
    run("正在整理照片、参考画和重绘指令", async () => {
      const r = await api(
        "paint-kit",
        materials(photo.file, selection, controls, region),
      );
      download(await r.blob(), "重绘素材");
      notify("按编号上传图片，再使用 prompt.txt 的指令");
    });
  }
  async function paint() {
    if (!photo || !analysis || !selection) return;
    await run(visionPending ? "正在分析画面" : "正在匹配馆藏", async () => {
      let reservation: string | null = null;
      try {
        const info = await understand(image === "local" ? undefined : image);
        if (!info) return;
        reservation = info.reservation;
        const a = info.analysis;
        // A later vision response may reorder the suggestions. Respect an
        // explicit reference for this request and subsequent redraws.
        const m =
            pinned ?? (a === analysis ? selection : (await recommend(a)).match),
          ref = workById(m.id);
        const subjects = drawingTags(a);
        let blob: Blob;
        let focus: Painting["focus"];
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
            ref?.brushwork,
          );
        } else {
          working(
            (image === "deepseek"
              ? "DeepSeek 正在分析画法 · "
              : "图像模型正在整幅重绘 · ") +
              (ref ? "参考《" + ref.title + "》" : "仅按流派"),
          );
          const body = materials(photo.file, m, controls, region);
          if (reservation) body.append("reservation", reservation);
          body.append("provider", image);
          const response = await api("paint", body);
          reservation = null;
          focus = paintingFocus(response);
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
              ref?.brushwork,
            );
            model = plan.model + " 指导 · 本地绘制";
          } else {
            blob = await response.blob();
            model = settings![image].image + " · 整幅重绘";
          }
        }
        const art = {
          versionId: uid(),
          image: blob,
          focus,
          controls,
          region,
          aligned: image === "local" || image === "deepseek",
          pinned: !!pinned,
          match: m,
          work: ref,
          model,
          guide,
          style,
        };
        setIllustration(undefined);
        setPreview(undefined);
        replacePainting(art);
        setPaintedRegion(undefined);
        setCompare(false);
        await save(art, { analysis: a });
      } finally {
        if (reservation) await cancelReservation("paint", reservation);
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
          region,
        );
        const response = await api("paint-pair", body);
        reservation = response.headers.get("X-Illustration-Reservation");
        const image = await response.blob();
        const art: Painting = {
          ...painting,
          versionId: uid(),
          controls: usedControls,
          region,
          image,
          aligned: false,
          focus: paintingFocus(response),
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
            // Only the original photo has a confirmed selection. The new
            // painting may place its subject anywhere in the frame.
            image: await drawIllustration(image, artStyle, usedControls, {
              reservation,
              workId: art.match.id,
            }),
            cloud: true,
          };
          reservation = null;
          replacePainting(art);
          setPaintedRegion(undefined);
          setStyle(art.style);
          setPinned(art.pinned ? art.match : undefined);
          setIllustration(drawing);
          await save(art, { drawing, pairStage: "poster" });
        } catch (e) {
          const reason = e instanceof Error ? e.message : "插画生成失败。";
          throw Error(
            reason + " 当前海报已保留。可从画廊打开新画作，单独重画插画。",
          );
        }
      } finally {
        if (reservation) await cancelReservation("illustration", reservation);
        reload().catch(fail);
      }
    });
  }
  function refine() {
    if (!painting || captionError) return;
    run("正在从转绘作品重新提炼主体", async () => {
      try {
        const image = await drawIllustration(
          painting.image,
          artStyle,
          usedControls,
          { region: illustrationRegion, workId: painting.match.id },
        );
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
              {paintMode && painting && (
                <RepaintFeedback
                  key={painting.versionId}
                  source={photo.id}
                  file={photo.file}
                  art={painting}
                  unsaved={unsaved}
                  catalog={catalog}
                  style={artStyle}
                  selected={controls.feedback ?? []}
                  change={(feedback) =>
                    setControls({
                      ...controls,
                      feedback: feedback.length ? feedback : undefined,
                    })
                  }
                  vision={vision}
                  cost={quote(vision, "vision")}
                  configure={() => setConfig(true)}
                  run={run}
                  refresh={() => reload().catch(fail)}
                />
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
              {current?.error && (
                <div className="recommendation-error" role="alert">
                  <span>
                    {current.error}。
                    {pinned
                      ? "保留了指定原作。"
                      : result
                        ? "暂用上次的匹配。"
                        : ""}
                  </span>
                  <button
                    onClick={() => {
                      if (error === current.error) setError("");
                      setRecommendation({ ...current, error: undefined });
                      setRetry((n) => n + 1);
                    }}
                  >
                    重试匹配
                  </button>
                </div>
              )}
              <label>
                照片题材
                <select
                  value={subject}
                  onChange={(e) => {
                    setSubject(e.target.value);
                    setPinned(undefined);
                    if (!illustration?.cloud) setIllustration(undefined);
                  }}
                >
                  <option value="">
                    {analysis?.provider === "local"
                      ? "自动 · " + (analysis.scene || "光色与构图")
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
                  automatic={
                    (onArtwork ? painting?.focus : analysis?.focus) ?? [
                      0.5, 0.5,
                    ]
                  }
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
                    choose={(next) => {
                      if (next !== style) {
                        setPinned(undefined);
                        setControls({ ...controls, feedback: undefined });
                      }
                      setStyle(next);
                    }}
                  />
                  {selection && (
                    <References
                      style={style}
                      selected={selection}
                      candidates={result?.candidates}
                      works={catalog.works}
                      pinned={pinned}
                      select={setPinned}
                      detail={(work, reason) => show({ work, reason })}
                      painted={painting?.match}
                    />
                  )}
                  <BrushControls
                    controls={controls}
                    setControls={setControls}
                    changedControls={!!changedControls}
                  />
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
                    disabled={!selection}
                    id="paint-submit"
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
                    {!!controls.feedback?.length && (
                      <>已选 {controls.feedback.length} 项重绘调整。</>
                    )}
                    {visionPending &&
                      image !== "local" &&
                      "先检查分析与绘制的次数和预算。"}
                    {visionPending
                      ? providerNames[vision] +
                        (pinned
                          ? " 将分析一次，保留指定原作。"
                          : " 将分析一次并更新匹配。")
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
                      disabled={!selection}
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
                  <FrameControls frame={frame} setFrame={setFrame} />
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
                        先检查两次额度与预算。发送原照、选区与可用的参考画，再仅发送新画作，由模型重新识别主体。分别计费、保存。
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
                  <Lettering
                    caption={caption}
                    setCaption={setCaption}
                    captionError={captionError}
                    autoLabel={autoLabel}
                    language={language}
                    setLanguage={setLanguage}
                    poem={poem}
                    openSource={() => setPoemInfo(true)}
                    changePoem={
                      (result?.poems.length || 0) > 1 ? changePoem : undefined
                    }
                  />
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
