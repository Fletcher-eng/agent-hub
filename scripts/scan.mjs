// Agent Hub scanner: reads every Claude Code session on this machine
// (terminal CLI and the desktop app's Code tab) and prints one JSON summary.
// Transcripts can be 80 MB+, so only the head and tail of each file are read.
//
// Usage: node scan.mjs [maxSessions=40] [maxAgeDays=14]
import { promises as fs, openSync, readSync, closeSync, fstatSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const MAX_SESSIONS = Number(process.argv[2] ?? 40)
const MAX_AGE_MS = Number(process.argv[3] ?? 14) * 86400_000
const HEAD = 48 * 1024
const TAIL = 192 * 1024
const ACTIVE_MS = 3 * 60_000
const now = Date.now()
const home = os.homedir()
const projectsDir = path.join(home, '.claude', 'projects')

function readSlice(file, fromEnd, bytes) {
  const fd = openSync(file, 'r')
  try {
    const size = fstatSync(fd).size
    const len = Math.min(bytes, size)
    const start = fromEnd ? size - len : 0
    const buf = Buffer.alloc(len)
    readSync(fd, buf, 0, len, start)
    let text = buf.toString('utf8')
    // drop the partial first line of a tail read
    if (fromEnd && start > 0) text = text.slice(text.indexOf('\n') + 1)
    return text
  } finally {
    closeSync(fd)
  }
}

function lines(text) {
  const out = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      out.push(JSON.parse(line))
    } catch {
      // a cut line at the end of a head read
    }
  }
  return out
}

const clip = (s, n = 140) => {
  if (typeof s !== 'string') return ''
  const one = s.replace(/<\/?[a-zA-Z_-]+[^>]{0,80}>/g, ' ').replace(/\s+/g, ' ').trim()
  return one.length > n ? one.slice(0, n - 1) + '…' : one
}

function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(b => b && b.type === 'text' && typeof b.text === 'string')
    .map(b => b.text)
    .join(' ')
}

function isRealPrompt(row) {
  if (row.type !== 'user' || row.isMeta) return false
  const c = row.message?.content
  if (Array.isArray(c) && c.some(b => b?.type === 'tool_result')) return false
  const t = textOf(c)
  return t && !t.startsWith('<') && !t.startsWith('Caveat:')
}

function describeTool(block) {
  const i = block.input ?? {}
  const arg =
    i.description ?? i.file_path ?? i.command ?? i.pattern ?? i.query ?? i.url ?? i.prompt ?? ''
  const name = String(block.name ?? 'tool').replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '')
  return clip(`${name}${arg ? ': ' + arg : ''}`, 120)
}

// The tool name as the pane reads it: mcp__server__tool, or Bash:<first word>.
function toolKey(block) {
  const name = String(block.name ?? '')
  if (name === 'Bash' || name === 'PowerShell') {
    const cmd = String(block.input?.command ?? '').trim()
    return `${name}:${cmd.split(/s+/)[0] ?? ''}`
  }
  return name
}

// Distinct MCP tools and service-like commands the rows used, newest first.
function toolsUsed(rows) {
  const out = []
  for (let k = rows.length - 1; k >= 0 && out.length < 40; k--) {
    const content = rows[k].message?.content
    if (rows[k].type !== 'assistant' || !Array.isArray(content)) continue
    for (const b of content) {
      if (b?.type !== 'tool_use') continue
      const key = toolKey(b)
      if (!key.startsWith('mcp__') && !/^(Bash|PowerShell):(gh|obsidian|obsidian-cli|qmd|firebase)$/.test(key)) continue
      if (!out.includes(key)) out.push(key)
    }
  }
  return out
}

// What the transcript's tail says the session is doing now.
function lastActivity(rows) {
  for (let k = rows.length - 1; k >= 0; k--) {
    const r = rows[k]
    if (r.type !== 'assistant') continue
    const content = r.message?.content
    if (!Array.isArray(content)) continue
    const tool = [...content].reverse().find(b => b?.type === 'tool_use')
    if (tool) return { kind: 'tool', text: describeTool(tool), tool: toolKey(tool), model: r.message?.model }
    const t = textOf(content)
    if (t) return { kind: 'text', text: clip(t, 160), model: r.message?.model }
  }
  return { kind: 'none', text: '' }
}

async function desktopMeta() {
  const map = new Map()
  const root = path.join(process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'Claude', 'claude-code-sessions')
  let accounts = []
  try {
    accounts = await fs.readdir(root)
  } catch {
    return map
  }
  for (const a of accounts) {
    let orgs = []
    try {
      orgs = await fs.readdir(path.join(root, a))
    } catch {
      continue
    }
    for (const o of orgs) {
      const dir = path.join(root, a, o)
      let files = []
      try {
        files = await fs.readdir(dir)
      } catch {
        continue
      }
      const archived = new Set()
      try {
        const idx = JSON.parse(await fs.readFile(path.join(dir, 'archived-sessions.idx'), 'utf8'))
        for (const id of idx.archived ?? []) archived.add(id)
      } catch {}
      for (const f of files) {
        if (!f.startsWith('local_') || !f.endsWith('.json')) continue
        try {
          const j = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'))
          if (!j.cliSessionId) continue
          map.set(j.cliSessionId, {
            desktopId: j.sessionId,
            title: j.title,
            model: j.model,
            effort: j.effort,
            isArchived: Boolean(j.isArchived || archived.has(j.sessionId)),
          })
        } catch {}
      }
    }
  }
  return map
}

async function subagentsOf(sessionDir) {
  const dir = path.join(sessionDir, 'subagents')
  let files = []
  try {
    files = await fs.readdir(dir)
  } catch {
    return []
  }
  const out = []
  for (const f of files) {
    if (!f.endsWith('.jsonl')) continue
    const id = f.replace(/^agent-/, '').replace(/\.jsonl$/, '')
    const file = path.join(dir, f)
    let stat
    try {
      stat = await fs.stat(file)
    } catch {
      continue
    }
    let meta = {}
    try {
      meta = JSON.parse(await fs.readFile(path.join(dir, `agent-${id}.meta.json`), 'utf8'))
    } catch {}
    const tail = lines(readSlice(file, true, 64 * 1024))
    const act = lastActivity(tail)
    const isFinished = meta.finished === true
    out.push({
      id,
      type: meta.agentType ?? 'agent',
      description: clip(meta.description ?? '', 80),
      model: meta.pickedEffortModel ?? meta.model ?? act.model ?? '',
      lastAt: stat.mtimeMs,
      status: isFinished ? 'done' : now - stat.mtimeMs < ACTIVE_MS ? 'working' : 'stopped',
      doing: act.text,
      doingTool: act.tool ?? '',
      tools: toolsUsed(tail),
    })
  }
  return out.sort((a, b) => b.lastAt - a.lastAt).slice(0, 12)
}

// /btw side questions: Claude Code keeps no answers for them, but every typed
// prompt (a /btw included) is logged in ~/.claude/history.jsonl.
function btwQuestions(sessions) {
  const file = path.join(home, '.claude', 'history.jsonl')
  let rows = []
  try {
    rows = lines(readSlice(file, true, 1024 * 1024))
  } catch {
    return []
  }
  const titles = new Map(sessions.map(s => [s.id, s.title]))
  return rows
    .filter(r => typeof r.display === 'string' && /^\/btw\b/i.test(r.display))
    .map(r => ({
      question: clip(r.display.replace(/^\/btw\s*/i, ''), 200),
      at: Number(r.timestamp) || 0,
      project: r.project ?? '',
      sessionId: r.sessionId ?? '',
      sessionTitle: titles.get(r.sessionId) ?? '',
    }))
    .sort((a, b) => b.at - a.at)
    .slice(0, 40)
}

async function main() {
  const desk = await desktopMeta()
  let projects = []
  try {
    projects = await fs.readdir(projectsDir)
  } catch {
    process.stdout.write(JSON.stringify({ scannedAt: now, sessions: [], error: 'no projects folder' }))
    return
  }
  const files = []
  for (const p of projects) {
    let entries = []
    try {
      entries = await fs.readdir(path.join(projectsDir, p))
    } catch {
      continue
    }
    for (const f of entries) {
      if (!f.endsWith('.jsonl')) continue
      const file = path.join(projectsDir, p, f)
      try {
        const st = await fs.stat(file)
        if (now - st.mtimeMs > MAX_AGE_MS) continue
        files.push({ project: p, file, id: f.slice(0, -6), mtimeMs: st.mtimeMs, size: st.size })
      } catch {}
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs)

  const sessions = []
  for (const s of files.slice(0, MAX_SESSIONS)) {
    const head = lines(readSlice(s.file, false, HEAD))
    const tail = lines(readSlice(s.file, true, TAIL))
    const first = head.find(isRealPrompt)
    const anyRow = head.find(r => r.cwd) ?? tail.find(r => r.cwd) ?? {}
    const lastPrompt = [...tail].reverse().find(r => r.type === 'last-prompt')?.lastPrompt
    const lastUser = [...tail].reverse().find(isRealPrompt)
    const summary = [...tail].reverse().find(r => r.type === 'summary' || r.type === 'custom-title')
    const meta = desk.get(s.id)
    const act = lastActivity(tail)
    const entry = anyRow.entrypoint ?? head.find(r => r.entrypoint)?.entrypoint ?? ''
    const source = meta || entry === 'claude-desktop' ? 'desktop' : entry === 'sdk-ts' || entry === 'sdk-py' ? 'sdk' : 'terminal'
    const subagents = await subagentsOf(path.join(projectsDir, s.project, s.id))
    const idle = now - s.mtimeMs
    sessions.push({
      id: s.id,
      source,
      title: clip(meta?.title ?? summary?.customTitle ?? summary?.summary ?? textOf(first?.message?.content) ?? 'Untitled', 70) || 'Untitled',
      cwd: anyRow.cwd ?? '',
      branch: anyRow.gitBranch ?? '',
      model: meta?.model ?? act.model ?? '',
      lastAt: s.mtimeMs,
      sizeMb: Math.round((s.size / 1048576) * 10) / 10,
      status: idle < ACTIVE_MS ? 'active' : idle < 60 * 60_000 ? 'recent' : 'idle',
      isArchived: meta?.isArchived ?? false,
      lastPrompt: clip(lastPrompt ?? textOf(lastUser?.message?.content) ?? '', 140),
      doing: act.text,
      doingTool: act.tool ?? '',
      tools: toolsUsed(tail),
      subagents,
    })
  }
  process.stdout.write(JSON.stringify({ scannedAt: now, total: files.length, sessions, btw: btwQuestions(sessions) }))
}

main().catch(err => {
  process.stdout.write(JSON.stringify({ scannedAt: now, sessions: [], error: String(err?.message ?? err) }))
})
