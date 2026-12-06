// 项目结构编辑草稿（编辑模式）—— 纯函数、不可变更新；保存时整体提交（后端一个事务）。
//
// 已有对象的 key 就是其 id，新建对象用 new-* 临时 key；前置依赖一律用 key 引用。
// 规则与后端 services/structure.py 一致：已开始或已录实际花费的任务不能删；不自动顺延日期，只提示冲突。

import type { MDMProjectInfo, Module, ProductType, Stage, TaskStatus, TemplateNode } from '../types'
import type { StructureSaveRequest, StructureSnapshot } from '../api/structure'
import { detectCycle } from './dependency-utils'
import { instantiateTemplate } from './instantiate'
import { byWbsOrder } from './taskOrder'

export interface DraftTask {
  key: string
  id: string | null
  code: string
  name: string
  isMilestone: boolean
  ownerId: string
  plannedStart: string
  plannedEnd: string
  estimatedEffort: number
  costBudget: number | null
  notes: string
  predecessors: string[]
  status: TaskStatus
  progress: number
  lockedReason: string | null
}

export interface DraftSub {
  key: string
  id: string | null
  name: string
  module?: Module
  stage?: Stage
  tasks: DraftTask[]
}

export interface ProjectDraft {
  version: string
  /** 主数据只读字段：项目编号、名称、描述与主数据登记快照 */
  projectCode: string
  projectName: string
  description: string | null
  mdmInfo: MDMProjectInfo | null
  /** 项目管理可补充字段（Lv1） */
  project: {
    code: string
    name: string
    ownerId: string
    productType: ProductType
    currentStage: Stage
    targetStage: Stage
    plannedStart: string
    plannedEnd: string
    pmNotes: string
    templateId: string | null
    templateVersion: string | null
  }
  recodeTasks: boolean
  projectStart: string
  ownerId: string
  subs: DraftSub[]
}

export interface TaskInput {
  name: string
  isMilestone: boolean
  ownerId: string
  plannedStart: string
  plannedEnd: string
  estimatedEffort: number
  costBudget: number | null
  notes: string
  predecessors: string[]
}

const DAY = 86400000
const toUTC = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))

/** 计划工期（天）= 计划结束 − 计划开始，与模板实例化的口径一致。 */
export const durationDays = (start: string, end: string) => Math.max(0, Math.round((toUTC(end) - toUTC(start)) / DAY))
export const addDays = (d: string, days: number) => new Date(toUTC(d) + days * DAY).toISOString().slice(0, 10)

export function fromSnapshot(snap: StructureSnapshot): ProjectDraft {
  const preds = new Map<string, string[]>()
  for (const d of snap.dependencies) {
    preds.set(d.successorId, [...(preds.get(d.successorId) ?? []), d.predecessorId])
  }
  const taskIds = new Set(snap.tasks.map((t) => t.id))
  return {
    version: snap.version,
    projectCode: snap.project.code,
    projectName: snap.project.name,
    description: snap.project.description ?? null,
    mdmInfo: snap.project.mdmInfo ?? null,
    project: {
      code: snap.project.code,
      name: snap.project.name,
      ownerId: snap.project.ownerId,
      productType: snap.project.productType ?? '单抗',
      currentStage: snap.project.currentStage ?? 'IND',
      targetStage: snap.project.targetStage ?? 'BLA',
      plannedStart: snap.project.storedPlannedStart ?? snap.project.plannedStart,
      plannedEnd: snap.project.storedPlannedEnd ?? snap.project.plannedEnd,
      pmNotes: snap.project.pmNotes ?? '',
      templateId: snap.project.templateId ?? null,
      templateVersion: snap.project.templateVersion ?? null,
    },
    recodeTasks: false,
    projectStart: snap.project.plannedStart,
    ownerId: snap.project.ownerId,
    subs: [...snap.subProjects]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((s) => ({
        key: s.id,
        id: s.id,
        name: s.name,
        module: s.module as Module,
        stage: s.stage as Stage,
        tasks: snap.tasks
          .filter((t) => t.subProjectId === s.id)
          .sort(byWbsOrder)
          .map((t) => ({
            key: t.id,
            id: t.id,
            code: t.code,
            name: t.name,
            isMilestone: t.isMilestone,
            ownerId: t.ownerId,
            plannedStart: t.plannedStart,
            plannedEnd: t.plannedEnd,
            estimatedEffort: t.estimatedEffort,
            costBudget: t.costBudget,
            notes: t.notes ?? '',
            // 跨项目的依赖不在编辑模式里管理
            predecessors: (preds.get(t.id) ?? []).filter((p) => taskIds.has(p)),
            status: t.status,
            progress: t.progress,
            lockedReason: t.lockedReason,
          })),
      })),
  }
}

const TASK_CODE_MAX = 50

/** 任务编号的实际取值：改了项目编号且勾选随之更新时，把原编号前缀换成新编号（换后超长则保留原编号）。 */
export function effectiveCode(draft: ProjectDraft, code: string): string {
  const next = draft.project.code.trim()
  if (!draft.recodeTasks || !next || next === draft.projectCode || !code.startsWith(`${draft.projectCode}-`)) return code
  const recoded = next + code.slice(draft.projectCode.length)
  return recoded.length <= TASK_CODE_MAX ? recoded : code
}

export const projectCodeChanged = (draft: ProjectDraft) => draft.project.code.trim() !== draft.projectCode

export function updateProjectInfo(draft: ProjectDraft, patch: Partial<ProjectDraft['project']>): ProjectDraft {
  const nextProject = { ...draft.project, ...patch }
  return {
    ...draft,
    project: nextProject,
    ownerId: nextProject.ownerId,
    projectStart: nextProject.plannedStart || draft.projectStart,
  }
}

export const setRecodeTasks = (draft: ProjectDraft, recodeTasks: boolean): ProjectDraft => ({ ...draft, recodeTasks })

export function toSaveRequest(draft: ProjectDraft, summary: string): StructureSaveRequest {
  return {
    version: draft.version,
    summary: summary.trim() || undefined,
    project: {
      ownerId: draft.project.ownerId,
      productType: draft.project.productType,
      currentStage: draft.project.currentStage,
      targetStage: draft.project.targetStage,
      plannedStart: draft.project.plannedStart,
      plannedEnd: draft.project.plannedEnd,
      pmNotes: draft.project.pmNotes.trim() || null,
      templateId: draft.project.templateId,
      templateVersion: draft.project.templateVersion,
    },
    subProjects: draft.subs.map((s) => ({
      id: s.id,
      key: s.key,
      name: s.name.trim(),
      module: s.module ?? '',
      stage: s.stage ?? '',
      tasks: s.tasks.map((t) => ({
        id: t.id,
        key: t.key,
        code: effectiveCode(draft, t.code),
        name: t.name.trim(),
        isMilestone: t.isMilestone,
        ownerId: t.ownerId,
        plannedStart: t.plannedStart,
        // 里程碑是时间点（结束 = 开始）；工时原样提交 —— 模板生成的里程碑可能带工时，不能因保存其他修改被清零
        plannedEnd: t.isMilestone ? t.plannedStart : t.plannedEnd,
        estimatedEffort: t.estimatedEffort,
        costBudget: t.costBudget,
        notes: t.notes.trim() || null,
        predecessors: t.predecessors,
      })),
    })),
  }
}

/** 草稿是否有改动（与进入编辑模式时的结构比较）。 */
export const sameStructure = (a: ProjectDraft, b: ProjectDraft) =>
  JSON.stringify(toSaveRequest(a, '')) === JSON.stringify(toSaveRequest(b, ''))

export const allTasks = (draft: ProjectDraft) => draft.subs.flatMap((s) => s.tasks.map((t) => ({ task: t, sub: s })))

export function counts(draft: ProjectDraft) {
  const tasks = draft.subs.flatMap((s) => s.tasks)
  return { subProjects: draft.subs.length, tasks: tasks.filter((t) => !t.isMilestone).length, milestones: tasks.filter((t) => t.isMilestone).length }
}

/** 保存前的必填检查；返回第一条问题，没有则为 null。 */
export function draftProblem(draft: ProjectDraft): string | null {
  if (!draft.project.ownerId) return '请选择项目负责人'
  if (draft.project.plannedStart && draft.project.plannedEnd && draft.project.plannedEnd < draft.project.plannedStart) {
    return '初始计划结束日期不能早于计划开始日期'
  }
  for (const s of draft.subs) {
    if (!s.name.trim()) return '有子项目没有填写名称'
    if (!s.module || !s.stage) return `子项目「${s.name}」需要选择模块和阶段`
  }
  return null
}

// ============= 子项目 =============

const insertAt = <T,>(list: T[], item: T, index = list.length) => [...list.slice(0, index), item, ...list.slice(index)]

let seq = 0
const newKey = (prefix: string) => `new-${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`

/** 新增子项目；index 为插入位置（缺省接在末尾）。保存时按列表位置写入顺序。 */
export function addSub(draft: ProjectDraft, f: { name: string; module?: Module; stage?: Stage }, index?: number): ProjectDraft {
  const sub: DraftSub = { key: newKey('sp'), id: null, name: f.name, module: f.module, stage: f.stage, tasks: [] }
  return { ...draft, subs: insertAt(draft.subs, sub, index) }
}

/** 移动子项目到 toIndex（按移动前的位置计），其下任务一起移动。 */
export function moveSub(draft: ProjectDraft, key: string, toIndex: number): ProjectDraft {
  const fromIndex = draft.subs.findIndex((s) => s.key === key)
  if (fromIndex < 0) return draft
  const index = fromIndex < toIndex ? toIndex - 1 : toIndex
  if (index === fromIndex) return draft
  const moving = draft.subs[fromIndex]
  return { ...draft, subs: insertAt(draft.subs.filter((s) => s.key !== key), moving, index) }
}

export function updateSub(draft: ProjectDraft, key: string, f: { name: string; module?: Module; stage?: Stage }): ProjectDraft {
  return { ...draft, subs: draft.subs.map((s) => (s.key === key ? { ...s, name: f.name, module: f.module, stage: f.stage } : s)) }
}

export const subDeleteBlocked = (sub: DraftSub) =>
  sub.tasks.some((t) => t.lockedReason) ? '含已开始或已录实际花费的任务，不能删除' : null

export function deleteSub(draft: ProjectDraft, key: string): ProjectDraft {
  const sub = draft.subs.find((s) => s.key === key)
  if (!sub || subDeleteBlocked(sub)) return draft
  const removed = new Set(sub.tasks.map((t) => t.key))
  return {
    ...draft,
    subs: draft.subs
      .filter((s) => s.key !== key)
      .map((s) => ({ ...s, tasks: s.tasks.map((t) => ({ ...t, predecessors: t.predecessors.filter((p) => !removed.has(p)) })) })),
  }
}

// ============= 任务 =============

const MODULE_CODES: Record<string, string> = {
  细胞株: 'CLD', USP: 'USP', DSP: 'DSP', DP: 'DP', 分析方法: 'AM', 稳定性: 'STB', 工艺验证: 'PV', CTD: 'CTD', 其他: 'OTH',
}

/** 新任务编号：沿用该子项目已有编号的前缀并顺延（如 CMB820-USP-016）；空子项目按「项目编号-模块-001」。 */
export function nextTaskCode(draft: ProjectDraft, subKey: string): string {
  const sub = draft.subs.find((s) => s.key === subKey)
  const used = new Set(allTasks(draft).map(({ task }) => task.code))
  const pattern = /^(.*?)(\d+)$/
  const counts = new Map<string, number>()
  for (const t of sub?.tasks ?? []) {
    const m = pattern.exec(t.code)
    if (m) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1)
  }
  const prefix = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    ?? `${draft.projectCode}-${MODULE_CODES[sub?.module ?? ''] ?? 'T'}-`
  let max = 0
  let width = 3
  for (const code of used) {
    const m = pattern.exec(code)
    if (m && m[1] === prefix) {
      max = Math.max(max, Number(m[2]))
      width = Math.max(width, m[2].length)
    }
  }
  let n = max + 1
  while (used.has(`${prefix}${String(n).padStart(width, '0')}`)) n++
  return `${prefix}${String(n).padStart(width, '0')}`
}

/** 新增任务；index 为插入位置（缺省接在末尾）。保存时按列表位置写入手动顺序。 */
export function addTask(draft: ProjectDraft, subKey: string, input: TaskInput, index?: number): ProjectDraft {
  const task: DraftTask = {
    key: newKey('t'),
    id: null,
    code: nextTaskCode(draft, subKey),
    ...input,
    status: '未开始',
    progress: 0,
    lockedReason: null,
  }
  return { ...draft, subs: draft.subs.map((s) => (s.key === subKey ? { ...s, tasks: insertAt(s.tasks, task, index) } : s)) }
}


/** 移动任务到某子项目的 toIndex（按移动前的位置计）；可跨子项目。 */
export function moveTask(draft: ProjectDraft, key: string, toSubKey: string, toIndex: number): ProjectDraft {
  const from = draft.subs.find((s) => s.tasks.some((t) => t.key === key))
  const moving = from?.tasks.find((t) => t.key === key)
  if (!from || !moving || !draft.subs.some((s) => s.key === toSubKey)) return draft
  const fromIndex = from.tasks.indexOf(moving)
  const index = from.key === toSubKey && fromIndex < toIndex ? toIndex - 1 : toIndex
  if (from.key === toSubKey && index === fromIndex) return draft
  const subs = draft.subs.map((s) => (s.key === from.key ? { ...s, tasks: s.tasks.filter((t) => t.key !== key) } : s))
  return { ...draft, subs: subs.map((s) => (s.key === toSubKey ? { ...s, tasks: insertAt(s.tasks, moving, index) } : s)) }
}

export function updateTask(draft: ProjectDraft, key: string, input: TaskInput): ProjectDraft {
  return { ...draft, subs: draft.subs.map((s) => ({ ...s, tasks: s.tasks.map((t) => (t.key === key ? { ...t, ...input } : t)) })) }
}

export function deleteTask(draft: ProjectDraft, key: string): ProjectDraft {
  const target = allTasks(draft).find(({ task }) => task.key === key)?.task
  if (!target || target.lockedReason) return draft
  return {
    ...draft,
    subs: draft.subs.map((s) => ({
      ...s,
      tasks: s.tasks.filter((t) => t.key !== key).map((t) => ({ ...t, predecessors: t.predecessors.filter((p) => p !== key) })),
    })),
  }
}

/** 把「pred 作为 task 的前置」加进去是否会成环。 */
export function wouldCycle(draft: ProjectDraft, taskKey: string, predKey: string): boolean {
  if (taskKey === predKey) return true
  const edges = allTasks(draft).flatMap(({ task }) =>
    task.predecessors.map((p) => ({ id: '', predecessorId: p, successorId: task.key, type: 'FS' as const, lagDays: 0 })),
  )
  return detectCycle(edges, [{ predecessorId: predKey, successorId: taskKey }])
}

/** 日期冲突：开始早于某个前置任务的结束（不自动顺延，只提示）。 */
export function dateConflicts(draft: ProjectDraft): Map<string, string> {
  const byKey = new Map(allTasks(draft).map(({ task }) => [task.key, task]))
  const result = new Map<string, string>()
  for (const { task } of allTasks(draft)) {
    const late = task.predecessors
      .map((p) => byKey.get(p))
      .filter((p): p is DraftTask => !!p && (p.isMilestone ? p.plannedStart : p.plannedEnd) > task.plannedStart)
    if (late.length) {
      const latest = late.reduce((a, b) => ((a.isMilestone ? a.plannedStart : a.plannedEnd) > (b.isMilestone ? b.plannedStart : b.plannedEnd) ? a : b))
      result.set(task.key, `开始早于前置 ${latest.code} 的结束（${latest.isMilestone ? latest.plannedStart : latest.plannedEnd}）`)
    }
  }
  return result
}

/** 前置任务中最晚的结束日期（新建任务的默认开始 / 一键修正冲突用）。 */
export function latestPredecessorEnd(draft: ProjectDraft, predecessors: string[]): string | null {
  const byKey = new Map(allTasks(draft).map(({ task }) => [task.key, task]))
  const ends = predecessors.map((p) => byKey.get(p)).filter((p): p is DraftTask => !!p).map((p) => (p.isMilestone ? p.plannedStart : p.plannedEnd))
  return ends.length ? ends.sort().at(-1)! : null
}

/** 在「修改项目」草稿中套用研发模板生成三级任务树（仅当尚无已锁定任务时调用）。 */
export function applyTemplateToDraft(
  draft: ProjectDraft,
  structure: TemplateNode,
  startDate: string,
  ownerId: string,
  templateMeta: { id: string; version: string },
): { draft: ProjectDraft; suggestedBudget: number } {
  const inst = instantiateTemplate(structure, {
    projectId: 'draft',
    projectCode: draft.projectCode,
    projectStartDate: startDate,
    ownerByRole: { '上游': ownerId, '下游': ownerId, '制剂': ownerId, '分析': ownerId, '稳定性': ownerId, '工艺验证': ownerId, 'CMC综合': ownerId },
    fallbackOwnerId: ownerId,
  })
  const taskIdToKey = new Map<string, string>()
  for (const t of inst.tasks) taskIdToKey.set(t.id, newKey('t'))
  const predsByOldId = new Map<string, string[]>()
  for (const d of inst.dependencies) {
    const pk = taskIdToKey.get(d.predecessorId)
    if (pk) predsByOldId.set(d.successorId, [...(predsByOldId.get(d.successorId) ?? []), pk])
  }
  const subs: DraftSub[] = inst.subProjects.map((s) => ({
    key: newKey('sp'),
    id: null,
    name: s.name,
    module: s.module,
    stage: s.stage,
    tasks: inst.tasks
      .filter((t) => t.subProjectId === s.id)
      .map((t) => ({
        key: taskIdToKey.get(t.id)!,
        id: null,
        code: t.code.slice(0, TASK_CODE_MAX),
        name: t.name,
        isMilestone: t.isMilestone,
        ownerId: t.ownerId,
        plannedStart: t.plannedStart,
        plannedEnd: t.isMilestone ? t.plannedStart : t.plannedEnd,
        estimatedEffort: t.estimatedEffort,
        costBudget: t.costBudget ?? null,
        notes: t.notes ?? '',
        predecessors: predsByOldId.get(t.id) ?? [],
        status: '未开始',
        progress: 0,
        lockedReason: null,
      })),
  }))
  const suggestedBudget = Math.round(inst.tasks.reduce((sum, t) => sum + (t.costBudget ?? 0), 0) * 100) / 100
  const plannedEnd = inst.tasks.reduce((mx, t) => (t.plannedEnd > mx ? t.plannedEnd : mx), startDate)
  return {
    suggestedBudget,
    draft: {
      ...draft,
      projectStart: startDate,
      project: {
        ...draft.project,
        plannedStart: startDate,
        plannedEnd,
        templateId: templateMeta.id,
        templateVersion: templateMeta.version,
      },
      subs,
    },
  }
}

/** 在「修改项目」草稿中复制另一已有项目的子项目 / 任务 / 前置依赖（自动平移日期并替换项目编号前缀）。 */
export function applyCopiedSnapshotToDraft(
  draft: ProjectDraft,
  source: StructureSnapshot,
  startDate: string,
  ownerId: string,
): { draft: ProjectDraft; suggestedBudget: number } {
  const shiftDays = Math.round((toUTC(startDate) - toUTC(source.project.plannedStart)) / DAY)
  const taskIdToKey = new Map<string, string>()
  for (const t of source.tasks) taskIdToKey.set(t.id, newKey('t'))
  const predsByOldId = new Map<string, string[]>()
  for (const d of source.dependencies) {
    const pk = taskIdToKey.get(d.predecessorId)
    if (pk) predsByOldId.set(d.successorId, [...(predsByOldId.get(d.successorId) ?? []), pk])
  }
  const srcPrefix = `${source.project.code}-`
  const recode = (code: string, index: number) => {
    if (code.startsWith(srcPrefix)) {
      const next = `${draft.projectCode}-${code.slice(srcPrefix.length)}`
      if (next.length <= TASK_CODE_MAX) return next
    }
    const fallback = `${draft.projectCode}-T-${String(index + 1).padStart(3, '0')}`
    return fallback.slice(0, TASK_CODE_MAX)
  }
  let idx = 0
  const subs: DraftSub[] = [...source.subProjects]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((s) => ({
      key: newKey('sp'),
      id: null,
      name: s.name,
      module: s.module as Module,
      stage: s.stage as Stage,
      tasks: source.tasks
        .filter((t) => t.subProjectId === s.id)
        .sort(byWbsOrder)
        .map((t) => {
          const ps = addDays(t.plannedStart, shiftDays)
          const pe = t.isMilestone ? ps : addDays(t.plannedEnd, shiftDays)
          return {
            key: taskIdToKey.get(t.id)!,
            id: null,
            code: recode(t.code, idx++),
            name: t.name,
            isMilestone: t.isMilestone,
            ownerId,
            plannedStart: ps,
            plannedEnd: pe,
            estimatedEffort: t.estimatedEffort,
            costBudget: t.costBudget,
            notes: t.notes ?? '',
            predecessors: predsByOldId.get(t.id) ?? [],
            status: '未开始',
            progress: 0,
            lockedReason: null,
          }
        }),
    }))
  const suggestedBudget = Math.round(source.tasks.reduce((sum, t) => sum + (t.costBudget ?? 0), 0) * 100) / 100
  const allDates = subs.flatMap((s) => s.tasks.map((t) => t.plannedEnd))
  const plannedEnd = allDates.reduce((mx, d) => (d > mx ? d : mx), startDate)
  return {
    suggestedBudget,
    draft: {
      ...draft,
      projectStart: startDate,
      project: { ...draft.project, plannedStart: startDate, plannedEnd },
      subs,
    },
  }
}
