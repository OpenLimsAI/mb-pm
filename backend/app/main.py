"""FastAPI 应用入口（CTO Lite 版）。

启动时：若使用 SQLite 且库为空，自动建表 + 灌入种子数据，做到「一条命令即可运行」。
"""

import logging
from contextlib import asynccontextmanager, nullcontext
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

import app.models  # noqa: F401  确保所有 ORM 表注册到 Base.metadata
from app.api.v1 import (
    account,
    accounts,
    agent_actions,
    agent_knowledge_events,
    agent_projects,
    ai,
    assistant,
    auth,
    baselines,
    data_backup,
    feedback,
    finances,
    information,
    knowledge_ai,
    knowledge_base,
    knowledge_notes,
    knowledge_source_acquisition_v3,
    knowledge_source_folder_imports,
    knowledge_source_library_v3,
    knowledge_source_manual_index_v3,
    knowledge_source_workspace_v3,
    knowledge_sources,
    mdm_integration,
    milestones,
    notes,
    planning,
    pm_ai,
    pm_ai_changes,
    pm_ai_tools,
    pm_management,
    pm_views,
    portal,
    portal_settings,
    progress_policy,
    project_ai_work,
    project_exchange,
    projects,
    solutions,
    structure,
    sub_projects,
    task_collaboration,
    task_dependencies,
    tasks,
    template_upgrade,
    templates,
    users,
)
from app.core.auth_logging import CallbackQueryFilter, audit_auth_request
from app.core.config import settings
from app.db.base import Base
from app.db.session import SessionLocal, engine
from app.middleware.notes_embed import notes_frame_ancestors
from app.middleware.request_limits import RequestLimitsMiddleware
from app.middleware.upload_trace import UploadTraceMiddleware
from app.models import User
from app.services.background_workers import running_workers

logging.basicConfig(level=settings.LOG_LEVEL)
logging.getLogger("uvicorn.access").addFilter(CallbackQueryFilter())
logger = logging.getLogger("cmc-pms")

# 已构建的前端 SPA 目录（容器内为 /code/static）；存在则由后端同源托管。
_STATIC = Path(settings.STATIC_DIR) if settings.STATIC_DIR else None
_HAS_SPA = bool(_STATIC and (_STATIC / "index.html").is_file())


# 需容纳前端拼接式组合 ID（`${projectId}-${childCode}`）的主键/外键列（issue #4）。
# 新库由 create_all 直接建成 VARCHAR(64)；此处负责把「已存在的老库」就地加宽。
_TARGET_ID_LEN = 64
_WIDE_ID_COLUMNS: tuple[tuple[str, str], ...] = (
    ("projects", "id"),
    ("project_members", "project_id"),
    ("project_finances", "project_id"),
    ("project_baselines", "project_id"),
    ("sub_projects", "id"),
    ("sub_projects", "project_id"),
    ("tasks", "id"),
    ("tasks", "sub_project_id"),
    ("audit_logs", "target_id"),
    ("task_dependencies", "id"),
    ("task_dependencies", "predecessor_id"),
    ("task_dependencies", "successor_id"),
)


# (表, 列, 类型) —— 后来新增、老库里可能缺失的列（create_all 不会给已存在的表补列）。
_ADDED_COLUMNS: tuple[tuple[str, str, str], ...] = (
    ("pm_ai_runs", "workflow", "JSON"),
    ("feedback", "issue_number", "INTEGER"),
    ("feedback", "client_request_id", "VARCHAR(64)"),
    ("feedback", "request_hash", "VARCHAR(64)"),
    ("feedback", "workflow_version", "INTEGER NOT NULL DEFAULT 1"),
    ("feedback", "revision", "INTEGER NOT NULL DEFAULT 1"),
    ("feedback", "source_context", "JSON NOT NULL DEFAULT '{}'"),
    ("feedback", "assignee_id", "VARCHAR(255)"),
    ("feedback", "assignee_name", "VARCHAR(255)"),
    ("feedback", "priority", "VARCHAR(8) NOT NULL DEFAULT 'p2'"),
    ("feedback", "due_at", "TIMESTAMP WITH TIME ZONE"),
    ("feedback", "resolution", "TEXT NOT NULL DEFAULT ''"),
    ("feedback", "verification_steps", "TEXT NOT NULL DEFAULT ''"),
    ("feedback", "release_version", "VARCHAR(100) NOT NULL DEFAULT ''"),
    ("feedback", "resolved_at", "TIMESTAMP WITH TIME ZONE"),
    ("feedback", "steps_to_reproduce", "TEXT NOT NULL DEFAULT ''"),
    ("feedback", "expected_result", "TEXT NOT NULL DEFAULT ''"),
    ("feedback", "actual_result", "TEXT NOT NULL DEFAULT ''"),
    ("feedback", "problem_to_solve", "TEXT NOT NULL DEFAULT ''"),
    ("feedback", "expected_benefit", "TEXT NOT NULL DEFAULT ''"),
    ("feedback_activities", "details", "JSON NOT NULL DEFAULT '{}'"),
    ("feedback_images", "archived", "BOOLEAN NOT NULL DEFAULT false"),
    ("feedback", "application", "VARCHAR(32)"),
    ("tasks", "cost_budget", "NUMERIC(12,2)"),
    ("tasks", "actual_cost", "NUMERIC(12,2)"),
    ("project_ai_analyses", "prompt", "TEXT NOT NULL DEFAULT ''"),
    ("tasks", "sort_order", "INTEGER"),
    ("tasks", "revision", "INTEGER NOT NULL DEFAULT 1"),
    ("projects", "revision", "INTEGER NOT NULL DEFAULT 1"),
    ("projects", "progress_method", "VARCHAR(16) NOT NULL DEFAULT 'equal'"),
    ("projects", "pm_notes", "TEXT"),
    ("projects", "mdm_info", "JSON"),
    ("projects", "mdm_deleted", "BOOLEAN NOT NULL DEFAULT false"),
    ("tasks", "progress_weight", "NUMERIC(10,4)"),
    ("solution_answers", "conversation_id", "VARCHAR(80)"),
    ("knowledge_solutions", "deleted_at", "TIMESTAMP WITH TIME ZONE"),
    ("knowledge_solutions", "pinned", "BOOLEAN NOT NULL DEFAULT false"),
    ("knowledge_solutions", "tags", "JSON NOT NULL DEFAULT '[]'"),
    ("assistant_messages", "answer_mode", "VARCHAR(20) NOT NULL DEFAULT ''"),
    ("assistant_messages", "requested_mode", "VARCHAR(20) NOT NULL DEFAULT ''"),
    ("assistant_messages", "mode_reason", "VARCHAR(200) NOT NULL DEFAULT ''"),
    ("assistant_messages", "web_references", "JSON NOT NULL DEFAULT '[]'"),
    ("assistant_messages", "application_scope", "JSON NOT NULL DEFAULT '{}'"),
    ("assistant_tasks", "active_request_id", "VARCHAR(64)"),
    ("assistant_tasks", "memory", "TEXT NOT NULL DEFAULT ''"),
    ("assistant_tasks", "pinned", "BOOLEAN NOT NULL DEFAULT false"),
    ("assistant_tasks", "final_artifact_id", "VARCHAR(64)"),
    ("assistant_messages", "knowledge_references", "JSON NOT NULL DEFAULT '[]'"),
    ("assistant_messages", "source_summary", "JSON NOT NULL DEFAULT '{}'"),
    ("assistant_requests", "first_content_at", "TIMESTAMP WITH TIME ZONE"),
    ("solution_answers", "answer_mode", "VARCHAR(20) NOT NULL DEFAULT ''"),
    ("solution_answers", "requested_mode", "VARCHAR(20) NOT NULL DEFAULT ''"),
    ("solution_answers", "mode_reason", "VARCHAR(200) NOT NULL DEFAULT ''"),
    ("solution_answers", "web_references", "JSON NOT NULL DEFAULT '[]'"),
)


def _ensure_schema() -> None:
    """轻量「迁移」：为已存在的表补齐新增列 / 加宽过窄的 ID 列（无 alembic 时的兜底）。
    create_all 不会改动已存在的表，故老库需要在此处 ALTER。幂等：满足目标则跳过。"""
    from sqlalchemy import inspect as sa_inspect
    from sqlalchemy import text

    insp = sa_inspect(engine)
    existing_tables = set(insp.get_table_names())
    for table, col, ddl in _ADDED_COLUMNS:
        if table not in existing_tables:
            continue  # 新库由 create_all 直接带上新列
        if col not in {c["name"] for c in insp.get_columns(table)}:
            with engine.begin() as conn:
                guard = "IF NOT EXISTS " if engine.dialect.name == "postgresql" else ""
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {guard}{col} {ddl}"))
            logger.info("已为 %s 表补充 %s 列", table, col)

    if {"feedback", "feedback_counters"} <= existing_tables:
        from app.services.feedback_workflow import ensure_numbers

        ensure_numbers(engine)
        with engine.begin() as conn:
            conn.execute(
                text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS ix_feedback_issuer_issue_number ON feedback (issuer, issue_number)"
                )
            )
            conn.execute(
                text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS ix_feedback_create_request ON feedback (issuer, author_id, client_request_id)"
                )
            )

    # Existing tables are skipped by create_all, including their new indexes.
    if "solution_answers" in existing_tables:
        with engine.begin() as conn:
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_solution_answers_solution_conversation "
                    "ON solution_answers (solution_id, conversation_id)"
                )
            )

    # —— 加宽组合 ID 列（issue #4）—— #
    # SQLite 不强制 VARCHAR(n) 长度，也不支持 ALTER COLUMN ... TYPE，直接跳过。
    if engine.dialect.name == "sqlite":
        return
    for table, col in _WIDE_ID_COLUMNS:
        if table not in existing_tables:
            continue
        meta = {c["name"]: c for c in insp.get_columns(table)}.get(col)
        if meta is None:
            continue
        length = getattr(meta["type"], "length", None)
        if length is not None and length < _TARGET_ID_LEN:
            with engine.begin() as conn:
                conn.execute(
                    text(f"ALTER TABLE {table} ALTER COLUMN {col} TYPE VARCHAR({_TARGET_ID_LEN})")
                )
            logger.info("已加宽 %s.%s → VARCHAR(%d)（issue #4）", table, col, _TARGET_ID_LEN)


def _backfill_task_order() -> None:
    """任务手动顺序：为升级前的老数据 / 种子数据补齐顺序号（沿用原显示顺序，幂等）。"""
    from app.services.task_order import backfill_all

    db = SessionLocal()
    try:
        if count := backfill_all(db):
            db.commit()
            logger.info("已为 %d 个子项目的任务补充顺序号", count)
    finally:
        db.close()


def _backfill_team_members() -> None:
    """任务只能派给项目团队：为老数据把有任务但不在团队名单里的人补为团队成员（幂等）。"""
    from app.services.team import backfill_assignees

    db = SessionLocal()
    try:
        if count := backfill_assignees(db):
            logger.info("已把 %d 位有任务的人补入项目团队", count)
    finally:
        db.close()


@asynccontextmanager
async def lifespan(_: FastAPI):
    if settings.APP_PROCESS_ROLE == "worker":
        raise RuntimeError("The worker role must use app.worker:app")
    # 建表（SQLite 首次运行即创建文件）
    if settings.AUTO_MIGRATE_SCHEMA:
        Base.metadata.create_all(bind=engine)
        _ensure_schema()

    # 库为空则灌种子（幂等：已有数据时不覆盖用户编辑/新建项目）
    if settings.AUTO_SEED:
        db = SessionLocal()
        try:
            empty = db.query(User).first() is None
        finally:
            db.close()
        if empty:
            from app.seed.seed_data import seed

            logger.info("数据库为空 → 灌入种子数据 ...")
            seed()
        else:
            logger.info("数据库已有数据 → 跳过种子")
    # 任务手动顺序：老数据 / 种子补齐顺序号（幂等）
    if settings.AUTO_MIGRATE_SCHEMA:
        _backfill_task_order()
        _backfill_team_members()
    workers = running_workers() if settings.APP_PROCESS_ROLE == "combined" else nullcontext()
    with workers:
        yield


app = FastAPI(
    title="CMC-PMS Backend (CTO Lite)",
    description="CMC 项目管理系统 — CTO 决策视图后端（URS-CMC-PMS-001）",
    version="0.1.0",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)


app.add_middleware(RequestLimitsMiddleware)
app.middleware("http")(audit_auth_request)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def knowledge_notes_cors(request, call_next):
    """The knowledge origin receives CORS access to notes only, never other APIs."""
    from starlette.responses import Response

    path = request.url.path
    allowed = (
        path == "/api/v1/notes" or path.startswith("/api/v1/notes/")
    ) and request.headers.get("origin") == settings.KNOWLEDGE_NOTES_ORIGIN
    if not allowed:
        return await call_next(request)
    if request.method == "OPTIONS":
        response = Response(status_code=204)
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, OPTIONS"
        response.headers["Access-Control-Allow-Headers"] = (
            "Content-Type, X-Notes-Issuer, X-Notes-Subject"
        )
        response.headers["Access-Control-Max-Age"] = "600"
    else:
        response = await call_next(request)
    response.headers["Access-Control-Allow-Origin"] = settings.KNOWLEDGE_NOTES_ORIGIN
    response.headers["Access-Control-Allow-Credentials"] = "true"
    response.headers.append("Vary", "Origin")
    response.headers["Cache-Control"] = "no-store"
    return response


@app.middleware("http")
async def prevent_auth_response_caching(request, call_next):
    # API 响应均依赖登录身份：禁止缓存，且不向外泄露 Referer。
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    if getattr(request.state, "knowledge_base_response", False):
        # The KB emits its own script hashes and frame policy for auth recovery.
        # Do not replace that policy with the portal's broader SPA policy.
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault(
            "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
        )
        response.headers.setdefault(
            "Content-Security-Policy", "object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
        )
        return response
    # Only the SPA entry document opts in: native form POST navigation under
    # no-referrer sends Origin: null. Never relax the exact-Origin CSRF check.
    spa_document = (
        getattr(request.state, "spa_entry_document", False)
        and response.status_code == 200
        and response.headers.get("content-type", "").split(";", 1)[0].strip() == "text/html"
    )
    response.headers["Referrer-Policy"] = "same-origin" if spa_document else "no-referrer"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Content-Security-Policy"] = (
        "object-src 'none'; base-uri 'self'; frame-ancestors "
        + notes_frame_ancestors(request, response, settings.KNOWLEDGE_NOTES_ORIGIN)
    )
    if request.url.path.startswith("/api/v1/"):
        response.headers["Cache-Control"] = "no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
    return response


# Observe the final upload response without adding headers or consuming its body.
app.add_middleware(UploadTraceMiddleware)


# —— 健康检查 —— #
@app.get("/health", tags=["meta"])
def health():
    return {"status": "ok", "env": settings.APP_ENV}


# —— v1 路由 —— #
API_PREFIX = "/api/v1"
app.include_router(auth.router, prefix=API_PREFIX)
app.include_router(portal.router, prefix=API_PREFIX)
app.include_router(feedback.router, prefix=API_PREFIX)
app.include_router(portal_settings.router, prefix=API_PREFIX)
app.include_router(information.router, prefix=API_PREFIX)
app.include_router(knowledge_sources.router, prefix=API_PREFIX)
app.include_router(knowledge_source_library_v3.router, prefix=API_PREFIX)
app.include_router(knowledge_source_folder_imports.router, prefix=API_PREFIX)
app.include_router(knowledge_source_manual_index_v3.router, prefix=API_PREFIX)
app.include_router(knowledge_source_library_v3.upload_router, prefix=API_PREFIX)
app.include_router(knowledge_source_workspace_v3.router, prefix=API_PREFIX)
app.include_router(knowledge_source_acquisition_v3.router, prefix=API_PREFIX)
app.include_router(notes.router, prefix=API_PREFIX)
app.include_router(assistant.router, prefix=API_PREFIX)
app.include_router(knowledge_ai.router, prefix=API_PREFIX)
app.include_router(knowledge_notes.router, prefix=API_PREFIX)
app.include_router(accounts.router, prefix=API_PREFIX)
app.include_router(account.router, prefix=API_PREFIX)
app.include_router(users.router, prefix=API_PREFIX)
app.include_router(projects.router, prefix=API_PREFIX)
app.include_router(project_exchange.router, prefix=API_PREFIX)
app.include_router(template_upgrade.router, prefix=API_PREFIX)
app.include_router(progress_policy.router, prefix=API_PREFIX)
app.include_router(project_ai_work.router, prefix=API_PREFIX)
app.include_router(agent_projects.router, prefix=API_PREFIX)
app.include_router(agent_projects.review_router, prefix=API_PREFIX)
app.include_router(agent_actions.router, prefix=API_PREFIX)
app.include_router(agent_actions.browser_router, prefix=API_PREFIX)
app.include_router(agent_knowledge_events.router, prefix=API_PREFIX)
app.include_router(pm_views.router, prefix=API_PREFIX)
app.include_router(planning.router, prefix=API_PREFIX)
app.include_router(pm_ai.router, prefix=API_PREFIX)
app.include_router(pm_ai_changes.router, prefix=API_PREFIX)
app.include_router(pm_ai_tools.router, prefix=API_PREFIX)
app.include_router(pm_management.router, prefix=API_PREFIX)
app.include_router(task_collaboration.router, prefix=API_PREFIX)
app.include_router(mdm_integration.router, prefix=API_PREFIX)
app.include_router(structure.router, prefix=API_PREFIX)
app.include_router(sub_projects.router, prefix=API_PREFIX)
app.include_router(tasks.router, prefix=API_PREFIX)
app.include_router(task_dependencies.router, prefix=API_PREFIX)
app.include_router(milestones.router, prefix=API_PREFIX)
app.include_router(templates.router, prefix=API_PREFIX)
app.include_router(finances.router, prefix=API_PREFIX)
app.include_router(baselines.router, prefix=API_PREFIX)
app.include_router(ai.router, prefix=API_PREFIX)
app.include_router(solutions.router, prefix=API_PREFIX)
app.include_router(data_backup.router, prefix=API_PREFIX)
app.include_router(knowledge_base.router)


# 页面与文件名不带哈希的静态文件（index.html、release-notes.html 等）：每次向服务器确认是否有新版本，
# 发版后浏览器不会再按启发式缓存继续显示旧页面；/assets 下由 Vite 生成、文件名带内容哈希，可长期缓存。
_REVALIDATE = {"Cache-Control": "no-cache"}
_IMMUTABLE = "public, max-age=31536000, immutable"


class _HashedAssets(StaticFiles):
    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        if response.status_code == 200:
            response.headers["Cache-Control"] = _IMMUTABLE
        return response


def _spa_entry_response(request: Request, static_root: Path) -> FileResponse:
    # Server-owned marker; arbitrary HTML responses and client headers cannot opt in.
    request.state.spa_entry_document = True
    return FileResponse(static_root / "index.html", headers=_REVALIDATE)


def mount_spa(target: FastAPI, static_root: Path) -> None:
    """同源托管前端产物：/assets 长期缓存；其余路径命中真实文件则返回，否则回退 index.html。"""
    assets = static_root / "assets"
    if assets.is_dir():
        target.mount("/assets", _HashedAssets(directory=assets), name="assets")

    @target.get("/{full_path:path}", include_in_schema=False)
    def spa_fallback(full_path: str, request: Request):
        # API / 文档保持 JSON 404，不被 SPA 兜底吞掉
        if full_path.startswith(("api/", "api", "docs", "redoc", "openapi.json", "health")):
            raise HTTPException(status_code=404, detail="Not Found")
        # 命中真实静态文件（favicon.svg 等）则直接返回，否则回退 index.html 交给前端路由。
        # 先把请求路径解析为绝对路径并校验其仍位于静态根目录内，阻止 ../ 目录遍历
        # 读取静态目录之外的任意文件（如 /etc/passwd）。
        try:
            candidate = (static_root / full_path).resolve()
        except (OSError, RuntimeError, ValueError):
            return _spa_entry_response(request, static_root)
        if full_path and candidate.is_file() and static_root in candidate.parents:
            if candidate == static_root / "index.html":
                return _spa_entry_response(request, static_root)
            return FileResponse(candidate, headers=_REVALIDATE)
        return _spa_entry_response(request, static_root)


@app.get("/", include_in_schema=False)
def root(request: Request):
    # 托管前端时根路径返回 SPA；纯 API 模式返回服务元信息。
    if _HAS_SPA:
        return _spa_entry_response(request, _STATIC)
    return {
        "name": "CMC-PMS Backend (CTO Lite)",
        "version": "0.1.0",
        "docs": "/docs",
    }


# —— 前端 SPA 同源托管（仅当 STATIC_DIR 指向已构建产物时启用）—— #
# 顺序很关键：先注册了上面的 /api、/health、/docs 等路由，再挂载静态与兜底，
# 因此具体路由优先匹配，剩余路径才落到 SPA。
if _HAS_SPA:
    _static_root = _STATIC.resolve()
    mount_spa(app, _static_root)
    logger.info("前端 SPA 已挂载 ← %s", _static_root)
