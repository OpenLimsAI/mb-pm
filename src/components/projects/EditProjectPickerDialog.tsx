// 修改项目快速选择器（项目列表右上角「修改项目」）：选择已从主数据同步的项目，直接进入「修改项目」补充信息与计划。
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Lock, PencilLine, Search, X } from 'lucide-react'
import type { Project } from '../../types'
import { Button, HealthTag, Tag } from '../ui'
import { findUser, subProjects, tasks } from '../../mock'

export function EditProjectPickerDialog({ projects, onClose }: { projects: Project[]; onClose: () => void }) {
  const navigate = useNavigate()
  const [keyword, setKeyword] = useState('')
  const q = keyword.trim().toLowerCase()

  const filtered = useMemo(
    () =>
      projects.filter((p) => {
        if (!q) return true
        const owner = findUser(p.ownerId)?.displayName ?? ''
        return `${p.code} ${p.name} ${owner}`.toLowerCase().includes(q)
      }),
    [projects, q],
  )

  const taskCounts = useMemo(() => {
    const subToProj = new Map(subProjects.map((s) => [s.id, s.projectId]))
    const counts = new Map<string, number>()
    for (const t of tasks) {
      const pid = subToProj.get(t.subProjectId)
      if (pid) counts.set(pid, (counts.get(pid) ?? 0) + 1)
    }
    return counts
  }, [])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40"
      role="dialog"
      aria-modal="true"
      aria-label="选择要修改的项目"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="bg-white rounded-xl border border-ink-200 shadow-xl w-full max-w-2xl max-h-[82vh] flex flex-col">
        <div className="px-5 py-4 border-b border-ink-200 flex items-center gap-2.5">
          <PencilLine className="w-5 h-5 text-brand-600 shrink-0" />
          <div className="flex-1 min-w-0">
            <h2 className="text-base font-semibold text-ink-900">选择要修改的项目</h2>
            <p className="text-xs text-ink-500 mt-0.5 flex items-center gap-1">
              <Lock className="w-3 h-3 shrink-0" /> 项目由主数据管理统一创建且基础字段只读；点击项目可补充负责人、产品类型、阶段、预算与 WBS 计划。
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭" className="p-1 rounded hover:bg-ink-100 text-ink-500">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-ink-100">
          <div className="relative">
            <Search className="w-4 h-4 text-ink-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              autoFocus
              aria-label="搜索要修改的项目"
              className="input pl-9 w-full"
              placeholder="按项目编码、项目名称或负责人筛选…"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-ink-100 px-2 py-1">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-sm text-ink-400">没有匹配的项目</div>
          ) : (
            filtered.map((p) => {
              const owner = findUser(p.ownerId)
              const tCount = taskCounts.get(p.id) ?? 0
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onClose()
                    navigate(`/projects/${p.id}?edit=1`)
                  }}
                  className="w-full text-left px-3 py-3 rounded-lg hover:bg-brand-50/60 transition flex items-center justify-between gap-3 group"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                      <span className="text-xs font-mono text-ink-600">{p.code}</span>
                      <HealthTag health={p.health} />
                      <Tag tone="gray">{p.productType} · {p.currentStage}</Tag>
                      {tCount === 0 && <Tag tone="blue">待补充计划</Tag>}
                    </div>
                    <div className="text-sm font-semibold text-ink-900 truncate">{p.name}</div>
                    <div className="text-xs text-ink-500 mt-0.5">
                      负责人：{owner?.displayName ?? '未指定'} · 共 {tCount} 项任务
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 shrink-0 group-hover:translate-x-0.5 transition-transform">
                    修改项目 <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </button>
              )
            })
          )}
        </div>

        <div className="px-5 py-3 border-t border-ink-200 flex items-center justify-between gap-3 bg-ink-50/50 rounded-b-xl">
          <span className="text-xs text-ink-500">如需新建项目，请前往「主数据管理」模块创建</span>
          <Button variant="ghost" size="sm" onClick={onClose}>关闭</Button>
        </div>
      </div>
    </div>
  )
}
