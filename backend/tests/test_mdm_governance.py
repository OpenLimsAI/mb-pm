"""MDM 单向权威治理与自动同步契约回归测试。"""

import hashlib
import hmac
import json
import time
from uuid import uuid4

from app.core.config import settings
from app.db.session import SessionLocal
from app.models import Task

SECRET = "mdm-governance-hmac-secret-0123456789abcdef"


def _signed(method_or_body: str, *, is_get: bool = False) -> dict[str, str]:
    ts = int(time.time())
    msg = f"GET:{method_or_body}" if is_get else method_or_body
    sig = hmac.new(SECRET.encode(), f"{ts}.{msg}".encode(), hashlib.sha256).hexdigest()
    headers = {"Authorization": f"Bearer mdm-sync.{ts}.{sig}"}
    if not is_get:
        headers["Content-Type"] = "application/json"
    return headers


def test_mdm_sync_creates_updates_recodes_tasks_and_locks_mdm_fields(
    client, auth_headers, project_factory, monkeypatch
):
    monkeypatch.setattr(settings, "MDM_SYNC_SECRET", SECRET)
    monkeypatch.setattr(settings, "MDM_SOURCE_NAMESPACE", "maibo-mdm")

    # 1) 存量项目对齐（如 CMB820 -> CMAB-PRJ-2026-0004）：自动重编码带原项目前缀的任务
    legacy_pid = project_factory("t-admin")
    with SessionLocal() as db:
        t1 = db.get(Task, f"{legacy_pid}-t1")
        t1.code = f"{legacy_pid.upper()}-USP-001"
        db.commit()

    src_id = str(int(uuid4().hex[:8], 16))
    aligned_code = f"CMAB-PRJ-2026-{src_id[:4].zfill(4)}"
    sync1 = {
        "mode": "sync",
        "request_id": str(uuid4()),
        "source_id": "maibo-mdm",
        "source_project_id": src_id,
        "existing_pm_project_id": legacy_pid,
        "actor": {"username": "t-admin"},
        "mdm": {
            "project_code": aligned_code,
            "project_name": "820项目IND申报",
            "project_type": "regulatory",
            "project_category": "asset_related",
            "project_nature": "nme",
            "owning_function": "regulatory",
            "status": "proposed",
            "description": "820项目FDA IND申报",
        },
    }
    raw1 = json.dumps(sync1, ensure_ascii=False, separators=(",", ":"))
    r1 = client.post(
        "/api/v1/integration/mdm/projects", content=raw1.encode("utf-8"), headers=_signed(raw1)
    )
    assert r1.status_code == 200, r1.text
    assert r1.json()["code"] == aligned_code

    with SessionLocal() as db:
        assert db.get(Task, f"{legacy_pid}-t1").code == f"{aligned_code}-USP-001"

    # 2) MDM 登记的描述与状态在 PM 中只读，仅可在 MDM 修改同步
    assert (
        client.patch(
            f"/api/v1/projects/{legacy_pid}",
            json={"description": "试图在PM覆盖主数据描述"},
            headers=auth_headers,
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/v1/projects/{legacy_pid}",
            json={"status": "暂停"},
            headers=auth_headers,
        ).status_code
        == 403
    )
    # PM 自身的补充说明与执行阶段可以正常修改
    ok = client.patch(
        f"/api/v1/projects/{legacy_pid}",
        json={"pm_notes": "PM执行层补充说明", "product_type": "单抗", "target_stage": "BLA"},
        headers=auth_headers,
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["pm_notes"] == "PM执行层补充说明"

    # 3) MDM 侧改名与状态变更（on_hold -> 暂停）自动同步到 PM，且不覆盖 PM 的补充信息
    sync2 = {
        **sync1,
        "request_id": str(uuid4()),
        "mdm": {
            **sync1["mdm"],
            "project_name": "820项目IND申报（修订版）",
            "status": "on_hold",
        },
    }
    raw2 = json.dumps(sync2, ensure_ascii=False, separators=(",", ":"))
    r2 = client.post(
        "/api/v1/integration/mdm/projects", content=raw2.encode("utf-8"), headers=_signed(raw2)
    )
    assert r2.status_code == 200, r2.text
    detail = client.get(f"/api/v1/projects/{legacy_pid}", headers=auth_headers).json()
    assert detail["name"] == "820项目IND申报（修订版）"
    assert detail["status"] == "暂停"
    assert detail["pm_notes"] == "PM执行层补充说明"

    # 4) HMAC 服务端只读核验接口可用
    ref_path = f"/api/v1/projects/{legacy_pid}/integration-reference"
    ref = client.get(ref_path, headers=_signed(ref_path, is_get=True))
    assert ref.status_code == 200 and ref.json()["code"] == aligned_code
