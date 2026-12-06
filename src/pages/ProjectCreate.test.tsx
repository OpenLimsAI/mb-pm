import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import ProjectCreate from './ProjectCreate'
import * as S from '../lib/projectStructure'
import type { StructureSnapshot } from '../api/structure'
import type { TemplateNode } from '../types'

const templateTree: TemplateNode = {
  id: 'root',
  name: '工艺开发',
  children: [
    {
      id: 'sub',
      name: '上游开发',
      module: 'USP',
      stage: '临床前',
      children: [
        {
          id: 'task',
          taskCode: 'USP-001',
          name: '工艺研究',
          defaultDuration: 14,
          costBudget: 25,
        },
      ],
    },
  ],
}

const blankSnap: StructureSnapshot = {
  version: 'v'.repeat(64),
  finance: null,
  project: {
    id: 'p-mdm-1',
    code: 'CMAB-PRJ-2026-0009',
    name: '主数据同步项目',
    ownerId: 'u2',
    productType: '单抗',
    currentStage: '临床前',
    targetStage: 'IND',
    plannedStart: '2026-12-01',
    plannedEnd: '2027-12-01',
    mdmInfo: { projectCode: 'CMAB-PRJ-2026-0009', projectName: '主数据同步项目', status: 'proposed' },
  },
  subProjects: [],
  tasks: [],
  dependencies: [],
}

test('访问 /projects/new 提示项目仅能在主数据管理中创建并提供跳转入口', () => {
  render(
    <MemoryRouter initialEntries={['/projects/new']}>
      <Routes>
        <Route path="/projects/new" element={<ProjectCreate />} />
        <Route path="/launch/mdm" element={<div>主数据跳转页</div>} />
        <Route path="/projects" element={<div>项目列表页</div>} />
      </Routes>
    </MemoryRouter>,
  )
  expect(screen.getByRole('heading', { name: /所有项目只能在「主数据管理」模块中创建/ })).toBeInTheDocument()
  expect(screen.getByText(/主数据唯一建项治理/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /前往主数据管理创建项目/ }))
  expect(screen.getByText('主数据跳转页')).toBeInTheDocument()
})

test('修改项目草稿可一键套用研发模板生成任务树并保留主数据只读编码前缀', () => {
  const draft = S.fromSnapshot(blankSnap)
  const { draft: applied, suggestedBudget } = S.applyTemplateToDraft(
    draft,
    templateTree,
    '2026-12-10',
    'u2',
    { id: 'tmpl-1', version: 'V1.0' },
  )
  expect(suggestedBudget).toBe(25)
  expect(applied.subs).toHaveLength(1)
  expect(applied.subs[0].tasks).toHaveLength(1)
  expect(applied.subs[0].tasks[0].code).toBe('CMAB-PRJ-2026-0009-USP-001')
  expect(applied.project.templateId).toBe('tmpl-1')
  expect(applied.projectCode).toBe('CMAB-PRJ-2026-0009')
})

test('修改项目草稿可从已有项目复制结构并自动平移日期与编码前缀', () => {
  const draft = S.fromSnapshot(blankSnap)
  const source: StructureSnapshot = {
    version: 's'.repeat(64),
    finance: null,
    project: {
      id: 'p-src',
      code: 'CMAB-PRJ-2026-0001',
      name: '源项目',
      ownerId: 'u1',
      plannedStart: '2026-10-01',
      plannedEnd: '2026-10-15',
    },
    subProjects: [{ id: 'sp-1', name: '分析开发', module: '分析方法', stage: 'IND', sortOrder: 1, status: '进行中', progress: 50 }],
    tasks: [{
      id: 'tk-1', subProjectId: 'sp-1', code: 'CMAB-PRJ-2026-0001-AM-001', name: '方法验证',
      isMilestone: false, ownerId: 'u1', plannedStart: '2026-10-01', plannedEnd: '2026-10-11',
      estimatedEffort: 5, costBudget: 18, notes: '备注', status: '已完成', progress: 100,
      actualCost: 10, lockedReason: '已开始', sortOrder: 1,
    }],
    dependencies: [],
  }
  const { draft: copied, suggestedBudget } = S.applyCopiedSnapshotToDraft(draft, source, '2026-11-01', 'u2')
  expect(suggestedBudget).toBe(18)
  expect(copied.subs).toHaveLength(1)
  expect(copied.subs[0].tasks[0]).toMatchObject({
    code: 'CMAB-PRJ-2026-0009-AM-001',
    status: '未开始',
    progress: 0,
    plannedStart: '2026-11-01',
    plannedEnd: '2026-11-11',
    ownerId: 'u2',
  })
})
