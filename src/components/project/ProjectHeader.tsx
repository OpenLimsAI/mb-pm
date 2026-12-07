import { ArrowLeft, Calendar, ExternalLink, FileText, Lock, PencilLine, User } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { Project } from '../../types'
import { Button, Card, HealthTag, Tag, Avatar } from '../ui'
import { findUser, getProjectSpan, templates as allTemplates } from '../../mock'
import { getProjectSummary } from '../../lib/analytics'
import { MDM_STATUS_LABELS, labelOrRaw } from '../../lib/mdmLabels'
import { cn } from '../../lib/cn'
import { ProjectMDMLink } from './ProjectMDMLink'

export function ProjectHeader({ project, onEdit, editDisabledReason }: {
  project: Project
  /** 「修改项目」入口（有 project.edit 权限且不在修改中时传入） */
  onEdit?: () => void
  editDisabledReason?: string
}) {
  const owner = findUser(project.ownerId)
  const summary = getProjectSummary(project)
  const template = allTemplates.find((t) => t.id === project.templateId)
  const mdmStatus = project.mdmInfo?.status ? labelOrRaw(MDM_STATUS_LABELS, project.mdmInfo.status) : null

  return (
    <Card className="p-5">
      {/* 返回 + 前往主数据查看 + 修改项目（补充执行信息、预算与计划结构；主数据登记字段只读） */}
      <div className="flex items-center justify-between gap-3 mb-3">
        <Link to="/projects" className="inline-flex items-center gap-1 text-xs text-ink-500 hover:text-ink-900">
          <ArrowLeft className="w-3 h-3" /> 返回项目列表
        </Link>
        <div className="flex items-center gap-2">
          <ProjectMDMLink
            projectId={project.id}
            className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded border border-ink-200 text-ink-600 hover:text-ink-900 hover:border-ink-300"
            title="主数据登记字段仅可在主数据管理模块中更改"
          >
            <Lock className="w-3 h-3" /> 主数据详情 <ExternalLink className="w-3 h-3" />
          </ProjectMDMLink>
          {onEdit && (
            <Button
              size="sm"
              icon={<PencilLine className="w-3.5 h-3.5" />}
              disabled={!!editDisabledReason}
              title={editDisabledReason ?? '补充负责人、产品类型、执行阶段、预算、子项目、任务和前置依赖（主数据字段只读）'}
              onClick={onEdit}
            >
              修改项目
            </Button>
          )}
        </div>
      </div>

      <div className="flex items-start gap-6">
        {/* 主体信息 */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <span className="text-xs font-mono text-ink-500">{project.code}</span>
            <HealthTag health={project.health} />
            <Tag tone={project.status === '活跃' ? 'green' : 'gray'}>{project.status}</Tag>
            {mdmStatus && (
              <Tag tone="blue" className="gap-1">
                <Lock className="w-2.5 h-2.5" /> 主数据 · {mdmStatus}
              </Tag>
            )}
          </div>
          <h1 className="text-2xl font-semibold text-ink-900 mb-2">{project.name}</h1>
          {project.description && (
            <p className="text-sm text-ink-700 mb-2">{project.description}</p>
          )}
          {project.pmNotes && (
            <p className="text-xs text-ink-600 bg-ink-50 border border-ink-200/70 rounded px-2.5 py-1.5 mb-3">
              执行补充：{project.pmNotes}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 mb-3">
            <Tag tone="gray">{project.productType}</Tag>
            <Tag tone="blue">当前 · {project.currentStage}</Tag>
            <Tag tone="purple">目标 · {project.targetStage}</Tag>
            {template && (
              <Tag tone="gray" className="gap-1">
                <FileText className="w-3 h-3" />
                {template.name} {project.templateVersion}
              </Tag>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-ink-500">
            {owner && (
              <div className="flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" />
                <span>负责人</span>
                <Avatar user={owner} size="sm" />
                <span className="text-ink-900 font-medium">{owner.displayName}</span>
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" />
              <span title="按任务计划实时计算：最早开始 → 最晚结束">{getProjectSpan(project).start} → {getProjectSpan(project).end}</span>
            </div>
          </div>
        </div>

        {/* 进度环 */}
        <ProgressRing percent={project.progress} health={project.health} />

        {/* KPI 列 */}
        <div className="hidden lg:grid grid-cols-2 gap-3 w-56">
          <KpiBlock label="总任务" value={summary.taskCount} tone="blue" />
          <KpiBlock label="已完成" value={summary.doneCount} tone="green" />
          <KpiBlock label="关键路径" value={summary.criticalPathCount} tone="red" />
          <KpiBlock label="需关注" value={summary.delayedCount} tone={summary.delayedCount > 0 ? 'red' : 'gray'} />
        </div>
      </div>
    </Card>
  )
}

function ProgressRing({ percent, health }: { percent: number; health: 'green' | 'yellow' | 'red' }) {
  const r = 38
  const c = 2 * Math.PI * r
  const offset = c - (percent / 100) * c
  const colorClass = health === 'red' ? 'stroke-red-500' : health === 'yellow' ? 'stroke-amber-500' : 'stroke-emerald-500'
  return (
    <div className="relative shrink-0 w-24 h-24" aria-label={`进度 ${percent}%`}>
      <svg className="-rotate-90" viewBox="0 0 100 100">
        <circle cx="50" cy="50" r={r} className="fill-none stroke-ink-100" strokeWidth="8" />
        <circle
          cx="50" cy="50" r={r}
          strokeWidth="8" strokeLinecap="round"
          className={cn('fill-none transition-all', colorClass)}
          strokeDasharray={c}
          strokeDashoffset={offset}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-semibold text-ink-900 leading-none">{percent}</span>
        <span className="text-xs text-ink-500 mt-1">%</span>
      </div>
    </div>
  )
}

function KpiBlock({ label, value, tone }: { label: string; value: number; tone: 'blue' | 'green' | 'red' | 'gray' }) {
  const map = {
    blue: 'bg-brand-50 text-brand-700',
    green: 'bg-emerald-50 text-emerald-700',
    red: 'bg-red-50 text-red-700',
    gray: 'bg-ink-100 text-ink-700',
  }
  return (
    <div className={cn('px-3 py-2 rounded-md', map[tone])}>
      <div className="text-xs opacity-80">{label}</div>
      <div className="text-xl font-semibold leading-tight">{value}</div>
    </div>
  )
}
