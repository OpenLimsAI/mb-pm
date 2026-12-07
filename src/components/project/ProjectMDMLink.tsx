import { useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { getProjectMDMLaunchUrl } from '../../api/projects'
import { mdmLaunchUrl } from '../../lib/site'
import { useDataStore } from '../../store/data'

const launchCache = new Map<string, Promise<string>>()

export function clearProjectMDMLaunchCache() {
  launchCache.clear()
}

function fetchProjectMDMLaunchUrl(projectId: string): Promise<string> {
  const cached = launchCache.get(projectId)
  if (cached) return cached
  const request = getProjectMDMLaunchUrl(projectId).catch((error) => {
    launchCache.delete(projectId)
    throw error
  })
  launchCache.set(projectId, request)
  return request
}

export function ProjectMDMLink({
  projectId,
  className,
  title,
  children,
}: {
  projectId: string
  className?: string
  title?: string
  children: ReactNode
}) {
  const online = useDataStore((s) => s.mode) === 'api'
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setResolvedUrl(null)
    setFailed(false)
    if (!online || !projectId) return
    let active = true
    fetchProjectMDMLaunchUrl(projectId)
      .then((url) => { if (active) setResolvedUrl(url) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [online, projectId])

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!online || resolvedUrl || failed || !projectId) return
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    const popup = window.open('about:blank', '_blank')
    if (popup) popup.opener = null
    void fetchProjectMDMLaunchUrl(projectId)
      .then((url) => {
        setResolvedUrl(url)
        if (popup) popup.location.replace(url)
        else window.location.assign(url)
      })
      .catch(() => {
        setFailed(true)
        if (popup) popup.location.replace(mdmLaunchUrl)
        else window.location.assign(mdmLaunchUrl)
      })
  }

  return (
    <a
      href={resolvedUrl ?? mdmLaunchUrl}
      target="_blank"
      rel="noopener noreferrer"
      onClick={handleClick}
      className={className}
      title={title}
    >
      {children}
    </a>
  )
}
