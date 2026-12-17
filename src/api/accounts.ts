// 门户「账号管理」接口（后端 backend/app/api/v1/accounts.py）：修改直接写入 IAM。
// 走门户会话；与 PM 的 api 实例分开，401 不触发 PM 全局退出。
import axios from 'axios'
import { API_BASE, camelize, snakeize } from './client'
import type { SpecialtyGroup } from '../types'
/** 旧身份字段仅读取兼容；写入分别使用平台身份与 PM / KB 角色。 */
export type Identity = 'admin' | 'lead' | 'staff'
export type PMIdentity = 'lead' | 'staff'
export type KBRole = 'manager' | 'viewer' | 'editor' | 'unassigned'
export type ActorTier = 'admin' | 'lead'

export interface PMMember {
  id: string
  username: string
  active: boolean
  bound: boolean
  specialtyGroup: SpecialtyGroup | null
  weeklyHours: number
}

export interface Account {
  id: string
  username: string
  displayName: string
  email: string
  createdAt: string
  enabled: boolean
  mustChangePassword: boolean
  orgAdmin: boolean
  identity: Identity
  platformAdmin: boolean
  pmIdentity: PMIdentity
  pmEffectiveRole: string
  kbRole: KBRole
  kbRoles: string[]
  /** 是否持有显式 KB 角色；历史 viewer 仍可读回。 */
  kbEnabled: boolean
  pmRoles: string[]
  otherRoles: string[]
  /** 项目管理成员档案；为空表示还没进过项目管理（首次进入时自动建）。 */
  pmMember: PMMember | null
  isSelf: boolean
}

export type IssueKind = 'iam_password_flag' | 'kb_missing' | 'pm_member_inactive' | 'pm_member_conflict' | 'default_account' | 'pm_only_member'

export interface AccountIssue {
  kind: IssueKind
  accountId: string | null
  memberId: string | null
  username: string
  displayName: string
  message: string
}

export interface AccountCreateInput {
  username: string
  displayName: string
  password: string
  email?: string
  platformAdmin: boolean
  pmIdentity: PMIdentity
  kbRole: 'manager' | 'editor'
  specialtyGroup: SpecialtyGroup | null
  weeklyHours: number
}

export interface AccountUpdateInput {
  displayName?: string
  email?: string
  enabled?: boolean
  platformAdmin?: boolean
  pmIdentity?: PMIdentity
  kbRole?: 'manager' | 'editor'
  /** 空字符串表示清空专业组。 */
  specialtyGroup?: SpecialtyGroup | ''
  weeklyHours?: number
}

const accountsApi = axios.create({ baseURL: `${API_BASE}/portal/accounts`, withCredentials: true, timeout: 20000 })
accountsApi.interceptors.request.use((config) => {
  if (config.data && typeof config.data === 'object') config.data = snakeize(config.data)
  return config
})

/** roles：IAM 中已建立的相关角色（未建立的身份在界面上禁用）；actor：当前操作人的身份。 */
export async function fetchAccounts(): Promise<{ accounts: Account[]; issues: AccountIssue[]; roles: string[]; actor: ActorTier }> {
  const { data } = await accountsApi.get('')
  return camelize(data)
}

export const createAccount = (input: AccountCreateInput) => accountsApi.post('', input)
export const updateAccount = (id: string, input: AccountUpdateInput) => accountsApi.patch(`/${encodeURIComponent(id)}`, input)
export const renameAccount = (id: string, username: string) => accountsApi.post(`/${encodeURIComponent(id)}/username`, { username })
export const resetAccountPassword = (id: string, password: string) => accountsApi.post(`/${encodeURIComponent(id)}/password`, { password })
export const repairAccount = (id: string) => accountsApi.post(`/${encodeURIComponent(id)}/repair`)
export const deleteAccount = (id: string) => accountsApi.delete(`/${encodeURIComponent(id)}`)

/** 主数据（MDM）开通状态：授权独立于门户，由 MDM 再核对操作人本人是主数据系统管理员。 */
export interface MDMAccountState {
  enabled: boolean
  linked: boolean
  status: string | null
  roleCodes: string[]
  mdmUsername: string | null
}
export interface MDMRole { code: string; name: string }
export interface MDMAccessOverview {
  configured: boolean
  actorAllowed: boolean
  message: string
  roles: MDMRole[]
  /** 按 IAM 用户 ID（sub）索引；不做 camelize 键转换。 */
  accounts: Record<string, MDMAccountState>
}

export async function fetchMDMAccess(): Promise<MDMAccessOverview> {
  const { data } = await accountsApi.get('/mdm-access')
  const accounts: Record<string, MDMAccountState> = {}
  for (const [sub, state] of Object.entries((data?.accounts ?? {}) as Record<string, Record<string, unknown>>)) {
    accounts[sub] = camelize(state) as MDMAccountState
  }
  return {
    configured: !!data?.configured,
    actorAllowed: !!data?.actor_allowed,
    message: String(data?.message ?? ''),
    roles: (data?.roles ?? []) as MDMRole[],
    accounts,
  }
}

export async function updateMDMAccess(id: string, roleCode: string | null): Promise<MDMAccountState> {
  const { data } = await accountsApi.put(`/${encodeURIComponent(id)}/mdm-access`, { roleCode })
  return camelize(data) as MDMAccountState
}
