// 项目「修改项目」页（列表页或详情页顶栏「修改项目」进入，权限 project.edit）：
// · 主数据登记信息（只读）：项目编码、项目名称、类型、性质、主责部门、主数据描述等，仅可在主数据管理模块中更改；
// · 项目管理补充信息（可修改）：负责人、研发产品类型、当前/目标阶段、初始计划起止（无任务时）、执行补充说明；
// · 项目预算：预算卡内直接编辑，与补充信息和结构一起提交；
// · 项目结构：支持一键套用研发模板、复制已有项目计划结构，或手动增删改子项目、任务 / 里程碑、前置依赖，点「保存修改」一次性提交。

import { Fragment, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Copy, ExternalLink, Info, Loader2, Lock, PencilLine, Plus, RotateCcw, Sparkles } from 'lucide-react'
import axios from 'axios'
import type { ProductType, Project, Stage, User } from '../../types'
import { Button, Card, CardBody, EmptyState, StatusTag } from '../ui'
import { TODAY, productTypes, projects, stages, users } from '../../mock'
import { useAuth } from '../../store/auth'
import { useTemplatesStore } from '../../store/templates'
import { getStructure, saveStructure, type StructureSaveResult } from '../../api/structure'
import { refreshAllData } from '../../data/bootstrap'
import { useDataStore } from '../../store/data'
import {
  AddSubButton, AddSubForm, EditorDrawer, InsertHint, PredecessorPicker, SaveBar, StructureCounts, SubCard, TaskRow,
} from '../structure/StructureEditorKit'
import * as S from '../../lib/projectStructure'
import { cn } from '../../lib/cn'
import { ProjectBudgetCard } from './ProjectBudgetCard'
import { ProjectMDMLink } from './ProjectMDMLink'
import { financeDraftState, toFinanceDraft, type FinanceDraft } from '../../lib/financeDraft'
import { ADD_TO_TEAM_HINT, teamIds } from '../../lib/projectTeam'
import {
  MDM_CATEGORY_LABELS, MDM_FUNCTION_LABELS, MDM_NATURE_LABELS,
  MDM_PHASE_LABELS, MDM_STATUS_LABELS, MDM_TYPE_LABELS, labelOrRaw,
} from '../../lib/mdmLabels'

type EditorState =
  | { mode: 'create'; subKey: string; index?: number; after?: S.DraftTask }
  | { mode: 'edit'; subKey: string; task: S.DraftTask }

function errorText(error: unknown): { status?: number; text: string } {
  if (axios.isAxiosError(error)) {
    const detail = (error.response?.data as { detail?: unknown } | undefined)?.detail
    if (typeof detail === 'string') return { status: error.response?.status, text: detail }
    if (Array.isArray(detail) && detail.length) {
      const msg = (detail[0] as { msg?: unknown })?.msg
      return { status: error.response?.status, text: typeof msg === 'string' ? msg.replace(/^Value error, /, '') : '提交的内容无效' }
    }
    if (!error.response) return { text: '无法连接服务器，请稍后重试。' }
  }
  return { text: '操作失败，请稍后重试。' }
}

function savedMessage(r: StructureSaveResult): string {
  const parts = [
    r.projectUpdated && '补充了项目执行信息',
    r.financeUpdated && '修改了项目预算',
    r.createdSubProjects && `新增 ${r.createdSubProjects} 个子项目`,
    r.deletedSubProjects && `删除 ${r.deletedSubProjects} 个子项目`,
    r.createdTasks && `新增 ${r.createdTasks} 个任务`,
    r.updatedTasks && `修改 ${r.updatedTasks} 个任务`,
    r.deletedTasks && `删除 ${r.deletedTasks} 个任务`,
    (r.addedDependencies || r.removedDependencies) && `依赖 +${r.addedDependencies} / −${r.removedDependencies}`,
    r.reordered && '调整了顺序',
  ].filter(Boolean)
  return parts.length ? `项目修改已保存：${parts.join('、')}。` : '项目修改已保存。'
}

const DISCARD = '放弃未保存的项目补充与计划修改？'

export function ProjectStructureEditor({ project, onExit }: { project: Project; onExit: (message?: string) => void }) {
  const online = useDataStore((s) => s.mode) === 'api'
  const [initial, setInitial] = useState<S.ProjectDraft | null>(null)
  const [draft, setDraft] = useState<S.ProjectDraft | null>(null)
  const [financeDraft, setFinanceDraft] = useState<FinanceDraft | null>(null)
  const [initialFinance, setInitialFinance] = useState<FinanceDraft | null>(null)
  const [taskCosts, setTaskCosts] = useState<Record<string, number>>({})
  const [loadError, setLoadError] = useState('')
  const [reload, setReload] = useState(0)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [addingSubAt, setAddingSubAt] = useState<number | null>(null)
  const currentUser = useAuth((s) => s.currentUser)
  const canEditInfo = currentUser?.role === 'admin' || currentUser?.role === 'cmc_lead' || currentUser?.id === project.ownerId
  const [summary, setSummary] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [stale, setStale] = useState(false)

  useEffect(() => {
    if (!online) return
    let active = true
    getStructure(project.id)
      .then((snap) => {
        if (!active) return
        const d = S.fromSnapshot(snap)
        setInitial(d)
        setDraft(d)
        const budget = toFinanceDraft(snap.finance, 0, `${snap.project.plannedStart.slice(0, 4)}-${snap.project.plannedEnd.slice(0, 4)}`)
        setInitialFinance(budget)
        setFinanceDraft(budget)
        setTaskCosts(Object.fromEntries(snap.tasks.map((task) => [task.id, task.actualCost ?? 0])))
        setLoadError('')
        setSaveError('')
        setStale(false)
      })
      .catch((e) => { if (active) setLoadError(errorText(e).text) })
    return () => { active = false }
  }, [project.id, online, reload])

  const financeDirty = !!financeDraft && JSON.stringify(financeDraft) !== JSON.stringify(initialFinance)
  const financeState = financeDraft ? financeDraftState(financeDraft) : null
  const dirty = financeDirty || (!!draft && !!initial && !S.sameStructure(draft, initial))

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    const guardLinks = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = (event.target as Element | null)?.closest?.('a[href]')
      if (!link || link.getAttribute('target') === '_blank') return
      if (!window.confirm(DISCARD)) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('click', guardLinks, true)
    return () => {
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('click', guardLinks, true)
    }
  }, [dirty])

  const conflicts = useMemo(() => (draft ? S.dateConflicts(draft) : new Map<string, string>()), [draft])
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [])
  const codeOf = useMemo(() => new Map(draft ? S.allTasks(draft).map(({ task }) => [task.key, S.effectiveCode(draft, task.code)]) : []), [draft])

  const cancel = () => {
    if (dirty && !window.confirm(DISCARD)) return
    onExit()
  }

  const save = async () => {
    if (!draft || saving) return
    if (financeDirty && financeState?.invalid) { setSaveError('请检查预算：金额须在 0–99,999,999 万元之间，财年最多 20 字，备注最多 200 字，且不能包含控制字符。'); return }
    const problem = S.draftProblem(draft)
    if (problem) { setSaveError(problem); return }
    setSaving(true)
    setSaveError('')
    let message: string
    try {
      message = savedMessage((await saveStructure(project.id, { ...S.toSaveRequest(draft, summary), ...(financeDirty && financeState ? { finance: financeState.value } : {}) })).result)
    } catch (e) {
      const { status, text } = errorText(e)
      if (status === 409 && text.includes('已被他人修改')) setStale(true)
      setSaveError(text)
      setSaving(false)
      return
    }
    try {
      await refreshAllData()
    } catch {
      message += '页面数据刷新失败，请手动刷新页面查看最新项目。'
    }
    onExit(message)
  }

  if (!online) {
    return (
      <Card>
        <EmptyState
          title="离线演示模式不支持修改项目"
          description="连接后端并使用 IAM 登录后，可在「修改项目」中补充项目执行信息、预算与计划结构。"
          action={<Button onClick={() => onExit()}>返回</Button>}
        />
      </Card>
    )
  }
  if (loadError) {
    return (
      <Card>
        <CardBody className="flex items-center gap-3 text-sm">
          <AlertTriangle className="w-4 h-4 text-red-600" />
          <span className="text-red-700 flex-1">读取项目信息失败：{loadError}</span>
          <Button size="sm" onClick={() => setReload((v) => v + 1)}>重试</Button>
          <Button size="sm" variant="ghost" onClick={() => onExit()}>返回</Button>
        </CardBody>
      </Card>
    )
  }
  if (!draft || !financeDraft) {
    return <div className="py-12 text-center text-sm text-ink-500 flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />正在读取项目信息…</div>
  }

  const counts = S.counts(draft)
  const addSubForm = (index: number) => (
    <Card><CardBody><AddSubForm requireModuleStage onCancel={() => setAddingSubAt(null)} onSubmit={(f) => { setDraft((d) => (d ? S.addSub(d, f, index) : d)); setAddingSubAt(null) }} /></CardBody></Card>
  )
  return (
    <div className="pb-24">
      <div className="flex items-start justify-between gap-4 mb-4">
        <div>
          <h2 className="text-xl font-semibold text-ink-900 flex items-center gap-2">
            <PencilLine className="w-5 h-5 text-brand-600" /> 修改项目
          </h2>
          <p className="text-sm text-ink-500 mt-1">
            主数据登记信息（如项目编码、项目名称）仅可在主数据管理模块修改；下方可补充负责人、产品类型、执行阶段、预算与三级 WBS 计划，点「保存修改」一次性生效。
          </p>
        </div>
        <StructureCounts {...counts} />
      </div>

      {stale && (
        <div role="alert" className="mb-3 p-3 rounded-lg bg-amber-50 text-amber-800 text-sm flex items-center gap-3">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="flex-1">修改期间有人更新了这个项目的结构或预算，本次修改未保存。重新载入会放弃本次修改。</span>
          <Button size="sm" icon={<RotateCcw className="w-3.5 h-3.5" />} onClick={() => setReload((v) => v + 1)}>重新载入</Button>
        </div>
      )}

      <div className="space-y-3">
        <MDMReadOnlyCard projectId={project.id} draft={draft} />

        <PMSupplementCard
          draft={draft}
          canEdit={canEditInfo}
          disabled={saving}
          onChange={(patch) => { setDraft((d) => (d ? S.updateProjectInfo(d, patch) : d)); setSaveError('') }}
        />

        <ProjectBudgetCard project={project} editor={{
          draft: financeDraft,
          onChange: (value) => { setFinanceDraft(value); setSaveError('') },
          spent: Object.values(taskCosts).reduce((sum, cost) => sum + cost, 0),
          groups: draft.subs.map((sub) => ({
            id: sub.key, name: sub.name,
            total: sub.tasks.reduce((sum, task) => sum + (task.costBudget ?? 0), 0),
            cost: sub.tasks.reduce((sum, task) => sum + (task.id ? taskCosts[task.id] ?? 0 : 0), 0),
          })),
          disabled: saving,
          showRequiredError: financeDirty,
        }} />

        {draft.subs.length === 0 && addingSubAt === null && (
          <BlankPlanInitializer
            currentProjectId={project.id}
            draft={draft}
            onApply={({ nextDraft, suggestedBudget }) => {
              setDraft(nextDraft)
              if (Number(financeDraft.totalBudget) === 0 && suggestedBudget > 0) {
                setFinanceDraft((f) => (f ? { ...f, totalBudget: String(suggestedBudget) } : f))
              }
              setSaveError('')
            }}
            onAddManualSub={() => setAddingSubAt(0)}
          />
        )}

        {draft.subs.map((sub, si) => (
          <Fragment key={sub.key}>
          {addingSubAt === si && addSubForm(si)}
          <SubCard
            value={{ name: sub.name, module: sub.module, stage: sub.stage }}
            taskCount={sub.tasks.length}
            onChange={(f) => setDraft((d) => (d ? S.updateSub(d, sub.key, f) : d))}
            onDelete={() => setDraft((d) => (d ? S.deleteSub(d, sub.key) : d))}
            deleteBlockedReason={S.subDeleteBlocked(sub)}
            onAddTask={() => setEditor({ mode: 'create', subKey: sub.key })}
            onDropAtEnd={(id) => setDraft((d) => (d ? S.moveTask(d, id, sub.key, sub.tasks.length) : d))}
            onInsertBefore={() => setAddingSubAt(si)}
            dnd={{
              id: sub.key,
              onDrop: (id, where) => setDraft((d) => (d ? S.moveSub(d, id, where === 'before' ? si : si + 1) : d)),
              onMove: (delta) => {
                const to = delta < 0 ? si - 1 : si + 2
                if (to >= 0 && to <= draft.subs.length) setDraft((d) => (d ? S.moveSub(d, sub.key, to) : d))
              },
            }}
          >
            {sub.tasks.map((t, i) => (
              <TaskRow
                key={t.key}
                code={S.effectiveCode(draft, t.code)}
                name={t.name}
                isMilestone={t.isMilestone}
                tag={userById.get(t.ownerId)?.displayName ?? null}
                durationDays={S.durationDays(t.plannedStart, t.plannedEnd)}
                effort={t.estimatedEffort}
                predecessorCodes={t.predecessors.map((k) => codeOf.get(k) ?? k)}
                warning={conflicts.get(t.key)}
                extra={t.status !== '未开始' ? <StatusTag status={t.status} /> : t.id === null ? <span className="text-[10px] text-brand-700 bg-brand-50 border border-brand-200 rounded px-1">新增</span> : null}
                deleteBlockedReason={t.lockedReason}
                codeClassName="w-28"
                onEdit={() => setEditor({ mode: 'edit', subKey: sub.key, task: t })}
                onDelete={() => setDraft((d) => (d ? S.deleteTask(d, t.key) : d))}
                onInsertBefore={() => setEditor({ mode: 'create', subKey: sub.key, index: i, after: sub.tasks[i - 1] })}
                dnd={{
                  id: t.key,
                  onDrop: (id, where) => setDraft((d) => (d ? S.moveTask(d, id, sub.key, where === 'before' ? i : i + 1) : d)),
                  onMove: (delta) => {
                    const to = delta < 0 ? i - 1 : i + 2
                    if (to >= 0 && to <= sub.tasks.length) setDraft((d) => (d ? S.moveTask(d, t.key, sub.key, to) : d))
                  },
                }}
              />
            ))}
          </SubCard>
          </Fragment>
        ))}

        {addingSubAt !== null && addingSubAt >= draft.subs.length
          ? addSubForm(draft.subs.length)
          : draft.subs.length > 0 && <AddSubButton onClick={() => setAddingSubAt(draft.subs.length)} />}
      </div>

      <SaveBar
        summary={summary}
        onSummary={setSummary}
        error={saveError || undefined}
        saving={saving}
        saveLabel="保存修改"
        saveDisabled={!dirty || stale || (financeDirty && !!financeState?.invalid)}
        onCancel={cancel}
        onSave={save}
      >
        <span className={cn('text-xs shrink-0', dirty ? 'text-amber-700' : 'text-ink-400')}>{dirty ? '有未保存的修改' : '尚未修改'}</span>
      </SaveBar>

      {editor && (
        <ProjectTaskDrawer
          key={editor.mode === 'edit' ? editor.task.key : `create-${editor.subKey}-${editor.index ?? 'end'}`}
          draft={draft}
          state={editor}
          project={project}
          onClose={() => setEditor(null)}
          onSubmit={(input) => {
            setDraft((d) => {
              if (!d) return d
              return editor.mode === 'edit'
                ? S.updateTask(d, editor.task.key, input)
                : S.addTask(d, editor.subKey, input, editor.index)
            })
            setEditor(null)
          }}
        />
      )}
    </div>
  )
}

/** 仅允许项目团队成员（含本次改派的新项目负责人）作为任务负责人；已有任务若原负责人已被移出团队或停用，编辑时仍保留该选项。 */
function ownerOptions(project: Project, draftOwnerId: string, currentOwnerId?: string): User[] {
  const allowed = teamIds(project)
  if (draftOwnerId) allowed.add(draftOwnerId)
  return users.filter((u) => (u.isActive && allowed.has(u.id)) || u.id === currentOwnerId)
}

function ProjectTaskDrawer({ draft, state, project, onClose, onSubmit }: {
  draft: S.ProjectDraft
  state: EditorState
  project: Project
  onClose: () => void
  onSubmit: (input: S.TaskInput) => void
}) {
  const editing = state.mode === 'edit' ? state.task : null
  const today = TODAY.toISOString().slice(0, 10)
  const after = state.mode === 'create' ? state.after : undefined
  const defaultStart = after
    ? (after.isMilestone ? after.plannedStart : after.plannedEnd)
    : draft.projectStart > today ? draft.projectStart : today
  const [f, setF] = useState<S.TaskInput>(() => editing
    ? {
        name: editing.name, isMilestone: editing.isMilestone, ownerId: editing.ownerId,
        plannedStart: editing.plannedStart, plannedEnd: editing.plannedEnd, estimatedEffort: editing.estimatedEffort,
        costBudget: editing.costBudget, notes: editing.notes, predecessors: editing.predecessors,
      }
    : {
        name: '', isMilestone: false, ownerId: draft.ownerId, plannedStart: defaultStart, plannedEnd: S.addDays(defaultStart, 14),
        estimatedEffort: 2, costBudget: null, notes: '', predecessors: [],
      })
  const set = (patch: Partial<S.TaskInput>) => setF((prev) => ({ ...prev, ...patch }))
  const duration = S.durationDays(f.plannedStart, f.plannedEnd)
  const latest = S.latestPredecessorEnd(draft, f.predecessors)
  const conflict = latest && latest > f.plannedStart ? latest : null
  const valid = f.name.trim().length > 0 && !!f.ownerId && /^\d{4}-\d{2}-\d{2}$/.test(f.plannedStart)
  const owners = ownerOptions(project, draft.project.ownerId, editing?.ownerId)
  const subName = new Map(draft.subs.flatMap((s) => s.tasks.map((t) => [t.key, s.name])))
  const candidates = S.allTasks(draft)
    .filter(({ task }) => task.key !== editing?.key)
    .map(({ task }) => ({
      id: task.key,
      code: task.code,
      name: task.name,
      subName: subName.get(task.key),
      disabledReason: editing && S.wouldCycle(draft, editing.key, task.key) ? '会形成循环依赖' : null,
    }))
  const toggle = (key: string) =>
    set({ predecessors: f.predecessors.includes(key) ? f.predecessors.filter((k) => k !== key) : [...f.predecessors, key] })

  return (
    <EditorDrawer
      title={editing ? '编辑任务' : '新建任务'}
      code={S.effectiveCode(draft, editing?.code ?? S.nextTaskCode(draft, state.subKey))}
      onClose={onClose}
      onSubmit={() => onSubmit({
        ...f,
        name: f.name.trim(),
        plannedEnd: f.isMilestone ? f.plannedStart : f.plannedEnd,
        estimatedEffort: f.isMilestone && !editing?.isMilestone ? 0 : f.estimatedEffort,
      })}
      submitLabel={editing ? '保存' : '添加任务'}
      submitDisabled={!valid}
    >
      {state.mode === 'create' && state.index !== undefined && (
        <InsertHint dated sub={draft.subs.find((x) => x.key === state.subKey)?.tasks ?? []} index={state.index} />
      )}
      {editing && editing.status !== '未开始' && (
        <p className="text-xs rounded-md bg-ink-100/70 text-ink-700 p-2.5 flex gap-1.5">
          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          该任务已开始（{editing.status} · {editing.progress}%），不能删除。状态、进度、实际日期请在任务详情或「表格录入」中修改。
        </p>
      )}
      <label className="block">
        <span className="text-[11px] text-ink-500">任务名称 <span className="text-red-500">*</span></span>
        <input autoFocus className={cn('input mt-1', !f.name.trim() && 'border-red-300')} value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="如：宿主细胞蛋白(HCP)方法开发" maxLength={200} />
      </label>

      <label className="flex items-center gap-2 text-sm text-ink-700">
        <input type="checkbox" checked={f.isMilestone} onChange={(e) => set({ isMilestone: e.target.checked })} className="accent-brand-600" />
        里程碑（时间点，无工期 / 工时）
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="text-[11px] text-ink-500">负责人 <span className="text-red-500">*</span></span>
          <select className="input mt-1" value={f.ownerId} onChange={(e) => set({ ownerId: e.target.value })}>
            {owners.map((u) => (
              <option key={u.id} value={u.id}>{u.displayName}{u.specialtyGroup ? ` · ${u.specialtyGroup}` : ''}{u.isActive ? '' : '（已停用）'}</option>
            ))}
          </select>
          <span className="block text-[10px] text-ink-400 mt-1">{ADD_TO_TEAM_HINT}</span>
        </label>
        <label className="block">
          <span className="text-[11px] text-ink-500">成本预算（万）</span>
          <input type="number" min={0} className="input mt-1" value={f.costBudget ?? ''} onChange={(e) => set({ costBudget: e.target.value === '' ? null : Number(e.target.value) })} placeholder="可选" />
        </label>
        <label className="block">
          <span className="text-[11px] text-ink-500">{f.isMilestone ? '日期' : '计划开始'}</span>
          <input type="date" className="input mt-1" value={f.plannedStart} onChange={(e) => e.target.value && set({ plannedStart: e.target.value, plannedEnd: S.addDays(e.target.value, duration) })} />
        </label>
        {!f.isMilestone && (
          <label className="block">
            <span className="text-[11px] text-ink-500">工期（天）</span>
            <input type="number" min={0} className="input mt-1" value={duration} onChange={(e) => set({ plannedEnd: S.addDays(f.plannedStart, Math.max(0, Number(e.target.value) || 0)) })} />
          </label>
        )}
        {!f.isMilestone && (
          <>
            <div className="block">
              <span className="text-[11px] text-ink-500">计划结束</span>
              <div className="mt-1 h-[34px] flex items-center text-sm text-ink-700 tabular-nums">{f.plannedEnd}</div>
            </div>
            <label className="block">
              <span className="text-[11px] text-ink-500">工时（人天）</span>
              <input type="number" min={0} step={0.5} className="input mt-1" value={f.estimatedEffort} onChange={(e) => set({ estimatedEffort: e.target.value === '' ? 0 : Number(e.target.value) })} />
            </label>
          </>
        )}
      </div>

      {conflict && (
        <p className="text-xs text-red-600 flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          开始日期早于前置任务的结束（{conflict}）。
          <button type="button" className="text-brand-700 underline" onClick={() => set({ plannedStart: conflict, plannedEnd: S.addDays(conflict, duration) })}>改为 {conflict} 开始</button>
        </p>
      )}

      <label className="block">
        <span className="text-[11px] text-ink-500">备注</span>
        <textarea className="input mt-1 min-h-[56px] resize-y" value={f.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="输出 / 方法 / 范围说明（可选）" maxLength={2000} />
      </label>

      <PredecessorPicker candidates={candidates} selected={f.predecessors} onToggle={toggle} />
    </EditorDrawer>
  )
}

// ============= 主数据登记信息（只读） =============

function MDMReadOnlyCard({ projectId, draft }: { projectId: string; draft: S.ProjectDraft }) {
  const mdm = draft.mdmInfo
  const desc = mdm?.description ?? draft.description
  return (
    <Card className="border-ink-200 bg-ink-50/50">
      <CardBody className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-ink-200/80 text-ink-800">主数据</span>
            <h3 className="text-sm font-semibold text-ink-900">主数据登记信息（只读）</h3>
            <span className="inline-flex items-center gap-1 text-[11px] text-ink-500">
              <Lock className="w-3 h-3" /> 仅可在主数据管理模块更改
            </span>
          </div>
          <ProjectMDMLink
            projectId={projectId}
            className="inline-flex items-center gap-1 text-xs text-brand-700 hover:text-brand-900"
            title="前往主数据管理查看并修改该项目登记信息"
          >
            前往主数据管理 <ExternalLink className="w-3 h-3" />
          </ProjectMDMLink>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div>
            <div className="text-ink-500 mb-0.5">项目编码</div>
            <div className="font-mono font-semibold text-ink-900 text-sm" data-testid="readonly-project-code">{draft.projectCode}</div>
          </div>
          <div className="md:col-span-2">
            <div className="text-ink-500 mb-0.5">项目名称</div>
            <div className="font-semibold text-ink-900 text-sm" data-testid="readonly-project-name">
              {draft.projectName}
              {mdm?.projectNameEn ? <span className="ml-2 font-normal text-ink-500">({mdm.projectNameEn})</span> : null}
            </div>
          </div>

          {mdm && (
            <>
              <div>
                <div className="text-ink-500 mb-0.5">主数据状态</div>
                <div className="text-ink-800">{labelOrRaw(MDM_STATUS_LABELS, mdm.status)}</div>
              </div>
              <div>
                <div className="text-ink-500 mb-0.5">项目类型 / 阶段</div>
                <div className="text-ink-800">{labelOrRaw(MDM_TYPE_LABELS, mdm.projectType)} · {labelOrRaw(MDM_PHASE_LABELS, mdm.projectPhase)}</div>
              </div>
              <div>
                <div className="text-ink-500 mb-0.5">资产分类 / 项目性质</div>
                <div className="text-ink-800">{labelOrRaw(MDM_CATEGORY_LABELS, mdm.projectCategory)} · {labelOrRaw(MDM_NATURE_LABELS, mdm.projectNature)}</div>
              </div>
              <div>
                <div className="text-ink-500 mb-0.5">主责部门</div>
                <div className="text-ink-800">{labelOrRaw(MDM_FUNCTION_LABELS, mdm.owningFunction)}{mdm.department ? `（${mdm.department}）` : ''}</div>
              </div>
              {mdm.programName && (
                <div>
                  <div className="text-ink-500 mb-0.5">所属项目群 (Program)</div>
                  <div className="text-ink-800">{mdm.programName}</div>
                </div>
              )}
              {(mdm.plannedStartDate || mdm.plannedEndDate) && (
                <div>
                  <div className="text-ink-500 mb-0.5">主数据登记周期</div>
                  <div className="text-ink-800 tabular-nums">{mdm.plannedStartDate ?? '—'} → {mdm.plannedEndDate ?? '—'}</div>
                </div>
              )}
            </>
          )}
        </div>

        {(desc || mdm?.objective || mdm?.notes) && (
          <div className="pt-2 border-t border-ink-200/70 space-y-1 text-xs text-ink-700">
            {mdm?.objective && <div><span className="text-ink-500">项目目标：</span>{mdm.objective}</div>}
            {desc && <div><span className="text-ink-500">项目描述：</span>{desc}</div>}
            {mdm?.notes && <div><span className="text-ink-500">主数据备注：</span>{mdm.notes}</div>}
          </div>
        )}
      </CardBody>
    </Card>
  )
}

// ============= 项目管理补充信息（可修改） =============

function PMSupplementCard({ draft, canEdit, disabled, onChange }: {
  draft: S.ProjectDraft
  canEdit: boolean
  disabled: boolean
  onChange: (patch: Partial<S.ProjectDraft['project']>) => void
}) {
  const activeUsers = useMemo(
    () => users.filter((u) => u.isActive || u.id === draft.project.ownerId),
    [draft.project.ownerId],
  )
  const hasTasks = draft.subs.some((s) => s.tasks.length > 0)

  return (
    <Card>
      <CardBody className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-brand-100 text-brand-800">PM 补充</span>
            <h3 className="text-sm font-semibold text-ink-900">项目管理补充信息</h3>
          </div>
          {!canEdit && <span className="text-[11px] text-ink-400">仅项目负责人或系统管理员可修改此区域</span>}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <label className="block">
            <span className="text-xs text-ink-600">PM 项目负责人 <span className="text-red-500">*</span></span>
            <select
              aria-label="PM 项目负责人"
              className="input mt-1"
              value={draft.project.ownerId}
              disabled={!canEdit || disabled}
              onChange={(e) => onChange({ ownerId: e.target.value })}
            >
              {activeUsers.map((u) => (
                <option key={u.id} value={u.id}>{u.displayName}{u.specialtyGroup ? ` · ${u.specialtyGroup}` : ''}</option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="text-xs text-ink-600">研发产品类型</span>
            <select
              aria-label="研发产品类型"
              className="input mt-1"
              value={draft.project.productType}
              disabled={!canEdit || disabled}
              onChange={(e) => onChange({ productType: e.target.value as ProductType })}
            >
              {productTypes.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>

          <label className="block">
            <span className="text-xs text-ink-600">当前执行阶段</span>
            <select
              aria-label="当前执行阶段"
              className="input mt-1"
              value={draft.project.currentStage}
              disabled={!canEdit || disabled}
              onChange={(e) => onChange({ currentStage: e.target.value as Stage })}
            >
              {stages.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>

          <label className="block">
            <span className="text-xs text-ink-600">目标阶段</span>
            <select
              aria-label="目标阶段"
              className="input mt-1"
              value={draft.project.targetStage}
              disabled={!canEdit || disabled}
              onChange={(e) => onChange({ targetStage: e.target.value as Stage })}
            >
              {stages.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-start">
          {!hasTasks ? (
            <>
              <label className="block">
                <span className="text-xs text-ink-600">初始计划开始日期</span>
                <input
                  type="date"
                  aria-label="初始计划开始日期"
                  className="input mt-1"
                  value={draft.project.plannedStart}
                  disabled={!canEdit || disabled}
                  onChange={(e) => e.target.value && onChange({ plannedStart: e.target.value })}
                />
              </label>
              <label className="block">
                <span className="text-xs text-ink-600">初始计划结束日期</span>
                <input
                  type="date"
                  aria-label="初始计划结束日期"
                  className="input mt-1"
                  value={draft.project.plannedEnd}
                  disabled={!canEdit || disabled}
                  onChange={(e) => e.target.value && onChange({ plannedEnd: e.target.value })}
                />
              </label>
            </>
          ) : (
            <div className="md:col-span-2 text-xs text-ink-500 pt-1">
              排期周期由下方 WBS 任务计划自动汇总，无需手工填写项目起止日期。
            </div>
          )}

          <label className={cn('block', hasTasks ? 'md:col-span-3' : 'md:col-span-1')}>
            <span className="text-xs text-ink-600">执行补充说明（可选）</span>
            <textarea
              aria-label="执行补充说明"
              className="input mt-1 min-h-[40px] resize-y"
              value={draft.project.pmNotes}
              disabled={!canEdit || disabled}
              maxLength={4000}
              placeholder="补充研发执行重点、里程碑策略或内部协作备注"
              onChange={(e) => onChange({ pmNotes: e.target.value })}
            />
          </label>
        </div>
      </CardBody>
    </Card>
  )
}

// ============= 空白项目快速初始化（套用模板 / 复制已有项目计划 / 手动建子项目） =============

function BlankPlanInitializer({ currentProjectId, draft, onApply, onAddManualSub }: {
  currentProjectId: string
  draft: S.ProjectDraft
  onApply: (payload: { nextDraft: S.ProjectDraft; suggestedBudget: number }) => void
  onAddManualSub: () => void
}) {
  const allTemplates = useTemplatesStore((s) => s.templates).filter((t) => t.isActive)
  const otherProjects = useMemo(() => projects.filter((p) => p.id !== currentProjectId), [currentProjectId])
  const [mode, setMode] = useState<'none' | 'template' | 'copy'>('none')
  const [templateId, setTemplateId] = useState(() => allTemplates.find((t) => t.productType === draft.project.productType)?.id ?? allTemplates[0]?.id ?? '')
  const [sourceProjectId, setSourceProjectId] = useState(() => otherProjects[0]?.id ?? '')
  const [startDate, setStartDate] = useState(() => draft.project.plannedStart || TODAY.toISOString().slice(0, 10))
  const [loadingCopy, setLoadingCopy] = useState(false)
  const [err, setErr] = useState('')

  const handleApplyTemplate = () => {
    const tmpl = allTemplates.find((t) => t.id === templateId)
    const ver = tmpl?.versions.find((v) => v.isCurrent) ?? tmpl?.versions[0]
    if (!tmpl || !ver) {
      setErr('请选择有效的启用模板')
      return
    }
    const res = S.applyTemplateToDraft(draft, ver.structureJson, startDate, draft.project.ownerId, {
      id: tmpl.id,
      version: ver.versionNumber,
    })
    onApply({ nextDraft: res.draft, suggestedBudget: res.suggestedBudget })
  }

  const handleCopyStructure = async () => {
    if (!sourceProjectId) return
    setLoadingCopy(true)
    setErr('')
    try {
      const snap = await getStructure(sourceProjectId)
      const res = S.applyCopiedSnapshotToDraft(draft, snap, startDate, draft.project.ownerId)
      onApply({ nextDraft: res.draft, suggestedBudget: res.suggestedBudget })
    } catch (e) {
      setErr(errorText(e).text)
    } finally {
      setLoadingCopy(false)
    }
  }

  return (
    <Card>
      <CardBody className="p-6 space-y-4">
        <EmptyState
          title="尚未配置项目任务计划（WBS）"
          description="该项目已从主数据管理同步创建。你可以一键套用标准研发模板、复制已有项目的计划结构，或手动逐级添加子项目与任务。"
          action={
            <div className="flex items-center justify-center gap-2 flex-wrap">
              {allTemplates.length > 0 && (
                <Button variant="primary" icon={<Sparkles className="w-4 h-4" />} onClick={() => { setMode('template'); setErr('') }}>
                  套用模板生成任务树
                </Button>
              )}
              {otherProjects.length > 0 && (
                <Button variant="secondary" icon={<Copy className="w-4 h-4" />} onClick={() => { setMode('copy'); setErr('') }}>
                  复制已有项目结构
                </Button>
              )}
              <Button variant={allTemplates.length === 0 ? 'primary' : 'ghost'} icon={<Plus className="w-4 h-4" />} onClick={onAddManualSub}>
                手动添加子项目
              </Button>
            </div>
          }
        />

        {mode === 'template' && (
          <div className="border-t border-ink-200 pt-4 max-w-2xl mx-auto space-y-3">
            <div className="text-sm font-medium text-ink-900">选择研发模板一键生成三级任务树</div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="block md:col-span-2">
                <span className="text-xs text-ink-600">流程模板</span>
                <select className="input mt-1" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                  {allTemplates.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}（{t.productType} · {t.currentVersion}）</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-ink-600">计划启动基准日</span>
                <input type="date" className="input mt-1" value={startDate} onChange={(e) => e.target.value && setStartDate(e.target.value)} />
              </label>
            </div>
            {err && <p className="text-xs text-red-600">{err}</p>}
            <div className="flex items-center gap-2">
              <Button size="sm" variant="primary" onClick={handleApplyTemplate}>生成任务草稿</Button>
              <Button size="sm" variant="ghost" onClick={() => setMode('none')}>取消</Button>
            </div>
          </div>
        )}

        {mode === 'copy' && (
          <div className="border-t border-ink-200 pt-4 max-w-2xl mx-auto space-y-3">
            <div className="text-sm font-medium text-ink-900">从已有项目复制子项目、任务与依赖关系</div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="block md:col-span-2">
                <span className="text-xs text-ink-600">源项目</span>
                <select className="input mt-1" value={sourceProjectId} onChange={(e) => setSourceProjectId(e.target.value)}>
                  {otherProjects.map((p) => (
                    <option key={p.id} value={p.id}>{p.code} · {p.name}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-ink-600">新计划开始日</span>
                <input type="date" className="input mt-1" value={startDate} onChange={(e) => e.target.value && setStartDate(e.target.value)} />
              </label>
            </div>
            {err && <p className="text-xs text-red-600">{err}</p>}
            <div className="flex items-center gap-2">
              <Button size="sm" variant="primary" disabled={loadingCopy} onClick={handleCopyStructure}>
                {loadingCopy ? '读取中…' : '载入结构草稿'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setMode('none')}>取消</Button>
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  )
}
