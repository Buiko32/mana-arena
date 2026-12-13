"""Pages routes."""
from __future__ import annotations

from functools import lru_cache
import hashlib
import json
import re
from pathlib import Path
from fastapi import FastAPI
from fastapi.responses import FileResponse, HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from .http_common import _detail


STATIC_DIR = Path(__file__).parent / "static"


ASSET_URL = re.compile(r'(?P<attr>src|href)="/static/(?P<name>[a-zA-Z0-9_./-]+)"')


@lru_cache(maxsize=256)
def _asset_version(path: Path, modified_ns: int, size: int) -> str:
    """The stat fields invalidate the digest when a deployed asset changes."""
    return hashlib.sha256(path.read_bytes()).hexdigest()[:12]


def render_page(filename: str) -> tuple[str, list[str]]:
    """Use the template as the single list of local page and offline assets."""
    html = (STATIC_DIR / filename).read_text(encoding="utf-8")
    urls = {}

    def versioned(match):
        name = match["name"]
        if name not in urls:
            path = STATIC_DIR / name
            info = path.stat()
            version = _asset_version(path, info.st_mtime_ns, info.st_size)
            urls[name] = f"/static/{name}?v={version}"
        return f'{match["attr"]}="{urls[name]}"'

    rendered = ASSET_URL.sub(versioned, html)
    return rendered, list(urls.values())


def register_pages(application: FastAPI, db):
    @application.get("/healthz")
    def health():
        try:
            db.health()
        except Exception:
            _detail(503, "Database non disponibile.")
        return {"status": "ok"}

    @application.get("/")
    def home():
        if (STATIC_DIR / "index.html").is_file():
            html, _ = render_page("index.html")
            return HTMLResponse(html, headers={"Cache-Control": "no-store"})
        return HTMLResponse("<!doctype html><html lang='it'><meta charset='utf-8'><title>Mana Arena</title><body><main><h1>Mana Arena</h1><p>Interfaccia in preparazione.</p></main></body></html>")

    @application.get("/profilo", response_class=HTMLResponse)
    @application.get("/profilo/{player_id}", response_class=HTMLResponse)
    def profile_page(player_id: str = ""):
        html, _ = render_page("profile.html")
        return HTMLResponse(html, headers={"Cache-Control": "no-store"})

    def offline_shell():
        html, urls = render_page("life.html")
        urls.extend(f"/static/fantasy/{name}.webp" for name in (
            "logo", "arena", "arena-mobile", "frame", "arcano-m", "custode-m",
            "arcano-f", "elementale-f", "crystal-violet", "crystal-cyan",
            "frame-ember", "frame-frost", "frame-grove", "frame-void",
        ))
        urls.extend(f"/static/live-art/{name}.webp" for name in (
            "arcano", "custode", "ombra", "elementale",
        ))
        urls.extend(f"/static/grimorio/{path.name}" for path in sorted((STATIC_DIR / "grimorio").iterdir())
                    if path.suffix in {".svg", ".ttf"} or path.name in {"heads.webp", "vestments.webp"})
        return html, urls

    @application.get("/segnavita", response_class=HTMLResponse)
    def life_page():
        html, _ = offline_shell()
        return HTMLResponse(html, headers={"Cache-Control": "no-cache"})

    @application.get("/life-worker.js")
    def life_worker():
        html, urls = offline_shell()
        template = (STATIC_DIR / "life-worker.js").read_text(encoding="utf-8")
        # CSS and JavaScript refer to raster files by stable URLs. Include their
        # contents in the cache revision so an artwork-only change refreshes them.
        digest = hashlib.sha256((html + template + json.dumps(urls)).encode())
        for url in urls:
            if "?" not in url:
                digest.update((STATIC_DIR / url.removeprefix("/static/")).read_bytes())
        revision = digest.hexdigest()[:16]
        script = template.replace("__CACHE_NAME__", json.dumps("mana-life-shell-" + revision))
        script = script.replace("__ASSETS__", json.dumps(urls))
        return Response(script, media_type="application/javascript", headers={"Cache-Control": "no-cache"})

    @application.get("/photos/{filename}")
    def photo(filename: str):
        if not re.fullmatch(r"[0-9a-f]{32}\.jpg", filename):
            _detail(404, "Foto non trovata.")
        path = db.photos_dir / filename
        if not path.is_file():
            _detail(404, "Foto non trovata.")
        return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=86400"})

    application.mount("/static", StaticFiles(directory=STATIC_DIR, check_dir=False), name="static")
