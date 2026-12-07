import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useDataStore } from '../../store/data'
import { ProjectMDMLink, clearProjectMDMLaunchCache } from './ProjectMDMLink'

const getProjectMDMLaunchUrl = vi.fn<(id: string) => Promise<string>>()

vi.mock('../../api/projects', () => ({
  getProjectMDMLaunchUrl: (id: string) => getProjectMDMLaunchUrl(id),
}))

describe('ProjectMDMLink 主数据项目深链跳转', () => {
  afterEach(() => {
    cleanup()
    clearProjectMDMLaunchCache()
    getProjectMDMLaunchUrl.mockReset()
    useDataStore.setState({ mode: 'mock' })
    vi.restoreAllMocks()
  })

  it('在线模式下同一项目共享一次 mdm-launch 请求并解析到主数据项目深链', async () => {
    useDataStore.setState({ mode: 'api' })
    getProjectMDMLaunchUrl.mockResolvedValue('https://www.openlims.ai/mdm/pm-projects/pu-mvixlog0-fcfnm')

    render(
      <div>
        <ProjectMDMLink projectId="pu-mvixlog0-fcfnm">主数据详情</ProjectMDMLink>
        <ProjectMDMLink projectId="pu-mvixlog0-fcfnm">前往主数据管理</ProjectMDMLink>
      </div>,
    )

    await waitFor(() => {
      expect(screen.getByRole('link', { name: '主数据详情' })).toHaveAttribute(
        'href',
        'https://www.openlims.ai/mdm/pm-projects/pu-mvixlog0-fcfnm',
      )
      expect(screen.getByRole('link', { name: '前往主数据管理' })).toHaveAttribute(
        'href',
        'https://www.openlims.ai/mdm/pm-projects/pu-mvixlog0-fcfnm',
      )
    })
    expect(screen.getByRole('link', { name: '主数据详情' })).toHaveAttribute('target', '_blank')
    expect(getProjectMDMLaunchUrl).toHaveBeenCalledTimes(1)
  })

  it('深链请求尚未返回时立即点击，也会同步打开新标签并导航至解析后的主数据项目页', async () => {
    useDataStore.setState({ mode: 'api' })
    let resolveUrl!: (url: string) => void
    getProjectMDMLaunchUrl.mockReturnValue(
      new Promise<string>((resolve) => { resolveUrl = resolve }),
    )
    const replace = vi.fn()
    const popup = { opener: window as unknown, location: { replace } }
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)

    render(<ProjectMDMLink projectId="pu-ms7j1g49-m3k8x">主数据详情</ProjectMDMLink>)
    fireEvent.click(screen.getByRole('link', { name: '主数据详情' }))

    expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank')
    expect(popup.opener).toBeNull()

    resolveUrl('https://www.openlims.ai/mdm/pm-projects/pu-ms7j1g49-m3k8x')
    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith('https://www.openlims.ai/mdm/pm-projects/pu-ms7j1g49-m3k8x')
    })
  })
})
