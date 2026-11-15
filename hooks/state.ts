// Formatting helpers shared by the hooks and the pane.

export const clip = (s: string, n: number) => {
  const one = (s ?? '').replace(/\s+/g, ' ').trim()
  return one.length > n ? one.slice(0, Math.max(1, n - 1)) + '…' : one
}

export const ago = (at: number) => {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.round(s / 60)}m`
  if (s < 86400) return `${Math.round(s / 3600)}h`
  return `${Math.round(s / 86400)}d`
}

export const shortModel = (m: string) => {
  const x = (m ?? '').toLowerCase()
  if (x === 'session') return "session's model"
  for (const name of ['haiku', 'sonnet', 'opus', 'fable']) {
    if (x.includes(name)) {
      const v = x.match(/(\d+)[-.](\d+)/)
      return name.charAt(0).toUpperCase() + name.slice(1) + (v ? ` ${v[1]}.${v[2]}` : '')
    }
  }
  return m || ''
}

export const folderOf = (cwd: string) => cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd

export const newId = () => Math.random().toString(36).slice(2, 8)
