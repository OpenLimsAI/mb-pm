"""门户账号管理开通主数据：签名转交 MDM、仅系统管理员、不能改自己、MDM 拒绝与不可达时如实报告。"""

import hashlib
import hmac
import json

import httpx
import pytest
from test_accounts import ORG, URL, admin, casdoor, lead, uid  # noqa: F401

from app.core.config import settings
from app.db.session import SessionLocal
from app.models import AuditLog
from app.services import portal_mdm_access

SECRET = "pm-portal-mdm-access-test-secret-0123456789"


class FakeMDM:
    """MDM 私网接口替身：校验 pm-admin 签名，记录请求，按 actor 决定是否放行。"""

    def __init__(self):
        self.calls: list[tuple[str, dict]] = []
        self.allowed_actors: set[str] = set()
        self.states: dict[str, dict] = {}
        self.down = False

    def post(self, url, content=None, headers=None, timeout=None):
        if self.down:
            raise httpx.ConnectError("unreachable")
        path = url.removeprefix("http://mdm-backend:8000")
        body = content.decode()
        prefix, ts, sig = headers["Authorization"].removeprefix("Bearer ").split(".")
        expected = hmac.new(
            SECRET.encode(), f"pm-admin\n{ts}\n{path}\n{body}".encode(), hashlib.sha256
        ).hexdigest()
        assert prefix == "pm-admin" and hmac.compare_digest(sig, expected)
        payload = json.loads(body)
        self.calls.append((path, payload))
        request = httpx.Request("POST", url)
        if payload["actor_subject"] not in self.allowed_actors:
            return httpx.Response(
                403,
                json={"code": 40301, "message": "你在主数据管理中不是系统管理员", "data": None},
                request=request,
            )
        if path.endswith("/describe"):
            data = {
                "roles": [
                    {"code": "SYS_ADMIN", "name": "系统管理员"},
                    {"code": "READ_ONLY_USER", "name": "只读用户"},
                ],
                "accounts": {
                    s: self.states.get(
                        s,
                        {
                            "enabled": False,
                            "linked": False,
                            "status": None,
                            "role_codes": [],
                            "mdm_username": None,
                        },
                    )
                    for s in payload["subjects"]
                },
            }
        else:
            role = payload["role_code"]
            data = {
                "changed": True,
                "enabled": bool(role),
                "linked": True,
                "status": "active" if role else "disabled",
                "role_codes": [role] if role else [],
                "mdm_username": payload["username"],
            }
            self.states[payload["subject"]] = data
        return httpx.Response(200, json={"code": 0, "message": "ok", "data": data}, request=request)


@pytest.fixture
def mdm(monkeypatch):
    fake = FakeMDM()
    monkeypatch.setattr(settings, "MDM_ADMIN_API_URL", "http://mdm-backend:8000")
    monkeypatch.setattr(settings, "MDM_SYNC_SECRET", SECRET)
    monkeypatch.setattr(portal_mdm_access.httpx, "post", fake.post)
    return fake


def test_admin_grants_changes_and_revokes_mdm_access(client, casdoor, admin, mdm):  # noqa: F811
    actor_sub, _, headers = admin()
    mdm.allowed_actors.add(actor_sub)
    name = uid("mdm")
    target = casdoor.add(name, "kb_editor", display="新同事")

    overview = client.get(f"{URL}/mdm-access", headers=headers)
    assert overview.status_code == 200, overview.text
    body = overview.json()
    assert body["configured"] and body["actor_allowed"]
    assert body["accounts"][target]["linked"] is False

    granted = client.put(
        f"{URL}/{target}/mdm-access", json={"role_code": "READ_ONLY_USER"}, headers=headers
    )
    assert granted.status_code == 200, granted.text
    assert granted.json()["role_codes"] == ["READ_ONLY_USER"]
    path, payload = mdm.calls[-1]
    assert path.endswith("/apply")
    assert (
        payload["actor_subject"] == actor_sub
        and payload["subject"] == target
        and payload["username"] == name
    )
    assert payload["full_name"] == "新同事"

    revoked = client.put(f"{URL}/{target}/mdm-access", json={"role_code": None}, headers=headers)
    assert revoked.status_code == 200 and revoked.json()["enabled"] is False

    db = SessionLocal()
    try:
        actions = {
            row.action for row in db.query(AuditLog).filter_by(target="账号", target_id=target[:40])
        }
    finally:
        db.close()
    assert {"开通主数据", "停用主数据"} <= actions


def test_mdm_rejection_and_outage_are_reported(client, casdoor, admin, mdm):  # noqa: F811
    _, _, headers = admin()
    target = casdoor.add(uid("mdm"))
    overview = client.get(f"{URL}/mdm-access", headers=headers).json()
    assert overview["configured"] and overview["actor_allowed"] is False
    assert "不是系统管理员" in overview["message"]
    denied = client.put(
        f"{URL}/{target}/mdm-access", json={"role_code": "SYS_ADMIN"}, headers=headers
    )
    assert denied.status_code == 403
    mdm.down = True
    unreachable = client.put(
        f"{URL}/{target}/mdm-access", json={"role_code": "SYS_ADMIN"}, headers=headers
    )
    assert unreachable.status_code == 502


def test_only_admins_with_portal_origin_and_valid_roles(client, casdoor, admin, lead, mdm):  # noqa: F811
    _, _, lead_headers = lead()
    target = casdoor.add(uid("mdm"))
    assert client.get(f"{URL}/mdm-access", headers=lead_headers).status_code == 403
    assert (
        client.put(
            f"{URL}/{target}/mdm-access", json={"role_code": "SYS_ADMIN"}, headers=lead_headers
        ).status_code
        == 403
    )
    actor_sub, _, headers = admin()
    mdm.allowed_actors.add(actor_sub)
    no_origin = {k: v for k, v in headers.items() if k != "Origin"}
    assert (
        client.put(
            f"{URL}/{target}/mdm-access", json={"role_code": "SYS_ADMIN"}, headers=no_origin
        ).status_code
        == 403
    )
    assert (
        client.put(
            f"{URL}/{target}/mdm-access", json={"role_code": "sys admin"}, headers=headers
        ).status_code
        == 422
    )
    assert mdm.calls == []


def test_feature_is_off_without_configuration(client, casdoor, admin, monkeypatch):  # noqa: F811
    monkeypatch.setattr(settings, "MDM_ADMIN_API_URL", "")
    _, _, headers = admin()
    overview = client.get(f"{URL}/mdm-access", headers=headers).json()
    assert overview == {
        "configured": False,
        "roles": [],
        "accounts": {},
        "actor_allowed": False,
        "message": "主数据开通服务尚未配置",
    }
    target = casdoor.add(uid("mdm"))
    assert (
        client.put(
            f"{URL}/{target}/mdm-access", json={"role_code": "SYS_ADMIN"}, headers=headers
        ).status_code
        == 503
    )
