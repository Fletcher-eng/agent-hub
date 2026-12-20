// Formatting helpers shared by the hooks and the pane.

import type { HubScan, HubSession, HubSubagent } from '../types'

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

// ---------------------------------------------------------------- script answers

/** What a finished script run hands back: the fields of `$.process.run` this mod reads. */
export type ScriptRun = { stdout?: string; stderr?: string; exitCode?: number | null }

/**
 * Why a scanner script gave no JSON, in words a person can act on. The
 * scripts print JSON even when they fail, so an empty or broken answer means
 * Node itself could not run them.
 */
export function scriptFailure(run: ScriptRun): string {
  const err = String(run.stderr ?? '')
  if (/ERR_UNKNOWN_FILE_EXTENSION|Unknown file extension "\.ts"|ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING|--experimental-strip-types/.test(err)) {
    return 'this needs Node.js 22.18 or newer (run `node --version` to check)'
  }
  if (/ENOENT|not recognized|command not found|No such file/i.test(err)) {
    return 'Node.js was not found on PATH'
  }
  const line = err
    .split('\n')
    .map(l => l.trim())
    .find(l => /error/i.test(l)) ?? err.trim().split('\n')[0] ?? ''
  if (line) return clip(line, 140)
  return typeof run.exitCode === 'number' && run.exitCode !== 0 ? `the script stopped with exit code ${run.exitCode}` : 'the script printed nothing'
}

/** A script's stdout as JSON. Throws with a readable reason when there is none. */
export function scriptJson(run: ScriptRun): unknown {
  const out = String(run.stdout ?? '').trim()
  if (!out) throw new Error(scriptFailure(run))
  try {
    return JSON.parse(out)
  } catch {
    throw new Error(scriptFailure(run))
  }
}

const text = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback)
const count = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

/**
 * The session scan read safely: whatever the script printed, the pane gets
 * sessions it can draw. Throws when there is no list of sessions at all.
 */
export function cleanScan(raw: unknown, now = Date.now()): HubScan {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  if (!Array.isArray(r.sessions)) throw new Error(text(r.error) || 'the scan printed no list')
  const sessions = (r.sessions as unknown[])
    .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === 'object' && typeof (s as { id?: unknown }).id === 'string')
    .map(s => {
      const status = s.status === 'active' || s.status === 'recent' ? s.status : 'idle'
      const source = s.source === 'desktop' || s.source === 'sdk' ? s.source : 'terminal'
      const subagents = (Array.isArray(s.subagents) ? (s.subagents as unknown[]) : [])
        .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === 'object')
        .map((a): HubSubagent => ({
          id: text(a.id),
          type: text(a.type, 'agent'),
          description: text(a.description),
          model: text(a.model),
          lastAt: count(a.lastAt),
          status: a.status === 'working' || a.status === 'done' ? a.status : 'stopped',
          doing: text(a.doing),
          doingTool: text(a.doingTool),
          tools: Array.isArray(a.tools) ? a.tools.filter((t): t is string => typeof t === 'string') : [],
        }))
      return {
        id: s.id as string,
        source,
        title: text(s.title) || 'Untitled',
        cwd: text(s.cwd),
        branch: text(s.branch),
        model: text(s.model),
        lastAt: count(s.lastAt),
        sizeMb: count(s.sizeMb),
        status,
        isArchived: s.isArchived === true,
        lastPrompt: text(s.lastPrompt),
        doing: text(s.doing),
        doingTool: text(s.doingTool),
        tools: Array.isArray(s.tools) ? s.tools.filter((t): t is string => typeof t === 'string') : [],
        subagents,
      } satisfies HubSession
    })
  const btw = (Array.isArray(r.btw) ? (r.btw as unknown[]) : [])
    .filter((b): b is Record<string, unknown> => Boolean(b) && typeof b === 'object' && typeof (b as { question?: unknown }).question === 'string')
    .map(b => ({
      question: b.question as string,
      answer: typeof b.answer === 'string' ? b.answer : undefined,
      at: count(b.at),
      project: text(b.project),
      sessionId: text(b.sessionId),
      sessionTitle: text(b.sessionTitle),
    }))
  const out: HubScan = { scannedAt: count(r.scannedAt, now), total: count(r.total, sessions.length), sessions, btw }
  if (typeof r.error === 'string' && r.error) out.error = r.error
  return out
}
