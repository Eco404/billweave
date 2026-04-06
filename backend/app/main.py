from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from backend.app.api.router import api_router
from backend.app.core.config import get_settings
from backend.app.core.database import Base, engine
from backend.app.core.runtime_schema import apply_runtime_schema_patches
from backend.app.tasks.scheduler import start_scheduler, stop_scheduler


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    apply_runtime_schema_patches(engine)
    start_scheduler()
    yield
    stop_scheduler()


def create_app() -> FastAPI:
    settings = get_settings()
    frontend_dist = settings.frontend_dist_path.resolve()
    assets_dir = frontend_dist / "assets"

    def frontend_file_response(file_name: str):
        file_path = frontend_dist / file_name
        if file_path.exists():
            return FileResponse(file_path)
        return HTMLResponse("<h1>BillWeave backend is running.</h1><p>Frontend build not found.</p>")

    app = FastAPI(title="BillWeave", version="0.1.0", lifespan=lifespan)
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
