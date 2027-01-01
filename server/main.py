import io
import json
import os
import sqlite3
from contextlib import closing, contextmanager
from datetime import date
from decimal import Decimal
from pathlib import Path
from threading import Lock
from time import time
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import uuid4
from zipfile import ZipFile

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel, Field, TypeAdapter, ValidationError

from . import providers
from .catalog import ROOT, STYLES, catalog_db, compatible
from .matching import (
    SUBJECTS,
    WORDS,
    candidates,
    local_focus,
    local_tags,
    recommendations,
    sanitized,
    visual,
)
from .painting import (
    DEFAULT_CONTROLS,
    MEDIA,
    Feedback,
    PaintControls,
    looks_like_pasted_illustration,
    looks_like_photo_copy,
    repaint_prompt,
)
from .poems import POEMS, select_poems
from .scenes import identify
from .semantic import encode, refine

load_dotenv(ROOT / ".env", encoding="utf-8-sig")
db = catalog_db(POEMS, visual)
# The shipped collection does not change while serving requests.
collection = candidates(db)
# The in-memory catalog uses one SQLite connection across request threads.
catalog_lock = Lock()
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
Provider = Literal["openai", "deepseek"]
LIMIT = max(0, int(os.getenv("DAILY_CALL_LIMIT") or 0))
COUNTER = Path(os.getenv("STUDIO_DATA") or ROOT / "data/private") / "usage.sqlite3"
ALLOWED = {"127.0.0.1", "localhost", "::1", *os.getenv("STUDIO_HOSTS", "").split(",")}
MAX = 21 * 1024 * 1024


def estimate(provider, usage):
    prefix = provider.upper()
    budget = Decimal(os.getenv(prefix + "_DAILY_BUDGET") or "0")
    prices = {
        k: Decimal(os.getenv(f"{prefix}_{k.upper()}_ESTIMATE") or "0")
        for k in ("vision", "image")
    }
    total = sum(usage[k] * price for k, price in prices.items())
    return dict(
        currency="USD" if provider == "openai" else "CNY",
        budget=budget,
        spent=total,
        **prices,
    )


# A hold protects one future image call while the first image is generated
# and archived in the browser. The counters include only dispatched attempts.
HOLD_SECONDS = 15 * 60


@contextmanager
def usage_transaction():
    COUNTER.parent.mkdir(exist_ok=True, parents=True)
    with closing(sqlite3.connect(COUNTER)) as con, con:
        con.execute("BEGIN IMMEDIATE")
        con.execute(
            "CREATE TABLE IF NOT EXISTS calls (day TEXT,provider TEXT, kind TEXT,n INTEGER,PRIMARY KEY(day,provider,kind))"
        )
        con.execute(
            "CREATE TABLE IF NOT EXISTS illustration_holds (id TEXT PRIMARY KEY, provider TEXT, expires INTEGER)"
        )
        # Keep the original table and its three-column schema usable by
        # earlier installations. A paint hold cannot authorize an illustration.
        con.execute(
            "CREATE TABLE IF NOT EXISTS paint_holds (id TEXT PRIMARY KEY, provider TEXT, expires INTEGER)"
        )
        now = int(time())
        con.execute("DELETE FROM illustration_holds WHERE expires<=?", (now,))
        con.execute("DELETE FROM paint_holds WHERE expires<=?", (now,))
        yield con


def release_hold(reservation: str, *, paint=False):
    with usage_transaction() as con:
        if paint:
            con.execute("DELETE FROM paint_holds WHERE id=?", (reservation,))
        else:
            con.execute("DELETE FROM illustration_holds WHERE id=?", (reservation,))


def _usage(con, day, provider):
    row = {"vision": 0, "image": 0}
    row.update(
        con.execute(
            "SELECT kind,n FROM calls WHERE day=? AND provider=?", (day, provider)
        )
    )
    return row


def _check_capacity(con, provider, row, kind, message):
    # Include the hold just inserted in this transaction, even if a different
    # provider will complete the second step. All holds cover image calls.
    pending = con.execute(
        "SELECT (SELECT count(*) FROM illustration_holds WHERE provider=?) + "
        "(SELECT count(*) FROM paint_holds WHERE provider=?)",
        (provider, provider),
    ).fetchone()[0]
    if LIMIT and sum(row.values()) + pending + int(kind is not None) > LIMIT:
        raise HTTPException(429, f"{message}今日剩余次数不足或已被其他任务预留。")
    cost = estimate(provider, row)
    if cost["budget"] > 0:
        if min(cost["vision"], cost["image"]) <= 0:
            raise HTTPException(400, "启用预算后请先配置两种任务的单次估价。")
        projected = cost["spent"] + pending * cost["image"]
        if kind:
            projected += cost[kind]
        if projected > cost["budget"]:
            raise HTTPException(429, f"{message}预计超过本服务商今日预算。")


def counts(
    provider, kind=None, *, reserve=None, consume=None, paint_provider=None, paint=False
):
    with usage_transaction() as con:
        day = date.today().isoformat()
        row = _usage(con, day, provider)
        if kind is None:
            return row

        if consume is not None:
            sql = (
                "DELETE FROM paint_holds WHERE id=? AND provider=?"
                if paint
                else "DELETE FROM illustration_holds WHERE id=? AND provider=?"
            )
            if con.execute(sql, (consume, provider)).rowcount != 1:
                raise HTTPException(409, "绘制预留已失效或已使用，本次未调用模型。")
        message = ""
        if reserve:
            # A rejected capacity check rolls back the hold and any accounting.
            if paint_provider:
                con.execute(
                    "INSERT INTO paint_holds VALUES(?,?,?)",
                    (reserve, paint_provider, int(time()) + HOLD_SECONDS),
                )
                message = "分析与转绘未启动。"
                if paint_provider != provider:
                    _check_capacity(
                        con,
                        paint_provider,
                        _usage(con, day, paint_provider),
                        None,
                        message,
                    )
            else:
                con.execute(
                    "INSERT INTO illustration_holds VALUES(?,?,?)",
                    (reserve, provider, int(time()) + HOLD_SECONDS),
                )
                message = "两步生成需要 2 次可用额度，未调用模型。"
        _check_capacity(con, provider, row, kind, message)
        con.execute(
            "INSERT INTO calls VALUES(?,?,?,1) ON CONFLICT DO UPDATE SET n=n+1",
            (day, provider, kind),
        )
        row[kind] += 1
        return row


@app.middleware("http")
async def guard(request: Request, call_next):
    origin = request.headers.get("origin")
    if request.url.hostname not in ALLOWED or (
        origin and urlsplit(origin).netloc != request.headers.get("host")
    ):
        return JSONResponse({"detail": "请从个人站点访问。"}, 403)
    if request.method == "POST":
        if request.headers.get("x-studio") != "1":
            return JSONResponse({"detail": "请从工作台发起请求。"}, 403)
        length = request.headers.get("content-length", "")
        if not length.isdigit() or int(length) > MAX:
            return JSONResponse({"detail": "请上传 20 MB 以内的照片。"}, 413)
    result = await call_next(request)
    if request.url.path.startswith("/api/"):
        result.headers["Cache-Control"] = "no-store"
    result.headers["X-Content-Type-Options"] = "nosniff"
    result.headers["X-Frame-Options"] = "DENY"
    result.headers["Referrer-Policy"] = "no-referrer"
    return result


@app.get("/api/settings")
def settings():
    response = {}
    for key, c in providers.settings().items():
        usage = counts(key)
        response[key] = {
            "label": c["label"],
            "vision": c["vision"],
            "image": c["image"],
            "ready": bool(c["key"]),
            "usage": usage,
            "cost": estimate(key, usage),
            "limit": LIMIT,
        }
    return response


@app.get("/api/catalog")
def catalog():
    works = [
        {**work, "palette": features["palette"], "impasto": compatible("impasto", work)}
        for work, features in collection
    ]
    return {
        "works": works,
        "styles": [
            {
                "id": k,
                "name": v[0],
                "cover": f"/art/{v[1]}.jpg"
                if isinstance(v[1], int)
                else f"/art/{k}.svg",
                "note": v[2],
            }
            for k, v in STYLES.items()
        ],
        "subjects": list(SUBJECTS),
        "poems": POEMS,
    }


def photo(data):
    try:
        if len(data) > 20 * 1024 * 1024:
            raise ValueError
        return sanitized(data)
    except (ValueError, OSError, Image.DecompressionBombError, SyntaxError):
        raise HTTPException(
            400, "无法读取图片。请使用 20 MB、4800 万像素以内的 JPG、PNG 或 WebP。"
        )


@app.post("/api/analyze")
async def analyze(
    response: Response,
    file: Annotated[bytes, File()],
    paint_provider: Annotated[Provider | None, Form()] = None,
    provider: Annotated[Literal["local"] | Provider, Form()] = "local",
):
    im = photo(file)
    v = visual(im)
    if max(v["values"]) - min(v["values"]) >= 8 or v["texture"] >= 6:
        code = await run_in_threadpool(encode, im)
        if code:
            v["siglip2"] = code
    tags, focus = [], None
    model = "本地光色与构图"
    scene = None
    if provider == "local":
        scene = refine(await run_in_threadpool(identify, im, v), v)
        if scene:
            model = "本地题材与光色"
            tags = SUBJECTS[scene].split()
    else:
        cfg = providers.selected(provider)
        reservation = None
        if paint_provider:
            providers.selected(paint_provider)
            reservation = uuid4().hex
        counts(provider, "vision", reserve=reservation, paint_provider=paint_provider)
        try:
            tags, focus = await providers.analyze(provider, cfg, im)
            if reservation:
                response.headers["X-Paint-Reservation"] = reservation
        except BaseException:
            if reservation:
                release_hold(reservation, paint=True)
            raise
        model = cfg["vision"]
    return {
        "features": v,
        "tags": list(dict.fromkeys(tags + local_tags(v))),
        "scene": scene,
        "focus": focus or local_focus(im),
        "model": model,
        "provider": provider,
    }


class Features(BaseModel):
    siglip2: str | None = Field(default=None, pattern=r"^[a-zA-Z0-9+/]{1024}$")
    colors: list[int] = Field(min_length=27, max_length=27)
    values: list[int] = Field(min_length=16, max_length=16)
    lines: list[int] = Field(min_length=16, max_length=16)


class Query(BaseModel):
    features: Features
    tags: list[str] = Field(max_length=25)
    subject: str = ""
    scene: str | None = None
    style: str = "auto"
    language: Literal["auto", "zh", "ja", "en", "fr", "none"] = "auto"


@app.post("/api/recommend")
def recommend(query: Query):
    if query.style != "auto" and query.style not in STYLES:
        raise HTTPException(400, "未知画风。")
    tags = set(query.tags).intersection(WORDS)
    if query.subject:
        tags = set(SUBJECTS.get(query.subject, "").split()).union(
            tags.intersection(("宁静", "明亮", "暖光", "暗调", "清冷", "蓝色"))
        )
    results = recommendations(
        collection,
        query.features.model_dump(),
        tags,
        query.style,
        query.subject or query.scene or "",
        manual=bool(query.subject),
    )
    with catalog_lock:
        return {**results, **select_poems(db, tags, query.language)}


def reference(work_id, style):
    with catalog_lock:
        row = db.execute("SELECT info FROM works WHERE id=?", (work_id,)).fetchone()
    work = json.loads(row[0]) if row else None
    if (
        style == "auto"
        or (work and not compatible(style, work))
        or (not work and (work_id or style not in STYLES))
    ):
        raise HTTPException(400, "参考画作与流派不匹配，请重新选择。")
    return work


Unit = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]
region_adapter = TypeAdapter(tuple[Unit, Unit, Unit, Unit])


def read_controls(
    expression: Annotated[int, Form(ge=0, le=100)] = DEFAULT_CONTROLS.expression,
    fidelity: Annotated[int, Form(ge=0, le=100)] = DEFAULT_CONTROLS.fidelity,
    region: Annotated[str | None, Form(max_length=128)] = None,
    feedback: Annotated[list[Feedback] | None, Form(max_length=5)] = None,
):
    area = None
    if region is not None:
        try:
            area = region_adapter.validate_json(region, strict=True)
        except ValidationError:
            raise HTTPException(422, "主体选区需要四个 0 到 1 之间的坐标。")
        if area[0] >= area[2] or area[1] >= area[3]:
            raise HTTPException(422, "主体选区的宽度和高度必须大于零。")
    if feedback and len(set(feedback)) != len(feedback):
        raise HTTPException(422, "请勿重复选择同一个重绘问题。")
    return PaintControls(expression, fidelity, area, tuple(feedback or ()))


BrushSettings = Annotated[PaintControls, Depends(read_controls)]


@app.post("/api/critique")
async def critique(
    file: Annotated[bytes, File()],
    painting: Annotated[bytes, File()],
    provider: Annotated[Provider, Form()],
    work_id: Annotated[int, Form()],
    style: Annotated[str, Form()],
):
    work = reference(work_id, style)
    original, painted = photo(file), photo(painting)
    cfg = providers.selected(provider)
    counts(provider, "vision")
    return await providers.critique(provider, cfg, original, painted, style, work)


@app.post("/api/paint-kit")
async def paint_kit(
    file: Annotated[bytes, File()],
    work_id: Annotated[int, Form()],
    style: Annotated[str, Form()],
    controls: BrushSettings,
):
    """Export the same ordered, metadata-free inputs without calling either service."""
    work = reference(work_id, style)
    images = providers.paint_inputs(photo(file), work, 2048)
    buf = io.BytesIO()
    with ZipFile(buf, "w") as kit:
        kit.writestr("01-photo.jpg", images[0])
        if work:
            kit.writestr("02-reference.jpg", images[1])
        kit.writestr("prompt.txt", repaint_prompt(work, style, controls))
    return Response(buf.getvalue(), media_type="application/zip")


@app.post("/api/paint")
async def paint(
    file: Annotated[bytes, File()],
    provider: Annotated[Provider, Form()],
    work_id: Annotated[int, Form()],
    style: Annotated[str, Form()],
    controls: BrushSettings,
    reservation: Annotated[str | None, Form()] = None,
):
    cfg = providers.selected(provider)
    work = reference(work_id, style)
    im = photo(file)
    counts(provider, "image", consume=reservation, paint=True)
    if provider == "deepseek":
        guide = await providers.paint_guide(cfg, im, work, style, controls)
        return {"guide": guide, "model": cfg["image"]}
    output = await providers.edit_openai(cfg, im, work, style, controls)
    return checked_image(im, output)


@app.post("/api/paint-pair")
async def start_pair(
    file: Annotated[bytes, File()],
    work_id: Annotated[int, Form()],
    style: Annotated[str, Form()],
    controls: BrushSettings,
):
    cfg = providers.selected("openai")
    work = reference(work_id, style)
    im = photo(file)
    reservation = uuid4().hex
    counts("openai", "image", reserve=reservation)
    try:
        output = await providers.edit_openai(cfg, im, work, style, controls)
        response = checked_image(im, output)
        response.headers["X-Illustration-Reservation"] = reservation
        return response
    except BaseException:
        # Also release on cancellation or when the image fails validation.
        release_hold(reservation)
        raise


@app.post("/api/cancel-paint")
def cancel_paint(reservation: Annotated[str, Form()]):
    release_hold(reservation, paint=True)
    return Response(status_code=204)


@app.post("/api/cancel-illustration")
def cancel_illustration(reservation: Annotated[str, Form()]):
    release_hold(reservation)
    return Response(status_code=204)


@app.post("/api/illustrate")
async def illustrate(
    file: Annotated[bytes, File()],
    style: Annotated[str, Form()],
    controls: BrushSettings,
    reservation: Annotated[str | None, Form()] = None,
    work_id: Annotated[int, Form()] = 0,
):
    if style not in MEDIA:
        raise HTTPException(400, "未知画风。")
    work = reference(work_id, style) if work_id else None
    cfg = providers.selected("openai")
    painting = photo(file)
    counts("openai", "image", consume=reservation)
    output = await providers.illustrate_openai(cfg, painting, style, controls, work)
    return checked_image(painting, output, illustration=True)


def checked_image(im, output, *, illustration=False):
    try:
        with Image.open(io.BytesIO(output)) as result:
            mime = Image.MIME[result.format]
            result.verify()
        returned = sanitized(output)
        if looks_like_photo_copy(im, returned) or (
            illustration and looks_like_pasted_illustration(im, returned)
        ):
            source = "转绘作品" if illustration else "原照"
            raise HTTPException(
                502,
                f"返回图与{source}的局部纹理高度一致，可能只做了调色或缩印。已保留上一版，没有自动重试。本次请求可能已计费。",
            )
    except (OSError, KeyError, ValueError, Image.DecompressionBombError, SyntaxError):
        raise HTTPException(502, "服务返回了损坏的图像，已保留上一版。")
    response = Response(output, media_type=mime)
    if not illustration:
        # The rendered artwork has its own coordinate space. Never project
        # a photograph's selected rectangle onto a recomposed painting.
        response.headers["X-Painting-Focus"] = json.dumps(local_focus(returned))
    return response


if (ROOT / "out/index.html").is_file():
    app.mount("/", StaticFiles(directory=ROOT / "out", html=True))
