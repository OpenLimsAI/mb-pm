"""项目起止按任务实时派生；修改项目模式锁定主数据编号/名称并支持补充执行字段；子项目插入与调整顺序（Lv2）。"""

from datetime import date
from uuid import uuid4

from app.db.session import SessionLocal
from app.models import Project, SubProject, Task
from tests.test_project_structure import new_task, payload_from, set_task, url


def project_out(client, headers, pid: str) -> dict:
    return client.get(f"/api/v1/projects/{pid}", headers=headers).json()


def test_project_span_follows_tasks(client, auth_headers, project_factory):
    pid = project_factory("t-admin")
    out = project_out(client, auth_headers, pid)
    assert (out["planned_start"], out["planned_end"]) == ("2026-01-01", "2026-06-30")
    set_task(f"{pid}-t2", planned_end=date(2027, 3, 31))
    set_task(f"{pid}-t1", planned_start=date(2025, 11, 1))
    out = project_out(client, auth_headers, pid)
    assert (out["planned_start"], out["planned_end"]) == ("2025-11-01", "2027-03-31")
    listed = client.get("/api/v1/projects", params={"page_size": 2000}, headers=auth_headers).json()
    row = next(p for p in listed["items"] if p["id"] == pid)
    assert (row["planned_start"], row["planned_end"]) == ("2025-11-01", "2027-03-31")
    assert (
        client.get(url(pid), headers=auth_headers).json()["project"]["planned_end"] == "2027-03-31"
    )
    res = client.post(
        "/api/v1/baselines", json={"project_id": pid, "label": "起止测试"}, headers=auth_headers
    )
    assert res.status_code in (200, 201), res.text
    assert res.json()["snapshot"]["projectPlannedEnd"] == "2027-03-31"


def test_project_without_tasks_keeps_stored_span(client, auth_headers, project_factory):
    pid = project_factory("t-admin")
    body = payload_from(client.get(url(pid), headers=auth_headers).json())
    body["sub_projects"] = []
    assert client.put(url(pid), json=body, headers=auth_headers).status_code == 200
    out = project_out(client, auth_headers, pid)
    assert (out["planned_start"], out["planned_end"]) == ("2026-01-01", "2026-12-31")


def test_mdm_code_and_name_readonly_while_pm_supplement_editable(
    client, auth_headers, project_factory, iam_user, bearer
):
    owner = iam_user(f"t-pl-{uuid4().hex[:6]}", "project_lead")
    member = iam_user(f"t-pl-{uuid4().hex[:6]}", "project_lead")
    pid = project_factory(owner, member_ids=(member,))

    # 任何身份均不能在 PM 中修改项目编码或项目名称
    snap = client.get(url(pid), headers=auth_headers).json()
    bad_code = payload_from(snap)
    bad_code["project"] = {"code": f"RN-{uuid4().hex[:6].upper()}", "name": snap["project"]["name"]}
    assert client.put(url(pid), json=bad_code, headers=auth_headers).status_code == 403

    bad_name = payload_from(snap)
    bad_name["project"] = {"code": snap["project"]["code"], "name": "禁止在PM改名"}
    assert client.put(url(pid), json=bad_name, headers=auth_headers).status_code == 403
    assert (
        client.patch(
            f"/api/v1/projects/{pid}", json={"name": "禁止在PM改名"}, headers=auth_headers
        ).status_code
        == 403
    )

    # 非负责人的项目成员不能改 PM 补充字段
    supplement = payload_from(client.get(url(pid), headers=auth_headers).json())
    supplement["project"] = {
        "product_type": "多抗",
        "current_stage": "Ph1/2",
        "target_stage": "BLA",
        "pm_notes": "补充里程碑重点",
    }
    res = client.put(url(pid), json=supplement, headers=bearer(member, "project_lead"))
    assert res.status_code == 403

    # 项目负责人可正常修改 PM 补充字段
    res = client.put(url(pid), json=supplement, headers=bearer(owner, "project_lead"))
    assert res.status_code == 200, res.text
    assert res.json()["result"]["project_updated"] is True
    with SessionLocal() as db:
        proj = db.get(Project, pid)
        assert (proj.product_type, proj.current_stage, proj.target_stage, proj.pm_notes) == (
            "多抗",
            "Ph1/2",
            "BLA",
            "补充里程碑重点",
        )


def test_concurrent_supplement_edit_invalidates_draft(client, auth_headers, project_factory):
    pid = project_factory("t-admin")
    snap = client.get(url(pid), headers=auth_headers).json()
    assert (
        client.patch(
            f"/api/v1/projects/{pid}", json={"pm_notes": "他人补充了备注"}, headers=auth_headers
        ).status_code
        == 200
    )
    res = client.put(url(pid), json=payload_from(snap), headers=auth_headers)
    assert res.status_code == 409 and "已被他人修改" in res.json()["detail"]


def test_reorder_and_insert_sub_projects(client, auth_headers, project_factory):
    pid = project_factory("t-admin")
    with SessionLocal() as db:
        db.add(
            SubProject(
                id=f"{pid}-sp2",
                name="第二子项目",
                project_id=pid,
                stage="IND",
                module="DSP",
                status="未开始",
                sort_order=5,
            )
        )
        db.commit()
    snap = client.get(url(pid), headers=auth_headers).json()
    assert [s["id"] for s in snap["sub_projects"]] == [f"{pid}-sp", f"{pid}-sp2"]
    body = payload_from(snap)
    inserted = {
        "key": "mid",
        "name": "插入的子项目",
        "module": "DP",
        "stage": "IND",
        "tasks": [new_task("mt", "M-1", "t-admin", "2026-03-01", "2026-03-10")],
    }
    body["sub_projects"] = [body["sub_projects"][1], inserted, body["sub_projects"][0]]
    res = client.put(url(pid), json=body, headers=auth_headers)
    assert res.status_code == 200, res.text
    assert res.json()["result"]["reordered"] is True
    assert [s["name"] for s in res.json()["sub_projects"]] == [
        "第二子项目",
        "插入的子项目",
        "测试子项目",
    ]
    assert [
        s["name"] for s in client.get("/api/v1/sub-projects", headers=auth_headers).json() if s["project_id"] == pid
    ] == ["第二子项目", "插入的子项目", "测试子项目"]
