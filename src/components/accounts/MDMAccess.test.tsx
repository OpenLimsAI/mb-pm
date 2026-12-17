import { render, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { server } from '../../test/setup'
import { AccountDialog } from './AccountDialogs'
import { fetchMDMAccess, updateMDMAccess, type Account, type MDMAccessOverview } from '../../api/accounts'
import { mdmStateLabel } from '../../lib/accountAdmin'
import PortalAccounts from '../../pages/PortalAccounts'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'

const BASE = 'http://localhost:5175/api/v1/portal/accounts'
const roles = [{ code: 'SYS_ADMIN', name: '系统管理员' }, { code: 'READ_ONLY_USER', name: '只读用户' }]

const account = {
  id: 'subject-2', username: 'xu.jin', displayName: '徐进', email: '', createdAt: '',
  enabled: true, mustChangePassword: false, orgAdmin: false, isSelf: false,
  identity: 'staff', platformAdmin: false, pmIdentity: 'staff', pmEffectiveRole: 'rd',
  kbRole: 'editor', kbEnabled: true, kbRoles: ['kb_editor'], pmRoles: [], otherRoles: [], pmMember: null,
} as Account

const overview = (accounts: MDMAccessOverview['accounts'] = {}): MDMAccessOverview => ({
  configured: true, actorAllowed: true, message: '', roles, accounts,
})

function openTab(props: Partial<Parameters<typeof AccountDialog>[0]> = {}) {
  const onSaved = vi.fn()
  render(<AccountDialog account={account} initialTab="mdm" available={[]} onClose={vi.fn()} onSaved={onSaved} onPasswordReset={vi.fn()} {...props} />)
  return onSaved
}

test('状态文字：未开通、已停用与角色名', () => {
  expect(mdmStateLabel(undefined, roles)).toBe('未开通')
  expect(mdmStateLabel({ enabled: false, linked: true, roleCodes: ['SYS_ADMIN'] }, roles)).toBe('已停用')
  expect(mdmStateLabel({ enabled: true, linked: true, roleCodes: ['SYS_ADMIN', 'X'] }, roles)).toBe('系统管理员、X')
  expect(mdmStateLabel({ enabled: true, linked: true, roleCodes: [] }, roles)).toBe('已开通')
})

test('接口：读取保留按 IAM ID 的键，提交 role_code', async () => {
  let body: unknown
  server.use(
    http.get(`${BASE}/mdm-access`, () => HttpResponse.json({
      configured: true, actor_allowed: true, message: '', roles,
      accounts: { 'subject-2': { enabled: true, linked: true, status: 'active', role_codes: ['SYS_ADMIN'], mdm_username: 'xj' } },
    })),
    http.put(`${BASE}/subject-2/mdm-access`, async ({ request }) => {
      body = await request.json()
      return HttpResponse.json({ enabled: false, linked: true, status: 'disabled', role_codes: [], mdm_username: 'xj' })
    }),
  )
  const data = await fetchMDMAccess()
  expect(data.accounts['subject-2']).toEqual({ enabled: true, linked: true, status: 'active', roleCodes: ['SYS_ADMIN'], mdmUsername: 'xj' })
  expect(data.actorAllowed).toBe(true)
  const result = await updateMDMAccess('subject-2', null)
  expect(body).toEqual({ role_code: null })
  expect(result.enabled).toBe(false)
  server.use(http.get(`${BASE}/mdm-access`, () => HttpResponse.json({})))
  expect(await fetchMDMAccess()).toEqual({ configured: false, actorAllowed: false, message: '', roles: [], accounts: {} })
})

test('开通主数据并提示结果', async () => {
  let body: unknown
  server.use(http.put(`${BASE}/subject-2/mdm-access`, async ({ request }) => {
    body = await request.json()
    return HttpResponse.json({ enabled: true, linked: true, status: 'active', role_codes: ['READ_ONLY_USER'], mdm_username: 'xu.jin' })
  }))
  const onSaved = openTab({ mdm: overview() })
  expect(screen.getByText('未开通')).toBeInTheDocument()
  const submit = screen.getByRole('button', { name: '停用主数据' })
  expect(submit).toBeDisabled()
  await userEvent.selectOptions(screen.getByRole('combobox', { name: '主数据角色' }), 'READ_ONLY_USER')
  await userEvent.click(screen.getByRole('button', { name: '开通主数据' }))
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.stringContaining('只读用户')))
  expect(body).toEqual({ role_code: 'READ_ONLY_USER' })
})

test('已开通可改角色或停用，失败显示原因', async () => {
  server.use(http.put(`${BASE}/subject-2/mdm-access`, () => HttpResponse.json({ detail: '不能停用最后一位主数据系统管理员' }, { status: 403 })))
  const onSaved = openTab({ mdm: overview({ 'subject-2': { enabled: true, linked: true, status: 'active', roleCodes: ['SYS_ADMIN'], mdmUsername: 'xu.jin' } }) })
  expect(screen.getAllByText('系统管理员').length).toBeGreaterThan(0)
  const select = screen.getByRole('combobox', { name: '主数据角色' })
  await userEvent.selectOptions(select, 'READ_ONLY_USER')
  expect(screen.getByRole('button', { name: '保存角色' })).toBeEnabled()
  await userEvent.selectOptions(select, '')
  await userEvent.click(screen.getByRole('button', { name: '停用主数据' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('最后一位')
  expect(onSaved).not.toHaveBeenCalled()
})

test('停用后再保存提示已停用；停用的门户账号不能开通', async () => {
  server.use(http.put(`${BASE}/subject-2/mdm-access`, () => HttpResponse.json({ enabled: false, linked: true, status: 'disabled', role_codes: [], mdm_username: 'xu.jin' })))
  const onSaved = openTab({ mdm: overview({ 'subject-2': { enabled: true, linked: true, status: 'active', roleCodes: ['READ_ONLY_USER'], mdmUsername: 'xu.jin' } }) })
  await userEvent.selectOptions(screen.getByRole('combobox', { name: '主数据角色' }), '')
  await userEvent.click(screen.getByRole('button', { name: '停用主数据' }))
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('已停用 徐进 的主数据访问。'))
})

test('门户账号已停用时不能开通主数据', async () => {
  openTab({ account: { ...account, enabled: false }, mdm: overview() })
  expect(screen.getByText(/该账号已停用/)).toBeInTheDocument()
  await userEvent.selectOptions(screen.getByRole('combobox', { name: '主数据角色' }), 'SYS_ADMIN')
  expect(screen.getByRole('button', { name: '开通主数据' })).toBeDisabled()
})

test('读取中、未配置或操作人不是主数据管理员时只显示说明；不能修改自己', () => {
  const { unmount } = render(<AccountDialog account={account} initialTab="mdm" available={[]} onClose={vi.fn()} onSaved={vi.fn()} onPasswordReset={vi.fn()} />)
  expect(screen.getByText(/正在读取主数据开通状态/)).toBeInTheDocument()
  unmount()
  const second = render(<AccountDialog account={account} initialTab="mdm" available={[]} mdm={{ ...overview(), actorAllowed: false, message: '你在主数据管理中不是系统管理员' }} onClose={vi.fn()} onSaved={vi.fn()} onPasswordReset={vi.fn()} />)
  expect(screen.getByText('你在主数据管理中不是系统管理员')).toBeInTheDocument()
  second.unmount()
  const third = render(<AccountDialog account={account} initialTab="mdm" available={[]} mdm={{ ...overview(), configured: false, message: '' }} onClose={vi.fn()} onSaved={vi.fn()} onPasswordReset={vi.fn()} />)
  expect(screen.getByText('暂时不能在这里开通主数据。')).toBeInTheDocument()
  third.unmount()
  render(<AccountDialog account={{ ...account, isSelf: true }} initialTab="mdm" available={[]} mdm={overview()} onClose={vi.fn()} onSaved={vi.fn()} onPasswordReset={vi.fn()} />)
  expect(screen.getByText(/不能修改自己的主数据权限/)).toBeInTheDocument()
})

test('账号列表为系统管理员显示主数据列；读取失败时不显示该列', async () => {
  const member = {
    id: 'subject-2', username: 'xu.jin', display_name: '徐进', email: '', created_at: '', enabled: true,
    must_change_password: false, org_admin: false, is_self: false, identity: 'staff', platform_admin: false,
    pm_identity: 'staff', pm_effective_role: 'rd', kb_role: 'editor', kb_enabled: true, kb_roles: ['kb_editor'],
    pm_roles: [], other_roles: [], pm_member: null,
  }
  server.use(
    http.get(BASE, () => HttpResponse.json({ accounts: [member, { ...member, id: 'subject-3', username: 'b', display_name: '乙' }], issues: [], roles: [], actor: 'admin' })),
    http.get(`${BASE}/mdm-access`, () => HttpResponse.json({ configured: true, actor_allowed: true, message: '', roles,
      accounts: { 'subject-2': { enabled: true, linked: true, status: 'active', role_codes: ['SYS_ADMIN'], mdm_username: 'xj' } } })),
  )
  const context = { user: { id: 'subject-1', username: 'admin', displayName: '管理员' }, applications: [{ id: 'accounts', enabled: true }], preview: false, logout: vi.fn(), refresh: vi.fn() }
  const view = render(<MemoryRouter initialEntries={['/accounts']}><Routes><Route element={<Outlet context={context} />}><Route path="/accounts" element={<PortalAccounts />} /></Route></Routes></MemoryRouter>)
  const table = await screen.findByRole('table')
  expect(await within(table).findByRole('columnheader', { name: '主数据' })).toBeInTheDocument()
  expect(within(table).getByText('系统管理员')).toBeInTheDocument()
  expect(within(table).getByText('未开通')).toBeInTheDocument()
  view.unmount()
  server.use(http.get(`${BASE}/mdm-access`, () => HttpResponse.json({ detail: 'down' }, { status: 502 })))
  render(<MemoryRouter initialEntries={['/accounts']}><Routes><Route element={<Outlet context={context} />}><Route path="/accounts" element={<PortalAccounts />} /></Route></Routes></MemoryRouter>)
  const again = await screen.findByRole('table')
  await waitFor(() => expect(within(again).queryByRole('columnheader', { name: '主数据' })).not.toBeInTheDocument())
})
