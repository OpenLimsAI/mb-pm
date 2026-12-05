"""Server-to-server KB personal notes gateway tests (synthetic JWTs only)."""

import time
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from jose import jwt

from app.core.config import settings
from app.services import oidc_status

PREFIX = "/api/v1/integration/knowledge/notes"


@pytest.fixture
def kb_notes_gateway(client, token_factory, monkeypatch):
    monkeypatch.setattr(settings, "KNOWLEDGE_AI_ENABLED", True)
    monkeypatch.setattr(settings, "KNOWLEDGE_AI_CLIENT_ID", "kb-test")
    monkeypatch.setattr(settings, "OIDC_GLOBAL_LOGOUT_ENABLED", True)
    monkeypatch.setattr(settings, "CASDOOR_ACCOUNT_STATUS_VISIBLE", True)
    monkeypatch.setattr(settings, "PORTAL_PUBLIC_URL", "https://portal.example.test")
    monkeypatch.setattr(settings, "PORTAL_CLIENT_ID", "portal-test")
    monkeypatch.setattr(settings, "PORTAL_CLIENT_SECRET", "synthetic-portal-secret")
    subject = "kb-notes-" + uuid4().hex
    state = SimpleNamespace(
        subject=subject,
        role="kb_viewer",
        active=True,
        forbidden=False,
        unavailable=False,
    )

    class IAM:
        def __init__(self, **kwargs):
            assert kwargs.get("trust_env") is False

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, **kwargs):
            assert url.endswith("/api/login/oauth/introspect")
            if state.unavailable:
                raise httpx.ConnectError("synthetic IAM offline")
            claims = jwt.get_unverified_claims(kwargs["data"]["token"])
            return httpx.Response(
                200,
                json={
                    "active": state.active,
                    "client_id": "kb-test",
                    "sub": claims["sub"],
                },
            )

        def get(self, url, **kwargs):
            return httpx.Response(
                200,
                json={
                    "status": "ok",
                    "data": {
                        "id": kwargs["params"]["userId"],
                        "owner": settings.CASDOOR_ORG,
                        "isForbidden": state.forbidden,
                        "isDeleted": False,
                        "roles": [
                            {"owner": settings.CASDOOR_ORG, "name": state.role, "isEnabled": True}
                        ],
                        "needUpdatePassword": False,
                        "lastChangePasswordTime": "",
                    },
                },
            )

    monkeypatch.setattr(oidc_status.httpx, "Client", IAM)

    def headers(sub=None, role=None, aud=None, owner=None):
        raw = token_factory(
            role or state.role,
            sub=sub or state.subject,
            aud=aud or ["kb-test"],
            iat=int(time.time()),
            **({"owner": owner} if owner is not None else {}),
        )
        return {"Authorization": f"Bearer {raw}"}

    return SimpleNamespace(client=client, state=state, headers=headers, subject=subject)


def test_kb_notes_gateway_auth_boundaries(kb_notes_gateway):
    g = kb_notes_gateway
    assert g.client.get(PREFIX).status_code == 401
    assert g.client.get(PREFIX, headers=g.headers(aud=["portal-test"])).status_code == 401
    assert g.client.get(PREFIX, headers=g.headers(owner="other-org")).status_code == 403
    g.state.role = "pm_member"
    assert g.client.get(PREFIX, headers=g.headers(role="pm_member")).status_code == 403
    g.state.role = "kb_viewer"
    g.state.active = False
    assert g.client.get(PREFIX, headers=g.headers()).status_code == 401
    g.state.active = True
    g.state.unavailable = True
    assert g.client.get(PREFIX, headers=g.headers()).status_code == 503


def test_kb_notes_gateway_full_crud_and_user_isolation(kb_notes_gateway):
    g = kb_notes_gateway
    note_id = str(uuid4())
    payload = {
        "id": note_id,
        "title": "知识库笔记—论文证据",
        "content": "摘录\n层析纯度 99.2%\n\n我的想法\n需要复核放行标准",
        "source_app": "knowledge",
        "source_title": "Chromatography Study",
        "source_url": "https://kb.openlims.ai/?paper=sources%2Fa.md",
    }

    created = g.client.post(PREFIX, json=payload, headers=g.headers())
    assert created.status_code == 201, created.text
    assert created.json()["id"] == note_id
    assert created.json()["revision"] == 1

    # Idempotent retry with identical payload returns 201 without duplicating
    retried = g.client.post(PREFIX, json=payload, headers=g.headers())
    assert retried.status_code == 201
    assert retried.json()["revision"] == 1

    # Listing & counts for owner
    listed = g.client.get(PREFIX, params={"source_app": "knowledge"}, headers=g.headers())
    assert listed.status_code == 200
    assert listed.json()["total"] == 1
    assert listed.json()["items"][0]["title"] == "知识库笔记—论文证据"

    counts = g.client.get(f"{PREFIX}/counts", headers=g.headers())
    assert counts.status_code == 200
    assert counts.json()["all"] == 1
    assert counts.json()["knowledge"] == 1

    # Another KB user cannot see or modify User A's note
    other = "kb-other-" + uuid4().hex
    assert g.client.get(PREFIX, headers=g.headers(sub=other)).json()["total"] == 0
    assert g.client.get(f"{PREFIX}/{note_id}", headers=g.headers(sub=other)).status_code == 404

    # Update, trash, restore, and purge
    updated = g.client.put(
        f"{PREFIX}/{note_id}",
        json={
            "title": "更新后的知识库笔记",
            "content": "补充放行标准结论",
            "source_app": "knowledge",
            "source_title": "Chromatography Study",
            "source_url": "https://kb.openlims.ai/?paper=sources%2Fa.md",
            "revision": 1,
        },
        headers=g.headers(),
    )
    assert updated.status_code == 200
    assert updated.json()["revision"] == 2
    assert updated.json()["title"] == "更新后的知识库笔记"

    trashed = g.client.post(f"{PREFIX}/{note_id}/trash", json={"revision": 2}, headers=g.headers())
    assert trashed.status_code == 200
    assert trashed.json()["deleted_at"] is not None

    restored = g.client.post(
        f"{PREFIX}/{note_id}/restore", json={"revision": 3}, headers=g.headers()
    )
    assert restored.status_code == 200
    assert restored.json()["deleted_at"] is None

    trashed_again = g.client.post(
        f"{PREFIX}/{note_id}/trash", json={"revision": 4}, headers=g.headers()
    )
    assert trashed_again.status_code == 200

    purged = g.client.post(f"{PREFIX}/{note_id}/purge", json={"revision": 5}, headers=g.headers())
    assert purged.status_code == 204
    assert g.client.get(PREFIX, headers=g.headers()).json()["total"] == 0
