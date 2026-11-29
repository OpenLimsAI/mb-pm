import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Archive, ArrowRight, BookOpen, BriefcaseBusiness, Check, ChevronRight, FilePenLine, LayoutGrid, LockKeyhole, MessageSquareText, NotebookPen, Radar, RefreshCw, Rows3, Settings2, ShieldCheck, SlidersHorizontal, Sparkles, UsersRound } from 'lucide-react'
import PortalLayout from '../components/portal/PortalLayout'
import { workspaceSections } from '../components/portal/workspaceSections'
import { usePortalContext } from '../components/portal/context'
import { knowledgeLaunchUrl, siteMode } from '../lib/site'

type WorkspaceViewMode = 'compact' | 'cards'

const VIEW_MODE_STORAGE_KEY = 'maibo.workspace.viewMode'

function readStoredViewMode(): WorkspaceViewMode {
  try {
    const value = window.localStorage?.getItem(VIEW_MODE_STORAGE_KEY)
    if (value === 'compact' || value === 'cards') return value
  } catch {
    // Restricted storage environments fall back to compact mode.
  }
  return 'compact'
}

function writeStoredViewMode(mode: WorkspaceViewMode): void {
  try {
    window.localStorage?.setItem(VIEW_MODE_STORAGE_KEY, mode)
  } catch {
    // Ignore storage write failures in restricted environments.
  }
}

export interface WorkspaceUser {
  id: string
  username: string
  displayName: string
}

export interface WorkspaceApplication {
  id: 'pm' | 'kb' | 'information' | 'knowledge-sources' | 'solutions' | 'notes' | 'accounts' | 'assistant' | 'feedback' | 'mdm' | 'data-backup'
  enabled: boolean
  reason?: string
}

interface ApplicationPresentation {
  id: string
  accessId?: WorkspaceApplication['id']
  name: string
  englishName: string
  description: string
  domain: string
  href: string
  previewHref?: string
  external?: boolean
  planned?: boolean
  kind: 'projects' | 'knowledge' | 'information' | 'solutions' | 'notes' | 'hr' | 'accounts' | 'settings' | 'ai' | 'assistant' | 'feedback' | 'backup'
  features: readonly string[]
}

export interface WorkspaceProps {
  user: WorkspaceUser | null
  /** 门户后端提供应用准入信息，不从 PM 角色推断知识库权限。 */
  applications: readonly WorkspaceApplication[]
  onRefresh: () => Promise<void>
  onLogout: () => void
  preview?: boolean
}

const assistantApps: readonly ApplicationPresentation[] = [
  { id: 'assistant', accessId: 'assistant', name: 'AI 助手', englishName: 'AI ASSISTANT', description: '围绕一个任务展开对话，带上资料与上下文，让问题、讨论和成果在同一个工作空间里连接起来。', domain: '任务 · 对话 · 产物', href: '/assistant', previewHref: '/assistant?preview=1', kind: 'assistant', features: ['独立任务对话', '资料与上下文', '结果与产物'] },
]
const knowledgeApps: readonly ApplicationPresentation[] = [
  { id: 'solutions', accessId: 'solutions', name: '研究报告', englishName: 'RESEARCH REPORTS', description: '在写作中查阅知识、追问依据，把论文、实践与专家判断写成可追溯的研究报告。', domain: '研究 · 论证 · 撰写', href: '/launch/solutions', previewHref: '/solutions?preview=1', kind: 'solutions', features: ['报告撰写', '知识与 AI', '引用与版本'] },
  { id: 'notes', name: '我的笔记', englishName: 'MY NOTES', description: '整理阅读笔记、研究观察与写作灵感，让每一次思考都有迹可循。', domain: '阅读 · 记录 · 整理', href: '/notes', previewHref: '/notes?preview=1', kind: 'notes', features: ['个人笔记', '阅读摘录', '思考整理'] },
  { id: 'kb', accessId: 'kb', name: '知识库', englishName: 'KNOWLEDGE BASE', description: '连接团队的知识与经验，让需要的信息更容易找到，让积累持续产生价值。', domain: new URL(knowledgeLaunchUrl).host, href: '/launch/kb', previewHref: knowledgeLaunchUrl + '?preview=1', kind: 'knowledge', features: ['知识检索', '内容阅读', '经验沉淀'] },
  { id: 'knowledge-sources', accessId: 'knowledge-sources', name: '知识源', englishName: 'KNOWLEDGE SOURCES', description: '统一整理知识库论文，按文件夹分类，从 ICH 等已适配来源下载原文并归档。', domain: '论文 · 文件夹 · 来源下载', href: '/knowledge-sources', previewHref: '/knowledge-sources?preview=1', kind: 'information', features: ['全部论文', '文件夹整理', '来源下载'] },
]
const businessApps: readonly ApplicationPresentation[] = [
  { id: 'pm', accessId: 'pm', name: '项目管理', englishName: 'PROJECT MANAGEMENT', description: '把计划、进度与团队协作放在一起，清晰掌握研发项目的每一步。', domain: 'pm.openlims.ai', href: '/launch/pm', previewHref: siteMode === 'combined' ? '/dashboard' : undefined, kind: 'projects', features: ['项目与任务', '团队协作', '财务与风险'] },
  { id: 'feedback', accessId: 'feedback', name: '回音壁', englishName: 'FEEDBACK', description: '反馈使用中遇到的问题和新功能建议，查看处理状态。', domain: '问题 · 建议 · 改进', href: '/launch/feedback', previewHref: '/feedback?preview=1', kind: 'feedback', features: ['问题反馈', '图片说明', '修复状态'] },
  { id: 'hr', name: '人力资源', englishName: 'HUMAN RESOURCES', description: '人员与组织管理的统一入口，应用正在规划中。', domain: '待开发应用', href: '', planned: true, kind: 'hr', features: ['人员档案', '组织管理', '人事流程'] },
]
const dataApps: readonly ApplicationPresentation[] = [
  { id: 'data-backup', accessId: 'data-backup', name: '数据备份', englishName: 'DATA BACKUP', description: '查看实际备份计划、文件内容与磁盘占用，确认后清理所选备份。', domain: '仅系统管理员', href: '/data-backup', previewHref: '/data-backup?preview=1', kind: 'backup', features: ['实际备份计划', '内容与容量', '按需清理'] },
]
const settingApps: readonly ApplicationPresentation[] = [
  { id: 'settings', name: '我的设置', englishName: 'MY SETTINGS', description: '管理个人登录账号，修改用户名、密码并查看应用访问。', domain: '个人账号', href: '/settings', previewHref: '/settings?preview=1', kind: 'settings', features: ['登录身份', '用户名与密码', '应用访问'] },
  { id: 'models', name: 'AI 设置', englishName: 'AI SETTINGS', description: '统一配置助手、研究报告与知识库使用的模型服务和默认模型。', domain: '共享模型', href: '/model-settings', previewHref: '/model-settings?preview=1', kind: 'ai', features: ['多个服务商', '模型配置', '默认选择'] },
  { id: 'hardware-allocation', name: '硬件资源分配', englishName: 'HARDWARE ALLOCATION', description: '规划训练和推理的显卡、处理器、内存与业务网络，导出宿主机配置方案。', domain: '双 GPU 资源规划', href: '/hardware-allocation/index.html', previewHref: '/hardware-allocation/index.html', kind: 'settings', features: ['显卡分配', '计算资源', '网络隔离'] },
  { id: 'mdm', accessId: 'mdm', name: '主数据管理', englishName: 'MASTER DATA MANAGEMENT', description: '管理分子、药物资产与项目登记治理；执行计划在关联的项目中维护。', domain: '主数据权限独立校验', href: '/launch/mdm', external: true, kind: 'projects', features: ['分子与药物资产', '项目登记治理', '执行关联'] },
  { id: 'accounts', accessId: 'accounts', name: '账号管理', englishName: 'ACCOUNT MANAGEMENT', description: '统一查看组织成员与账号身份，按管理权限维护账号信息。', domain: '按管理权限使用', href: '/accounts', kind: 'accounts', features: ['组织成员', '账号身份', '应用权限'] },
]
const icons = { backup: Archive, assistant: Sparkles, solutions: FilePenLine, notes: NotebookPen, knowledge: BookOpen, information: Radar, projects: BriefcaseBusiness, hr: UsersRound, accounts: ShieldCheck, settings: Settings2, ai: SlidersHorizontal, feedback: MessageSquareText }

function ApplicationCard({ application, access, preview, compact = false }: { application: ApplicationPresentation; access?: WorkspaceApplication; preview: boolean; compact?: boolean }) {
  const Icon = icons[application.kind]
  const enabled = !application.planned && (preview || !application.accessId || access?.enabled === true)
  const unavailableReason = application.planned ? '应用待开发，敬请期待。' : (access?.reason || '尚未开通此应用，请联系管理员。')
  const content = compact ? (
    <>
      <span className="workspace-app-icon"><Icon size={20} strokeWidth={1.75} aria-hidden="true" /></span>
      <h3>{application.name}</h3>
      <span className="workspace-compact-meta">
        {application.planned
          ? '待开发'
          : enabled
            ? application.domain
            : <span className="workspace-compact-locked"><LockKeyhole size={11} aria-hidden="true" /><span>{access?.reason || '待开通'}</span></span>}
      </span>
    </>
  ) : (
    <>
      <div className="workspace-app-topline">
        <span className="workspace-app-icon"><Icon size={27} strokeWidth={1.7} aria-hidden="true" /></span>
        <span className="workspace-app-domain">{application.planned ? '待开发' : enabled ? application.domain : <span className="workspace-pending-label"><LockKeyhole size={12} aria-hidden="true" />待开通</span>}</span>
      </div>
      <div className="workspace-app-copy">
        <span className="workspace-eyebrow">{application.englishName}</span>
        <h3>{application.name}</h3>
        <p>{application.description}</p>
      </div>
      <ul className="workspace-app-features" aria-label="主要功能">
        {application.features.map((feature) => <li key={feature}><Check size={14} aria-hidden="true" />{feature}</li>)}
      </ul>
      {enabled ? <div className="workspace-app-entry">
        <span>进入{application.name}</span>
        <ArrowRight size={20} aria-hidden="true" />
      </div> : <div className="workspace-app-unavailable"><LockKeyhole size={15} aria-hidden="true" /><span>{unavailableReason}</span></div>}
    </>
  )
  const className = `workspace-app-card workspace-app-card--${application.kind}${compact ? ' workspace-app-card--compact' : ''}${enabled ? '' : ' workspace-app-card--unavailable'}`
  const cardTitle = enabled ? `${application.name} — ${application.description}` : unavailableReason

  if (!enabled || (preview && !application.previewHref)) {
    return (
      <article className={className} aria-label={application.name} title={compact ? cardTitle : undefined}>
        {content}
      </article>
    )
  }

  return (
    <a
      className={className}
      href={preview ? application.previewHref : application.href}
      target={application.external ? '_blank' : undefined}
      rel={application.external ? 'noopener noreferrer' : undefined}
      aria-label={`进入${application.name}`}
      title={compact ? `${application.name} — ${application.description}` : undefined}
    >
      {content}
    </a>
  )
}

export default function Workspace({ user, applications, onRefresh, onLogout, preview = false }: WorkspaceProps) {
  const [refreshing, setRefreshing] = useState(false)
  const [notice, setNotice] = useState('')
  const [viewMode, setViewMode] = useState<WorkspaceViewMode>(readStoredViewMode)
  const isCompact = viewMode === 'compact'
  const { hash, key } = useLocation()
  useEffect(() => {
    const section = workspaceSections.find(entry => hash === `#${entry.id}`)
    if (hash && !section) return
    const target = document.getElementById(section?.id || 'workspace-top')
    if (!target) return
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView?.({ block: 'start', behavior: reduceMotion ? 'instant' : 'smooth' })
    if (section) target.focus({ preventScroll: true })
  }, [hash, key])
  const displayName = user?.displayName || user?.username || ''
  // 账号管理仅向获得准入的人显示；界面预览和普通员工不显示。
  const showManagement = !preview && applications.some((entry) => entry.id === 'accounts' && entry.enabled)

  const selectViewMode = (mode: WorkspaceViewMode) => {
    setViewMode(mode)
    writeStoredViewMode(mode)
  }

  const refreshIdentity = async () => {
    if (refreshing) return
    setRefreshing(true)
    setNotice('')
    try {
      await onRefresh()
      setNotice('登录身份已刷新。')
    } catch {
      setNotice('暂时无法刷新登录身份，请稍后重试。')
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <PortalLayout user={user} logout={onLogout} preview={preview}>
        <section className={`workspace-welcome workspace-welcome--${viewMode}`} aria-labelledby="workspace-welcome-title">
          <div className="workspace-welcome-content">
            <div className="workspace-welcome-label"><span className="workspace-label-line" /> MAIBO WORKSPACE</div>
            <h1 id="workspace-welcome-title">{displayName ? `${displayName}，欢迎回来` : '欢迎来到迈博工作空间'}</h1>
            <p>从这里开始，连接项目与知识，继续今天的工作。</p>
            <div className="workspace-welcome-meta"><ShieldCheck size={isCompact ? 14 : 16} aria-hidden="true" /><span>{preview ? '迈博数字化应用门户' : '迈博 IAM 统一身份登录'}</span></div>
          </div>
          <div className="workspace-toolbar">
            <div className="workspace-view-switch" role="group" aria-label="工作台视图模式">
              <button
                type="button"
                className={`workspace-view-option${isCompact ? ' is-active' : ''}`}
                aria-pressed={isCompact}
                onClick={() => selectViewMode('compact')}
              >
                <LayoutGrid size={14} aria-hidden="true" />
                <span>紧凑图标</span>
              </button>
              <button
                type="button"
                className={`workspace-view-option${!isCompact ? ' is-active' : ''}`}
                aria-pressed={!isCompact}
                onClick={() => selectViewMode('cards')}
              >
                <Rows3 size={14} aria-hidden="true" />
                <span>详细卡片</span>
              </button>
            </div>
            <button type="button" className="workspace-refresh" onClick={() => { void refreshIdentity() }} disabled={refreshing || preview}><RefreshCw size={14} className={refreshing ? 'workspace-spin' : undefined} aria-hidden="true" /><span>{refreshing ? '正在刷新' : '刷新身份'}</span></button>
          </div>
        </section>
        <p className="workspace-notice" role="status" aria-live="polite">{notice}</p>

        <div className={`workspace-sections workspace-sections--${viewMode}`}>
          <section id="workspace-intelligence" tabIndex={-1} className="workspace-category workspace-category--intelligence" aria-labelledby="workspace-intelligence-title">
            <div className="workspace-section-heading"><div><div className="workspace-section-label">AI INTELLIGENCE</div><h2 id="workspace-intelligence-title">AI 智能版块</h2><p>与 AI 一起拆解问题、整理资料，形成可继续使用的工作成果。</p></div><Sparkles size={25} aria-hidden="true" /></div>
            <div className="workspace-app-grid workspace-ai-grid">{assistantApps.map(application => <ApplicationCard key={application.id} application={application} access={applications.find(entry => entry.id === application.accessId)} preview={preview} compact={isCompact} />)}</div>
          </section>

          <section id="workspace-knowledge" tabIndex={-1} className="workspace-apps workspace-category workspace-category--knowledge" aria-labelledby="workspace-knowledge-title">
            <div className="workspace-section-heading">
              <div><div className="workspace-section-label">KNOWLEDGE & INFORMATION</div><h2 id="workspace-knowledge-title">知识信息版块</h2><p>从资料与笔记出发，连接研究、知识和行业动态。</p></div>
              <BookOpen size={25} aria-hidden="true" />
            </div>
            <div className="workspace-app-grid">{knowledgeApps.map(application => <ApplicationCard key={application.id} application={application} access={applications.find(entry => entry.id === application.accessId)} preview={preview} compact={isCompact} />)}</div>
          </section>

          <section id="workspace-business" tabIndex={-1} className="workspace-category workspace-category--business" aria-labelledby="workspace-business-title">
            <div className="workspace-section-heading"><div><div className="workspace-section-label">BUSINESS MANAGEMENT</div><h2 id="workspace-business-title">业务管理版块</h2><p>集中处理项目协作、人员事务与使用反馈。</p></div><BriefcaseBusiness size={25} aria-hidden="true" /></div>
            <div className="workspace-app-grid workspace-business-grid">{businessApps.map(application => <ApplicationCard key={application.id} application={application} access={applications.find(entry => entry.id === application.accessId)} preview={preview} compact={isCompact} />)}</div>
          </section>

          <section id="workspace-data" tabIndex={-1} className="workspace-category workspace-category--data" aria-labelledby="workspace-data-title">
            <div className="workspace-section-heading"><div><div className="workspace-section-label">DATA MANAGEMENT</div><h2 id="workspace-data-title">数据管理版块</h2><p>管理业务数据保护，核对备份状态与恢复能力。</p></div><Archive size={25} aria-hidden="true" /></div>
            <div className="workspace-app-grid">{dataApps.map(application => <ApplicationCard key={application.id} application={application} access={applications.find(entry => entry.id === application.accessId)} preview={preview} compact={isCompact} />)}</div>
          </section>

          <section id="workspace-settings" tabIndex={-1} className="workspace-category workspace-category--settings" aria-labelledby="workspace-settings-title">
            <div className="workspace-section-heading"><div><div className="workspace-section-label">PREFERENCES & TOOLS</div><h2 id="workspace-settings-title">功能设置版块</h2><p>管理个人偏好、AI 模型、主数据与账号权限。</p></div><Settings2 size={25} aria-hidden="true" /></div>
            <div className="workspace-app-grid">{settingApps.filter(application => application.id !== 'accounts' || showManagement).map(application => <ApplicationCard key={application.id} application={application} access={applications.find(entry => entry.id === application.accessId)} preview={preview} compact={isCompact} />)}</div>
          </section>
        </div>

        <aside className={`workspace-help workspace-help--${viewMode}`} aria-label="账号与访问说明">
          <span className="workspace-help-icon"><ShieldCheck size={isCompact ? 16 : 22} strokeWidth={1.6} aria-hidden="true" /></span>
          <div><strong>一个身份，连接你的工作</strong><p>账号由系统管理员统一开通；修改用户名或密码请在「我的设置」中进行。</p></div>
          <Link to="/help">使用帮助<ChevronRight size={16} aria-hidden="true" /></Link>
        </aside>
    </PortalLayout>
  )
}

export function WorkspacePage() {
  const { user, applications, refresh, logout, preview } = usePortalContext()
  return <Workspace user={user} applications={applications} onRefresh={refresh} onLogout={logout} preview={preview} />
}
