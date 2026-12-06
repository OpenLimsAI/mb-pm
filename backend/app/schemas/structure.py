"""项目结构编辑（修改项目模式「统一保存」）的请求体。

前端提交编辑后的完整结构：子项目（有序）→ 任务；已有对象带 id，新建对象只有 key。
前置依赖用任务的 id 或 key 引用；后端与当前库比对后在一个事务里增删改。
"""

from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.business_values import MAX_EFFORT, DatedInput
from app.schemas.finance import ProjectFinanceUpdate


def _text(value: str) -> str:
    value = value.strip()
    if not value:
        raise ValueError("不能为空")
    return value


class StructureTaskIn(DatedInput):
    id: str | None = Field(default=None, max_length=64)
    key: str = Field(min_length=1, max_length=80)
    code: str = Field(min_length=1, max_length=50)
    name: str = Field(min_length=1, max_length=200)
    is_milestone: bool = False
    owner_id: str = Field(min_length=1, max_length=64)
    planned_start: date
    planned_end: date
    estimated_effort: Decimal = Field(default=Decimal(0), ge=0, le=MAX_EFFORT)
    cost_budget: Decimal | None = Field(default=None, ge=0, le=99_999_999)
    notes: str | None = Field(default=None, max_length=2000)
    predecessors: list[str] = Field(default_factory=list, max_length=200)

    @field_validator("code", "name")
    @classmethod
    def _required_text(cls, value: str) -> str:
        return _text(value)


class StructureSubIn(BaseModel):
    id: str | None = Field(default=None, max_length=64)
    key: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=200)
    module: str = Field(min_length=1, max_length=20)
    stage: str = Field(min_length=1, max_length=20)
    tasks: list[StructureTaskIn] = Field(default_factory=list, max_length=2000)

    @field_validator("name", "module", "stage")
    @classmethod
    def _required_text(cls, value: str) -> str:
        return _text(value)


class StructureProjectIn(DatedInput):
    """项目管理补充信息（Lv1）；主数据编码与名称仅可原样传入核验，禁止修改。"""

    code: str | None = Field(default=None, max_length=40)
    name: str | None = Field(default=None, max_length=200)
    owner_id: str | None = Field(default=None, max_length=64)
    product_type: Literal["单抗", "多抗", "其他"] | None = None
    current_stage: Literal["临床前", "IND", "Ph1/2", "Ph3", "BLA", "商业化", "上市后"] | None = None
    target_stage: Literal["临床前", "IND", "Ph1/2", "Ph3", "BLA", "商业化", "上市后"] | None = None
    planned_start: date | None = None
    planned_end: date | None = None
    pm_notes: str | None = Field(default=None, max_length=4000)
    template_id: str | None = Field(default=None, max_length=64)
    template_version: str | None = Field(default=None, max_length=20)

    @field_validator("code", "name")
    @classmethod
    def _optional_text(cls, value: str | None) -> str | None:
        return None if value is None else _text(value)

    @model_validator(mode="after")
    def _valid_span(self):
        if (
            self.planned_start is not None
            and self.planned_end is not None
            and self.planned_end < self.planned_start
        ):
            raise ValueError("计划结束不能早于计划开始")
        return self


class StructureSaveIn(BaseModel):
    # 进入修改模式时读到的结构版本；保存时与当前库比对，防止覆盖他人的修改
    version: str = Field(min_length=64, max_length=64)
    summary: str | None = Field(default=None, max_length=200)
    # 缺省表示不改项目补充信息
    project: StructureProjectIn | None = None
    # 缺省 / null 保留预算；提供时与项目结构在同一事务里保存
    finance: ProjectFinanceUpdate | None = None
    sub_projects: list[StructureSubIn] = Field(max_length=200)
