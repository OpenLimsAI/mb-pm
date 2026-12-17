"""门户「账号管理」开通主数据（MDM）访问：服务端签名调用 MDM 私网接口。

主数据账号授权独立于门户：门户只负责把系统管理员的操作转交给 MDM，MDM 再核对该管理员本人
在主数据中是否为系统管理员，并以其名义写入主数据审计。签名使用与 MDM 共享的 MDM_SYNC_SECRET，
令牌前缀 pm-admin 与 MDM 发给本系统的 mdm-sync 令牌互不通用；地址只来自服务端配置。
"""

import hashlib
import hmac
import json
import logging
import time
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.core.config import settings
from app.services import accounts
from app.services.accounts import Actor

log = logging.getLogger(__name__)

PREFIX = "pm-admin"
BASE_PATH = "/api/v1/integration/portal/mdm-access"


def configured() -> bool:
    return bool(_base()) and len(settings.MDM_SYNC_SECRET) >= 32


def _base() -> str:
    value = settings.MDM_ADMIN_API_URL.strip().rstrip("/")
    if not value:
        return ""
    parts = urlsplit(value)
    if parts.scheme not in {"http", "https"} or not parts.hostname or parts.query or parts.fragment:
        return ""
    return value


def _sign(path: str, body: str, now: int | None = None) -> str:
    ts = int(time.time()) if now is None else int(now)
    message = f"{PREFIX}\n{ts}\n{path}\n{body}".encode()
    sig = hmac.new(settings.MDM_SYNC_SECRET.encode(), message, hashlib.sha256).hexdigest()
    return f"{PREFIX}.{ts}.{sig}"


def _call(action: str, payload: dict) -> dict:
    if not configured():
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "主数据开通服务尚未配置")
    path = f"{BASE_PATH}/{action}"
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    try:
        response = httpx.post(
            _base() + path,
            content=body.encode(),
            headers={
                "Authorization": f"Bearer {_sign(path, body)}",
                "Content-Type": "application/json",
            },
            timeout=10.0,
        )
    except httpx.HTTPError:
        log.warning("主数据开通服务暂不可达（%s）", action)
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "主数据服务暂不可达，请稍后重试") from None
    try:
        data = response.json()
    except ValueError:
        data = {}
    if response.status_code >= 400:
        message = data.get("message") if isinstance(data, dict) else None
        code = response.status_code if response.status_code in (400, 403, 404, 409) else 502
        raise HTTPException(code, message or "主数据开通失败，请稍后重试")
    return data.get("data") or {}


def overview(db: Session, actor: Actor) -> dict:
    """账号列表中每个账号的主数据开通状态及可选角色（仅系统管理员）。"""
    accounts._admin_only(actor)
    if not configured():
        return {
            "configured": False,
            "roles": [],
            "accounts": {},
            "actor_allowed": False,
            "message": "主数据开通服务尚未配置",
        }
    subjects = [a.id for a in accounts.snapshot(db, actor).accounts]
    try:
        data = _call("describe", {"actor_subject": actor.subject, "subjects": subjects})
    except HTTPException as exc:
        if exc.status_code == status.HTTP_403_FORBIDDEN:
            return {
                "configured": True,
                "roles": [],
                "accounts": {},
                "actor_allowed": False,
                "message": exc.detail,
            }
        raise
    return {
        "configured": True,
        "roles": data.get("roles", []),
        "accounts": data.get("accounts", {}),
        "actor_allowed": True,
        "message": "",
    }


def update(db: Session, actor: Actor, subject: str, role_code: str | None) -> dict:
    """开通 / 改角色（role_code）或停用（None）指定账号的主数据访问。"""
    accounts._admin_only(actor)
    account = accounts._target(subject)
    if account.get("isForbidden"):
        raise HTTPException(status.HTTP_409_CONFLICT, "该账号已在 IAM 停用，请先启用再开通主数据")
    result = _call(
        "apply",
        {
            "actor_subject": actor.subject,
            "subject": subject,
            "username": account["name"],
            "email": account.get("email") or "",
            "full_name": (account.get("displayName") or account["name"])[:128],
            "role_code": role_code,
            "reason": f"门户账号管理：{actor.username} {'开通主数据角色 ' + role_code if role_code else '停用主数据访问'}",
        },
    )
    accounts._audit(
        db,
        actor,
        "开通主数据" if role_code else "停用主数据",
        subject,
        {"username": account["name"], "mdm_role": role_code, "result": result},
    )
    db.commit()
    return result
