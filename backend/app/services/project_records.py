"""Domain-owned Project persistence helpers for cross-domain callers."""

from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.project import Project
from app.models.task import SubProject, Task

MDM_STATUS_TO_PM: dict[str, str] = {
    "proposed": "活跃",
    "initiated": "活跃",
    "active": "活跃",
    "on_hold": "暂停",
    "completed": "已完成",
    "terminated": "已归档",
    "cancelled": "已归档",
}

MDM_PHASE_TO_PM_STAGE: dict[str, str] = {
    "discovery": "临床前",
    "lead_opt": "临床前",
    "ind_enabling": "临床前",
    "p1": "Ph1/2",
    "p2": "Ph1/2",
    "p3": "Ph3",
    "filed": "BLA",
    "post_marketing": "上市后",
}


def get_project(db: Session, project_id: str) -> Project | None:
    return db.get(Project, project_id)


def get_project_by_code(db: Session, code: str) -> Project | None:
    return db.scalar(select(Project).where(Project.code == code))


def project_code_exists(db: Session, code: str) -> bool:
    return bool(db.scalar(select(Project.id).where(Project.code == code)))


def create_mdm_project(db: Session, *, project_id: str, **fields) -> Project:
    project = Project(
        id=project_id,
        **fields,
        status="活跃",
        health="green",
        progress=0,
    )
    db.add(project)
    db.flush()
    return project


def _default_dates(start: date | None, end: date | None) -> tuple[date, date]:
    today = date.today()
    s = start or today
    if end is not None and end >= s:
        return s, end
    return s, max(s, today) + timedelta(days=365)


def _recode_prefixed_tasks(db: Session, project_id: str, old_code: str, new_code: str) -> None:
    if not old_code or old_code == new_code:
        return
    prefix = f"{old_code}-"
    sub_ids = list(db.scalars(select(SubProject.id).where(SubProject.project_id == project_id)))
    if not sub_ids:
        return
    tasks = list(db.scalars(select(Task).where(Task.sub_project_id.in_(sub_ids))))
    for task in tasks:
        if task.code.startswith(prefix):
            recoded = f"{new_code}-{task.code.removeprefix(prefix)}"
            if len(recoded) <= 50:
                task.code = recoded


def _has_tasks(db: Session, project_id: str) -> bool:
    sub_ids = list(db.scalars(select(SubProject.id).where(SubProject.project_id == project_id)))
    if not sub_ids:
        return False
    return bool(db.scalar(select(Task.id).where(Task.sub_project_id.in_(sub_ids)).limit(1)))


def upsert_mdm_synced_project(
    db: Session,
    *,
    target_project_id: str,
    default_owner_id: str,
    mdm_snapshot: dict,
    deleted: bool,
) -> tuple[Project, bool]:
    """Create or update a PM project from an authoritative MDM snapshot."""
    project = db.get(Project, target_project_id)
    code = mdm_snapshot["project_code"]
    name = mdm_snapshot["project_name"][:200]
    description = mdm_snapshot.get("description")
    start_raw = mdm_snapshot.get("planned_start_date")
    end_raw = mdm_snapshot.get("planned_end_date")
    mdm_start = date.fromisoformat(start_raw) if start_raw else None
    mdm_end = date.fromisoformat(end_raw) if end_raw else None
    raw_status = mdm_snapshot.get("status", "")
    pm_status = "已归档" if deleted else MDM_STATUS_TO_PM.get(raw_status, "活跃")

    if project is None:
        conflict = get_project_by_code(db, code)
        if conflict is not None:
            raise ValueError(f"执行项目编号 {code} 已存在且未关联当前主数据项目")
        planned_start, planned_end = _default_dates(mdm_start, mdm_end)
        phase = mdm_snapshot.get("project_phase") or ""
        current_stage = MDM_PHASE_TO_PM_STAGE.get(phase, "临床前")
        if current_stage == "上市后":
            target_stage = "上市后"
        elif current_stage in {"Ph1/2", "Ph3", "BLA"}:
            target_stage = "BLA"
        else:
            target_stage = "IND"
        project = Project(
            id=target_project_id,
            code=code,
            name=name,
            product_type="单抗",
            current_stage=current_stage,
            target_stage=target_stage,
            owner_id=default_owner_id,
            status=pm_status,
            health="green",
            progress=0,
            planned_start=planned_start,
            planned_end=planned_end,
            description=description,
            mdm_info=mdm_snapshot,
            mdm_deleted=deleted,
        )
        db.add(project)
        db.flush()
        return project, True

    if project.code != code:
        conflict = get_project_by_code(db, code)
        if conflict is not None and conflict.id != project.id:
            raise ValueError(f"执行项目编号 {code} 已被其他项目占用")
        old_code = project.code
        project.code = code
        _recode_prefixed_tasks(db, project.id, old_code, code)

    project.name = name
    project.description = description
    project.status = pm_status
    project.mdm_deleted = deleted
    project.mdm_info = mdm_snapshot
    if not _has_tasks(db, project.id) and (mdm_start is not None or mdm_end is not None):
        s, e = _default_dates(mdm_start or project.planned_start, mdm_end or project.planned_end)
        project.planned_start = s
        project.planned_end = e
    project.revision += 1
    db.flush()
    return project, False
