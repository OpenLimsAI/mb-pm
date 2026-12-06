"""项目只能在主数据管理中创建；从主数据同步的空白项目可在「修改项目」中添加预算与任务。"""

import hashlib
import hmac
import json
import time
from decimal import Decimal
from uuid import uuid4

import pytest

from app.core.config import settings
from app.db.session import SessionLocal
from app.models import ProjectFinance

SYNC_SECRET = "blank-project-sync-secret-0123456789abcdef"


def _sync_headers(raw_body: str) -> dict[str, str]:
    ts = int(time.time())
    sig = hmac.new(SYNC_SECRET.encode(), f"{ts}.{raw_body}".encode(), hashlib.sha256).hexdigest()
    return {"Authorization": f"Bearer mdm-sync.{ts}.{sig}", "Content-Type": "application/json"}


@pytest.mark.parametrize("role", ["admin", "cmc_lead", "rd"])
def test_pm_standalone_import_and_create_are_forbidden(client, iam_user, bearer, role):
    uid = iam_user(f"forbid-{role}", role)
    headers = bearer(uid, role)
    payload = {
        "code": f"NO-{uuid4().hex[:6].upper()}",
        "name": "禁止直接在PM新建",
        "product_type": "单抗",
        "current_stage": "IND",
        "target_stage": "BLA",
        "owner_id": uid,
        "status": "活跃",
        "health": "green",
        "progress": 0,
        "planned_start": "2026-10-21",
        "planned_end": "2026-12-21",
    }
    assert client.post("/api/v1/projects", json=payload, headers=headers).status_code == 403
    assert (
        client.post(
            "/api/v1/projects/import",
            json={"project": payload, "sub_projects": [], "tasks": [], "dependencies": []},
            headers=headers,
        ).status_code
        == 403
    )


def test_mdm_synced_blank_project_can_supplement_budget_and_first_task(
    client, iam_user, bearer, project_rows, monkeypatch
):
    owner = iam_user("blank-cmc", "cmc_lead")
    headers = bearer(owner, "cmc_lead")
    monkeypatch.setattr(settings, "MDM_SYNC_SECRET", SYNC_SECRET)
    monkeypatch.setattr(settings, "MDM_SOURCE_NAMESPACE", "mdm")
    src_id = str(int(uuid4().hex[:8], 16))
    code = f"CMAB-PRJ-2026-{src_id[:4].zfill(4)}"
    sync_payload = {
        "mode": "sync",
        "request_id": str(uuid4()),
        "source_id": "mdm",
        "source_project_id": src_id,
        "actor": {"username": owner, "issuer": settings.casdoor_issuer, "subject": owner},
        "mdm": {
            "project_code": code,
            "project_name": "主数据同步空白项目",
            "project_type": "cmc",
            "status": "proposed",
            "planned_start_date": "2026-10-21",
            "planned_end_date": "2026-11-21",
            "description": "主数据只读说明",
        },
    }
    raw = json.dumps(sync_payload, ensure_ascii=False, separators=(",", ":"))
    synced = client.post(
        "/api/v1/integration/mdm/projects", content=raw.encode("utf-8"), headers=_sync_headers(raw)
    )
    assert synced.status_code == 201, synced.text
    pid = synced.json()["project_id"]

    endpoint = f"/api/v1/projects/{pid}/structure"
    snapshot = client.get(endpoint, headers=headers).json()
    assert snapshot["project"]["mdm_info"]["project_code"] == code

    edited = client.put(
        endpoint,
        headers=headers,
        json={
            "version": snapshot["version"],
            "project": {
                "owner_id": owner,
                "product_type": "多抗",
                "current_stage": "IND",
                "target_stage": "BLA",
                "pm_notes": "PM补充备注",
            },
            "finance": {
                "total_budget": 120.5,
                "committed": 0,
                "breakdown": {},
                "fiscal_year": "2026-2026",
            },
            "sub_projects": [
                {
                    "key": "first-sub",
                    "name": "自行规划的子项目",
                    "module": "USP",
                    "stage": "IND",
                    "tasks": [
                        {
                            "key": "first-task",
                            "code": f"{code}-USP-001",
                            "name": "自行规划的任务",
                            "owner_id": owner,
                            "planned_start": "2026-10-21",
                            "planned_end": "2026-11-21",
                        }
                    ],
                }
            ],
        },
    )
    assert edited.status_code == 200, edited.text
    assert project_rows(pid)["tasks"] == project_rows(pid)["sub_projects"] == 1
    with SessionLocal() as db:
        assert db.get(ProjectFinance, pid).total_budget == Decimal("120.50")
    updated = client.get(f"/api/v1/projects/{pid}", headers=headers).json()
    assert updated["product_type"] == "多抗"
    assert updated["pm_notes"] == "PM补充备注"
    assert updated["description"] == "主数据只读说明"
