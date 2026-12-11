"""FastAPI application for Boxes.py Studio."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import boxes_service
from .boxes_service import BadRequest, NotFound

LOG = logging.getLogger("boxes_web")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

STATIC_DIR = Path(__file__).parent / "static"

app = FastAPI(
    title="Boxes.py Studio",
    description=(
        "A self-hosted web editor for the Boxes.py laser-cut generator library."
    ),
    version="1.1.0",
    docs_url=None,
    redoc_url=None,
    openapi_url="/api/openapi.json",
)

app.add_middleware(GZipMiddleware, minimum_size=1024)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault(
        "Permissions-Policy", "geolocation=(), camera=(), microphone=()"
    )
    if request.url.path.startswith("/static/3dviz/"):
        # The vendored boxes.py-3dviz page is a single self-contained HTML file
        # with one inline script.  Keep the exception scoped to that static
        # subtree; the editor itself keeps the strict policy below.
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; img-src 'self' blob: data:; "
            "style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; "
            "connect-src 'self'; font-src 'self'; base-uri 'none'; "
            "form-action 'self'; frame-ancestors 'self'"
        )
    else:
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' blob: data: https:; "
            "style-src 'self' 'unsafe-inline'; script-src 'self'; "
            "connect-src 'self'; font-src 'self'; base-uri 'none'; "
            "form-action 'self'; frame-ancestors 'self'",
        )
    if request.url.path == "/" or request.url.path == "/index.html":
        response.headers["Cache-Control"] = "no-cache"
    elif request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = "public, max-age=3600"
    return response


@app.exception_handler(NotFound)
async def _not_found(_: Request, exc: NotFound):
    return JSONResponse({"error": str(exc)}, status_code=404)


@app.exception_handler(BadRequest)
async def _bad_request(_: Request, exc: BadRequest):
    return JSONResponse({"error": str(exc)}, status_code=400)


class RenderRequest(BaseModel):
    generator: str = Field(min_length=1, max_length=128)
    params: dict[str, Any] = Field(default_factory=dict)
    format: str = Field(default="svg", max_length=32)
    download: bool = False


@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html", media_type="text/html")


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "generators": len(boxes_service.GENERATORS),
        "version": app.version,
    }


@app.get("/api/generators")
def generators() -> dict[str, Any]:
    return boxes_service.get_catalog()


@app.get("/api/generators/{name}")
def generator_schema(name: str) -> dict[str, Any]:
    return boxes_service.get_schema(name)


@app.post("/api/render")
def render(req: RenderRequest) -> Response:
    if len(req.params) > 250:
        raise BadRequest("Too many settings")
    data, cached, elapsed = boxes_service.render(
        req.generator, req.params, req.format
    )
    media_type = boxes_service.MEDIA_TYPES.get(
        req.format, "application/octet-stream"
    )
    extension = boxes_service.EXTENSIONS.get(req.format, req.format)
    headers = {
        "X-Boxes-Generator": req.generator,
        "X-Boxes-Format": req.format,
        "X-Boxes-Cache": "hit" if cached else "miss",
        "X-Boxes-Render-Ms": str(elapsed),
    }
    if req.download:
        headers["Content-Disposition"] = (
            f'attachment; filename="{req.generator}.{extension}"'
        )
    return Response(content=data, media_type=media_type, headers=headers)


@app.get("/api/generators/{name}/formats")
def formats(name: str) -> dict[str, Any]:
    return {"formats": boxes_service.supported_formats(name)}


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
