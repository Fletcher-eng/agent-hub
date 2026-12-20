// Agent Hub scanner: reads every Claude Code session on this machine
// (terminal CLI and the desktop app's Code tab) and prints one JSON summary.
// Transcripts can be 80 MB+, so only the head and tail of each file are read.
// Nothing it reads leaves this computer: the summary goes to stdout only.
// The parsing lives in ../hooks/transcript.ts (Node strips its types).
//
// Usage: node scan.mjs [maxSessions=40] [maxAgeDays=14]
import { promises as fs, openSync, readSync, closeSync, fstatSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  claudeDir,
  clipText as clip,
  desktopSessionsDir,
  firstString,
  isRealPrompt,
  lastActivity,
  parseLines as lines,
  positiveInt,
  textOf,
  toolsUsed,
} from '../hooks/transcript.ts'

const MAX_SESSIONS = positiveInt(process.argv[2], 40)
const MAX_AGE_MS = positiveInt(process.argv[3], 14) * 86400_000
const HEAD = 48 * 1024
const TAIL = 192 * 1024
const ACTIVE_MS = 3 * 60_000
const now = Date.now()
const home = os.homedir()
const configDir = claudeDir(home, process.env, path.sep)
const projectsDir = path.join(configDir, 'projects')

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

// A file that vanished or cannot be read counts as empty, not as a failed scan.
function readRows(file, fromEnd, bytes) {
  try {
    return lines(readSlice(file, fromEnd, bytes))
  } catch {
    return []
  }
}

async function desktopMeta() {
  const map = new Map()
  const root = desktopSessionsDir(process.platform, home, process.env)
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
        for (const id of Array.isArray(idx?.archived) ? idx.archived : []) archived.add(id)
      } catch {}
      for (const f of files) {
        if (!f.startsWith('local_') || !f.endsWith('.json')) continue
        try {
          const j = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'))
          if (!j || typeof j.cliSessionId !== 'string') continue
          map.set(j.cliSessionId, {
            desktopId: j.sessionId,
            title: firstString(j.title),
            model: firstString(j.model),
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
    if (!stat.isFile()) continue
    let meta = {}
    try {
      const parsed = JSON.parse(await fs.readFile(path.join(dir, `agent-${id}.meta.json`), 'utf8'))
      if (parsed && typeof parsed === 'object') meta = parsed
    } catch {}
    const tail = readRows(file, true, 64 * 1024)
    const act = lastActivity(tail)
    const isFinished = meta.finished === true
    out.push({
      id,
      type: firstString(meta.agentType) || 'agent',
      description: clip(meta.description ?? '', 80),
      model: firstString(meta.pickedEffortModel, meta.model, act.model),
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
  const rows = readRows(path.join(configDir, 'history.jsonl'), true, 1024 * 1024)
  const titles = new Map(sessions.map(s => [s.id, s.title]))
  return rows
    .filter(r => typeof r.display === 'string' && /^\/btw\b/i.test(r.display))
    .map(r => ({
      question: clip(r.display.replace(/^\/btw\s*/i, ''), 200),
      at: Number(r.timestamp) || 0,
      project: firstString(r.project),
      sessionId: firstString(r.sessionId),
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
    // A fresh install has no sessions yet: an empty list, not an error.
    process.stdout.write(JSON.stringify({ scannedAt: now, total: 0, sessions: [], btw: [] }))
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
        // A folder that happens to end in .jsonl, or a transcript with nothing in it yet, is no session.
        if (!st.isFile() || st.size === 0) continue
        if (now - st.mtimeMs > MAX_AGE_MS) continue
        files.push({ project: p, file, id: f.slice(0, -6), mtimeMs: st.mtimeMs, size: st.size })
      } catch {}
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs)

  const sessions = []
  for (const s of files.slice(0, MAX_SESSIONS)) {
    // One unreadable session is left out; the rest of the list still shows.
    try {
      const head = readRows(s.file, false, HEAD)
      const tail = readRows(s.file, true, TAIL)
      const first = head.find(isRealPrompt)
      const anyRow = head.find(r => typeof r.cwd === 'string' && r.cwd) ?? tail.find(r => typeof r.cwd === 'string' && r.cwd) ?? {}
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
        title: clip(firstString(meta?.title, summary?.customTitle, summary?.summary, textOf(first?.message?.content)), 70) || 'Untitled',
        cwd: firstString(anyRow.cwd),
        branch: firstString(anyRow.gitBranch),
        model: firstString(meta?.model, act.model),
        lastAt: s.mtimeMs,
        sizeMb: Math.round((s.size / 1048576) * 10) / 10,
        status: idle < ACTIVE_MS ? 'active' : idle < 60 * 60_000 ? 'recent' : 'idle',
        isArchived: meta?.isArchived ?? false,
        lastPrompt: clip(firstString(lastPrompt, textOf(lastUser?.message?.content)), 140),
        doing: act.text,
        doingTool: act.tool ?? '',
        tools: toolsUsed(tail),
        subagents,
      })
    } catch {
      continue
    }
  }
  process.stdout.write(JSON.stringify({ scannedAt: now, total: files.length, sessions, btw: btwQuestions(sessions) }))
}

main().catch(err => {
  process.stdout.write(JSON.stringify({ scannedAt: now, sessions: [], error: String(err?.message ?? err) }))
})
