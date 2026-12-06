"""项目生命周期由主数据统一管控：PM 直接删除一律拒绝，主数据软删除同步后自动隐藏。"""

import hashlib
import hmac
import json
import time
from uuid import uuid4

import pytest

from app.core.config import settings
from app.db.session import SessionLocal
from app.models import User

ROLE_USERS = {
    "admin": "del-admin",
    "cmc_lead": "del-cmc",
    "project_lead": "del-pl",
    "rd": "del-rd",
    "production": "del-prod",
    "qa_qc": "del-qa",
}
FULL = {
    "project": 1,
    "members": 1,
    "sub_projects": 1,
    "tasks": 2,
    "dependencies": 1,
    "finances": 1,
    "baselines": 1,
}
SYNC_SECRET = "delete-sync-test-secret-0123456789abcdef"


@pytest.fixture
def project_id(iam_user, project_factory, project_rows):
    for role, user_id in ROLE_USERS.items():
        iam_user(user_id, role)
    pid = project_factory(owner_id=ROLE_USERS["project_lead"], member_ids=(ROLE_USERS["rd"],))
    assert project_rows(pid) == FULL
    return pid


@pytest.mark.parametrize("role", list(ROLE_USERS.keys()))
def test_pm_direct_delete_is_forbidden_for_all_roles(
    client, bearer, project_rows, project_id, role
):
    response = client.delete(
        f"/api/v1/projects/{project_id}", headers=bearer(ROLE_USERS[role], role)
    )
    assert response.status_code == 403
    assert project_rows(project_id) == FULL


def test_unauthenticated_delete_is_rejected(client, project_rows, project_id):
    assert client.delete(f"/api/v1/projects/{project_id}").status_code == 401
    assert project_rows(project_id) == FULL


def test_mdm_soft_delete_sync_hides_project_while_preserving_users(
    client, bearer, project_id, monkeypatch
):
    monkeypatch.setattr(settings, "MDM_SYNC_SECRET", SYNC_SECRET)
    monkeypatch.setattr(settings, "MDM_SOURCE_NAMESPACE", "mdm")
    headers = bearer(ROLE_USERS["admin"], "admin")
    src_id = str(int(uuid4().hex[:8], 16))
    body = {
        "mode": "sync",
        "request_id": str(uuid4()),
        "source_id": "mdm",
        "source_project_id": src_id,
        "existing_pm_project_id": project_id,
        "deleted": True,
        "actor": {"username": ROLE_USERS["admin"]},
        "mdm": {
            "project_code": f"CMAB-PRJ-2026-{src_id[:4].zfill(4)}",
            "project_name": "已在主数据软删除的项目",
            "status": "cancelled",
        },
    }
    raw = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
    ts = int(time.time())
    sig = hmac.new(SYNC_SECRET.encode(), f"{ts}.{raw}".encode(), hashlib.sha256).hexdigest()
    res = client.post(
        "/api/v1/integration/mdm/projects",
        content=raw.encode("utf-8"),
        headers={"Authorization": f"Bearer mdm-sync.{ts}.{sig}", "Content-Type": "application/json"},
    )
    assert res.status_code == 200, res.text
    assert client.get(f"/api/v1/projects/{project_id}", headers=headers).status_code == 404
    listed = client.get("/api/v1/projects", params={"page_size": 2000}, headers=headers).json()
    assert project_id not in {p["id"] for p in listed["items"]}
    with SessionLocal() as db:
        assert db.get(User, ROLE_USERS["rd"]) is not None
        assert db.get(User, ROLE_USERS["project_lead"]) is not None
