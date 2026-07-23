from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from backend.app.api.router import api_router
from backend.app.core.config import get_settings
from backend.app.core.migrations import upgrade_database
from backend.app.core.messages import build_message_dict
from backend.app.plugins.manager import initialize_plugins, shutdown_plugins
from backend.app.tasks.scheduler import start_scheduler, stop_scheduler
from backend.app.version import APP_VERSION


@asynccontextmanager
async def lifespan(_app: FastAPI):
    upgrade_database()
    initialize_plugins()
    start_scheduler()
    try:
        yield
    finally:
        stop_scheduler()
        shutdown_plugins()


def create_app() -> FastAPI:
    settings = get_settings()
    frontend_dist = settings.frontend_dist_path.resolve()
    assets_dir = frontend_dist / "assets"

    def frontend_file_response(file_name: str):
        file_path = frontend_dist / file_name
        if file_path.exists():
            return FileResponse(file_path)
        return HTMLResponse("<h1>BillWeave backend is running.</h1><p>Frontend build not found.</p>")

    app = FastAPI(title="BillWeave", version=APP_VERSION, lifespan=lifespan)

    def default_http_error_code(status_code: int) -> str:
        if status_code == 401:
            return "error.auth.authentication_required"
        if status_code == 403:
            return "error.request.forbidden"
        if status_code == 404:
            return "error.request.not_found"
        if status_code == 409:
            return "error.request.conflict"
        if status_code == 422:
            return "error.request.unprocessable_entity"
        if 400 <= status_code < 500:
            return "error.request.bad_request"
        return "error.request.unexpected"

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(_request, exc: StarletteHTTPException):
        detail = exc.detail
        if isinstance(detail, dict) and isinstance(detail.get("code"), str):
            payload = {"detail": detail}
        else:
            payload = {"detail": build_message_dict(default_http_error_code(exc.status_code))}
            if detail is not None:
                payload["meta"] = {"detail": detail}
        return JSONResponse(status_code=exc.status_code, content=payload)

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(_request, exc: RequestValidationError):
        return JSONResponse(
            status_code=422,
            content={
                "detail": build_message_dict("error.request.validation"),
                "errors": exc.errors(),
            },
        )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(api_router, prefix="/api")

    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/mobile")
    @app.get("/mobile/{_subpath:path}")
    def mobile_frontend(_subpath: str = ""):
        return frontend_file_response("mobile.html")

    @app.get("/m")
    @app.get("/m/{subpath:path}")
    def legacy_mobile_redirect(subpath: str = ""):
        target = "/mobile"
        if subpath:
            target = f"{target}/{subpath}"
        return RedirectResponse(url=target, status_code=307)

    @app.get("/{full_path:path}")
    def frontend(full_path: str):
        if full_path:
            requested_path = (frontend_dist / full_path).resolve()
            try:
                requested_path.relative_to(frontend_dist)
            except ValueError:
                requested_path = frontend_dist / "__missing__"
            if requested_path.is_file():
                return FileResponse(requested_path)
        return frontend_file_response("index.html")

    return app


app = create_app()
