"""项目管理模块不再允许通过复制直接新建项目（所有项目仅可在主数据管理中创建）。"""

from uuid import uuid4

import pytest


@pytest.mark.parametrize("role", ["admin", "cmc_lead", "project_lead", "rd"])
def test_copy_project_endpoint_is_forbidden(client, project_factory, iam_user, bearer, role):
    uid = iam_user(f"copy-forbid-{role}", role)
    pid = project_factory("t-admin")
    res = client.post(
        f"/api/v1/projects/{pid}/copy",
        json={"code": f"CP-{uuid4().hex[:6].upper()}", "name": "禁止复制新建"},
        headers=bearer(uid, role),
    )
    assert res.status_code == 403
