"""Explicit execution fields and authoritative MDM server-to-server sync schemas."""

from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

ProductType = Literal["单抗", "多抗", "其他"]
Stage = Literal["临床前", "IND", "Ph1/2", "Ph3", "BLA", "商业化", "上市后"]
PRODUCT_TYPES = ["单抗", "多抗", "其他"]
STAGES = ["临床前", "IND", "Ph1/2", "Ph3", "BLA", "商业化", "上市后"]


class MDMExecutionProject(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    code: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=200)
    product_type: ProductType
    current_stage: Stage
    target_stage: Stage
    owner_id: str = Field(min_length=1, max_length=64)
    planned_start: date
    planned_end: date
    description: str | None = Field(default=None, max_length=4000)

    @model_validator(mode="after")
    def valid_dates(self):
        if self.planned_end < self.planned_start:
            raise ValueError("计划结束不能早于计划开始")
        return self


class MDMProjectCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    request_id: UUID
    source_id: str = Field(
        default="mdm", min_length=1, max_length=64, pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]*$"
    )
    source_project_id: str = Field(min_length=1, max_length=64, pattern=r"^[1-9][0-9]*$")
    project: MDMExecutionProject


class MDMSyncActor(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)
    username: str | None = Field(default=None, max_length=64)
    issuer: str | None = Field(default=None, max_length=512)
    subject: str | None = Field(default=None, max_length=255)


class MDMSyncSnapshot(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)
    project_code: str = Field(min_length=1, max_length=40)
    project_name: str = Field(min_length=1, max_length=255)
    project_name_en: str | None = Field(default=None, max_length=255)
    project_type: str | None = Field(default=None, max_length=32)
    project_phase: str | None = Field(default=None, max_length=32)
    project_category: str | None = Field(default=None, max_length=32)
    project_nature: str | None = Field(default=None, max_length=64)
    owning_function: str | None = Field(default=None, max_length=32)
    department: str | None = Field(default=None, max_length=64)
    program_name: str | None = Field(default=None, max_length=128)
    objective: str | None = Field(default=None, max_length=4000)
    planned_start_date: str | None = Field(default=None, max_length=20)
    planned_end_date: str | None = Field(default=None, max_length=20)
    description: str | None = Field(default=None, max_length=10000)
    notes: str | None = Field(default=None, max_length=10000)
    status: str = Field(default="proposed", max_length=32)
    version: int | None = None


class MDMProjectSync(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    mode: Literal["sync"] = "sync"
    request_id: UUID
    source_id: str = Field(
        default="mdm", min_length=1, max_length=64, pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]*$"
    )
    source_project_id: str = Field(min_length=1, max_length=64, pattern=r"^[1-9][0-9]*$")
    existing_pm_project_id: str | None = Field(
        default=None, max_length=64, pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]*$"
    )
    deleted: bool = False
    actor: MDMSyncActor = Field(default_factory=MDMSyncActor)
    mdm: MDMSyncSnapshot
