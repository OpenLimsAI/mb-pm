import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Workspace from './Workspace'

afterEach(() => {
  try {
    window.localStorage?.clear()
  } catch {
    // Ignore storage cleanup errors when tests stub restricted storage.
  }
  vi.restoreAllMocks()
})

describe('workspace application entries', () => {
  it('opens local application previews without a production login jump', () => {
    render(<MemoryRouter><Workspace user={null} applications={[]} preview onRefresh={vi.fn()} onLogout={vi.fn()} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: '进入硬件资源分配' })).toHaveAttribute('href', '/hardware-allocation/index.html')
    expect(screen.queryByRole('link', { name: '进入行业信息' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '进入AI 助手' })).toHaveAttribute('href', '/assistant?preview=1')
    expect(screen.getByRole('link', { name: '进入研究报告' })).toHaveAttribute('href', '/solutions?preview=1')
    expect(screen.getByRole('link', { name: '进入项目管理' })).toHaveAttribute('href', '/dashboard')
    expect(screen.getByRole('link', { name: '进入我的笔记' })).toHaveAttribute('href', '/notes?preview=1')
    expect(screen.getByRole('link', { name: '进入AI 设置' })).toHaveAttribute('href', '/model-settings?preview=1')
    expect(screen.getByRole('link', { name: '进入回音壁' })).toHaveAttribute('href', '/feedback?preview=1')
    expect(screen.getByRole('link', { name: '进入知识库' })).toHaveAttribute('href', expect.stringContaining(':4322/?preview=1'))
    expect(screen.getByRole('link', { name: '进入知识库' })).not.toHaveAttribute('target')
  })
  it('opens the assistant independently of KB and PM grants', () => {
    render(<MemoryRouter><Workspace user={{ id: 'a', username: 'a', displayName: '同事' }} applications={[{ id: 'assistant', enabled: true }, { id: 'kb', enabled: false }, { id: 'pm', enabled: false }]} onRefresh={vi.fn()} onLogout={vi.fn()} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: '进入AI 助手' })).toHaveAttribute('href', '/assistant')
  })
  it('uses the checked knowledge solution launch route', () => {
    render(<MemoryRouter><Workspace user={{ id: 'person', username: 'reader', displayName: '同事' }} applications={[{ id: 'solutions', enabled: true }, { id: 'kb', enabled: true }]} onRefresh={vi.fn()} onLogout={vi.fn()} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: '进入研究报告' })).toHaveAttribute('href', '/launch/solutions')
    expect(screen.getByRole('link', { name: '进入知识库' })).toHaveAttribute('href', '/launch/kb')
    expect(screen.getByRole('link', { name: '进入知识库' })).not.toHaveAttribute('target')
  })
  it('hides retired information even when an old catalogue grants it', () => {
    render(<MemoryRouter><Workspace user={{ id: 'person', username: 'reader', displayName: '同事' }} applications={[{ id: 'information', enabled: true }]} onRefresh={vi.fn()} onLogout={vi.fn()} /></MemoryRouter>)
    expect(screen.queryByRole('link', { name: '进入行业信息' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '行业信息' })).not.toBeInTheDocument()
  })

  it('lists feedback as an application using the checked launch route', () => {
    render(<MemoryRouter><Workspace user={{ id: 'person', username: 'reader', displayName: '同事' }} applications={[{ id: 'feedback', enabled: true }]} onRefresh={vi.fn()} onLogout={vi.fn()} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: '进入回音壁' })).toHaveAttribute('href', '/launch/feedback')
  })
  it('does not offer an active entry when the catalogue denies access', () => {
    render(<MemoryRouter><Workspace user={null} applications={[{ id: 'information', enabled: false, reason: '请刷新登录身份' }]} onRefresh={vi.fn()} onLogout={vi.fn()} /></MemoryRouter>)
    expect(screen.queryByRole('link', { name: '进入行业信息' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '行业信息' })).not.toBeInTheDocument()
  })
  it('keeps active knowledge apps before business and settings', () => {
    const { container } = render(<MemoryRouter><Workspace user={{ id: 'a', username: 'a', displayName: '研究员' }} applications={[]} preview onRefresh={vi.fn()} onLogout={vi.fn()} /></MemoryRouter>)
    expect([...container.querySelectorAll('.workspace-category h2')].map(element => element.textContent)).toEqual(['AI 智能版块', '知识信息版块', '业务管理版块', '数据管理版块', '功能设置版块'])
    const intelligence = screen.getByRole('region', { name: 'AI 智能版块' })
    expect(within(intelligence).getByRole('link', { name: '进入AI 助手' })).toHaveAttribute('href', '/assistant?preview=1')
    const knowledge = screen.getByRole('region', { name: '知识信息版块' })
    expect(within(knowledge).getAllByRole('heading', { level: 3 }).map(element => element.textContent)).toEqual(['研究报告', '我的笔记', '知识库', '知识源'])
    const business = screen.getByRole('region', { name: '业务管理版块' })
    expect(within(business).getAllByRole('heading', { level: 3 }).map(element => element.textContent)).toEqual(['项目管理', '回音壁', '人力资源'])
    expect(within(business).getByRole('article', { name: '人力资源' })).toHaveTextContent('待开发')
    expect(within(business).queryByRole('link', { name: /人力资源/ })).not.toBeInTheDocument()
    const settings = screen.getByRole('region', { name: '功能设置版块' })
    expect(within(settings).getAllByRole('heading', { level: 3 }).map(element => element.textContent)).toEqual(['我的设置', 'AI 设置', '硬件资源分配', '主数据管理'])
    expect(within(settings).queryByRole('heading', { name: '账号管理' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '版本更新' })).not.toBeInTheDocument()
  })
  it.each([false, true])('groups management entries inside settings with their actual grants (%s)', enabled => {
    render(<MemoryRouter><Workspace user={{ id: 'a', username: 'a', displayName: '同事' }} applications={[{ id: 'accounts', enabled }, { id: 'mdm', enabled }]} onRefresh={vi.fn()} onLogout={vi.fn()} /></MemoryRouter>)
    const business = screen.getByRole('region', { name: '业务管理版块' })
    const settings = screen.getByRole('region', { name: '功能设置版块' })
    expect(within(business).queryByRole('heading', { name: '主数据管理' })).not.toBeInTheDocument()
    expect(within(business).queryByRole('heading', { name: '账号管理' })).not.toBeInTheDocument()
    expect(!!within(settings).queryByRole('heading', { name: '账号管理' })).toBe(enabled)
    expect(!!within(settings).queryByRole('link', { name: '进入账号管理' })).toBe(enabled)
    expect(within(settings).getByRole('heading', { name: '主数据管理' })).toBeInTheDocument()
    expect(!!within(settings).queryByRole('link', { name: '进入主数据管理' })).toBe(enabled)
    if (enabled) {
      expect(within(settings).getByRole('link', { name: '进入账号管理' })).toHaveAttribute('href', '/accounts')
      expect(within(settings).getByRole('link', { name: '进入主数据管理' })).toHaveAttribute('href', '/launch/mdm')
    }
    expect(within(screen.getByRole('region', { name: '知识信息版块' })).queryByRole('heading', { name: '账号管理' })).not.toBeInTheDocument()
  })
  it('opens independent personal notes even without a KB grant', () => {
    const user = { id: 'a', username: 'a', displayName: '同事' }
    render(<MemoryRouter><Workspace user={user} applications={[{ id: 'kb', enabled: false }, { id: 'notes', enabled: true }]} onRefresh={vi.fn()} onLogout={vi.fn()} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: '进入我的笔记' })).toHaveAttribute('href', '/notes')
    expect(screen.getByRole('link', { name: '进入我的笔记' })).not.toHaveAttribute('target')
    expect(screen.queryByRole('link', { name: '进入知识库' })).not.toBeInTheDocument()
  })
})

it.each([false, true])('opens data backup only with its own entitlement (%s)', enabled => {
  render(<MemoryRouter><Workspace user={{ id: 'a', username: 'a', displayName: '同事' }} applications={[{ id: 'accounts', enabled: true }, { id: 'data-backup', enabled }]} onRefresh={vi.fn()} onLogout={vi.fn()} /></MemoryRouter>)
  const section = screen.getByRole('region', { name: '数据管理版块' })
  expect(within(section).getByRole('heading', { name: '数据备份' })).toBeVisible()
  expect(!!within(section).queryByRole('link', { name: '进入数据备份' })).toBe(enabled)
  if (enabled) expect(within(section).getByRole('link', { name: '进入数据备份' })).toHaveAttribute('href', '/data-backup')
})
it('links the data backup preview to an explicit preview route', () => {
  render(<MemoryRouter><Workspace user={null} applications={[]} preview onRefresh={vi.fn()} onLogout={vi.fn()} /></MemoryRouter>)
  expect(screen.getByRole('link', { name: '进入数据备份' })).toHaveAttribute('href', '/data-backup?preview=1')
})

describe('workspace compact icon mode switcher', () => {
  it('defaults to compact icon mode, hides verbose feature bullets, and preserves all sections and links', () => {
    const { container } = render(
      <MemoryRouter>
        <Workspace user={{ id: 'u1', username: 'researcher', displayName: '研究员' }} applications={[{ id: 'assistant', enabled: true }, { id: 'pm', enabled: true }]} onRefresh={vi.fn()} onLogout={vi.fn()} />
      </MemoryRouter>
    )
    const switcher = screen.getByRole('group', { name: '工作台视图模式' })
    const compactBtn = within(switcher).getByRole('button', { name: '紧凑图标' })
    const cardsBtn = within(switcher).getByRole('button', { name: '详细卡片' })
    expect(compactBtn).toHaveAttribute('aria-pressed', 'true')
    expect(cardsBtn).toHaveAttribute('aria-pressed', 'false')
    expect(container.querySelector('.workspace-sections--compact')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: '主要功能' })).not.toBeInTheDocument()
    expect([...container.querySelectorAll('.workspace-category h2')].map(el => el.textContent)).toEqual([
      'AI 智能版块',
      '知识信息版块',
      '业务管理版块',
      '数据管理版块',
      '功能设置版块',
    ])
    expect(screen.getByRole('link', { name: '进入AI 助手' })).toHaveAttribute('href', '/assistant')
    expect(screen.getByRole('link', { name: '进入项目管理' })).toHaveAttribute('href', '/launch/pm')
  })

  it('renders clear category hierarchy headers, availability counts, visible compact summaries, and adaptive settings grid', () => {
    const { container, rerender } = render(
      <MemoryRouter>
        <Workspace
          user={{ id: 'u1', username: 'researcher', displayName: '研究员' }}
          applications={[
            { id: 'assistant', enabled: true },
            { id: 'solutions', enabled: true },
            { id: 'kb', enabled: false, reason: '待开通知识库' },
            { id: 'knowledge-sources', enabled: true },
            { id: 'pm', enabled: true },
            { id: 'feedback', enabled: true },
            { id: 'data-backup', enabled: false, reason: '仅系统管理员可用' },
            { id: 'mdm', enabled: true },
          ]}
          onRefresh={vi.fn()}
          onLogout={vi.fn()}
        />
      </MemoryRouter>
    )

    expect([...container.querySelectorAll('.workspace-section-index')].map(el => el.textContent)).toEqual(['01', '02', '03', '04', '05'])
    expect([...container.querySelectorAll('.workspace-section-tag')].map(el => el.textContent)).toEqual([
      '核心智能',
      '文献与研究',
      '研发协同',
      '备份治理',
      '系统配置',
    ])
    expect([...container.querySelectorAll('.workspace-section-count')].map(el => el.textContent)).toEqual([
      '1 项可用',
      '3/4 可用',
      '2/3 可用',
      '0/1 可用',
      '4 项可用',
    ])
    expect(screen.getByText('查阅文献与实践依据，撰写可追溯的研究论证报告')).toBeInTheDocument()
    expect(screen.getByText('统筹研发计划、里程碑进度、团队协作与财务风险')).toBeInTheDocument()
    expect(container.querySelector('.workspace-settings-grid--count-4')).toBeInTheDocument()

    rerender(
      <MemoryRouter>
        <Workspace
          user={{ id: 'u1', username: 'admin', displayName: '管理员' }}
          applications={[
            { id: 'accounts', enabled: true },
            { id: 'mdm', enabled: true },
          ]}
          onRefresh={vi.fn()}
          onLogout={vi.fn()}
        />
      </MemoryRouter>
    )
    expect(container.querySelector('.workspace-settings-grid--count-5')).toBeInTheDocument()
  })

  it('switches between compact icon mode and detailed cards mode and persists preference in localStorage', () => {
    const { unmount } = render(
      <MemoryRouter>
        <Workspace user={{ id: 'u1', username: 'researcher', displayName: '研究员' }} applications={[]} preview onRefresh={vi.fn()} onLogout={vi.fn()} />
      </MemoryRouter>
    )
    const switcher = screen.getByRole('group', { name: '工作台视图模式' })
    fireEvent.click(within(switcher).getByRole('button', { name: '详细卡片' }))

    expect(within(switcher).getByRole('button', { name: '详细卡片' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(switcher).getByRole('button', { name: '紧凑图标' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getAllByRole('list', { name: '主要功能' }).length).toBeGreaterThan(0)
    expect(window.localStorage.getItem('maibo.workspace.viewMode')).toBe('cards')

    unmount()
    render(
      <MemoryRouter>
        <Workspace user={{ id: 'u1', username: 'researcher', displayName: '研究员' }} applications={[]} preview onRefresh={vi.fn()} onLogout={vi.fn()} />
      </MemoryRouter>
    )
    const remountedSwitcher = screen.getByRole('group', { name: '工作台视图模式' })
    expect(within(remountedSwitcher).getByRole('button', { name: '详细卡片' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('list', { name: '主要功能' }).length).toBeGreaterThan(0)

    fireEvent.click(within(remountedSwitcher).getByRole('button', { name: '紧凑图标' }))
    expect(within(remountedSwitcher).getByRole('button', { name: '紧凑图标' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('list', { name: '主要功能' })).not.toBeInTheDocument()
    expect(window.localStorage.getItem('maibo.workspace.viewMode')).toBe('compact')
  })

  it('falls back safely when localStorage access throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    render(
      <MemoryRouter>
        <Workspace user={{ id: 'u1', username: 'researcher', displayName: '研究员' }} applications={[]} preview onRefresh={vi.fn()} onLogout={vi.fn()} />
      </MemoryRouter>
    )
    const switcher = screen.getByRole('group', { name: '工作台视图模式' })
    expect(within(switcher).getByRole('button', { name: '紧凑图标' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(switcher).getByRole('button', { name: '详细卡片' }))
    expect(within(switcher).getByRole('button', { name: '详细卡片' })).toHaveAttribute('aria-pressed', 'true')
  })
})
