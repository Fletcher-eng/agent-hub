// Agent Hub token scan: sums the API usage written in every transcript on
// this machine (sessions and subagents) for the last 30 days.
//
// Transcripts can be 80 MB+, so each file's running totals are cached in the
// temp folder by size and mtime, and only the bytes added since the last scan
// are read. The maths lives in ../hooks/tokens.ts (Node strips its types).
//
// Usage: node tokens.mjs [contextLimit=150000]
import { promises as fs, openSync, readSync, closeSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  addUsage,
  costOfFamilies,
  emptyUsage,
  findingsFor,
  foldLines,
  newFileState,
  sumDays,
  tokensOfFamilies,
} from '../hooks/tokens.ts'
import { claudeDir, desktopSessionsDir, positiveInt, projectLabel } from '../hooks/transcript.ts'

const CTX_LIMIT = positiveInt(process.argv[2], 150_000)
const home = os.homedir()
const configDir = claudeDir(home, process.env, path.sep)
const projectsDir = path.join(configDir, 'projects')
const cacheFile = path.join(os.tmpdir(), 'agent-hub-tokens-v1.json')
const now = Date.now()
const DAY = 86400_000
const ACTIVE_MS = 3 * 60_000
const CHUNK = 8 * 1024 * 1024

const dayKey = t => {
  const d = new Date(t)
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
const from30 = dayKey(now - 29 * DAY)

async function desktopTitles() {
  const map = new Map()
  const root = desktopSessionsDir(process.platform, home, process.env)
  const walk = async (dir, depth) => {
    let entries = []
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory() && depth < 2) await walk(p, depth + 1)
      else if (e.name.startsWith('local_') && e.name.endsWith('.json')) {
        try {
          const j = JSON.parse(await fs.readFile(p, 'utf8'))
          if (j && typeof j.cliSessionId === 'string' && typeof j.title === 'string' && j.title) map.set(j.cliSessionId, j.title)
        } catch {}
      }
    }
  }
  await walk(root, 0)
  return map
}

/** Reads `file` from byte `offset` on, in chunks, folding into `entry`. */
function readNew(file, entry, size) {
  const fd = openSync(file, 'r')
  try {
    let pos = entry.offset
    let rest = entry.rest
    while (pos < size) {
      const len = Math.min(CHUNK, size - pos)
      const buf = Buffer.alloc(len)
      readSync(fd, buf, 0, len, pos)
      pos += len
      // Cut at the last newline so a multi-byte character is never split.
      let text = buf.toString('utf8')
      if (pos < size) {
        const cut = buf.lastIndexOf(10)
        if (cut >= 0 && cut < len - 1) {
          text = buf.subarray(0, cut + 1).toString('utf8')
          pos -= len - cut - 1
        }
      }
      const out = foldLines(entry.state, rest + text)
      rest = out.rest
    }
    entry.offset = pos
    entry.rest = rest.length > 2_000_000 ? '' : rest
  } finally {
    closeSync(fd)
  }
}

async function listFiles() {
  const out = []
  let projects = []
  try {
    projects = await fs.readdir(projectsDir)
  } catch {
    return out
  }
  for (const proj of projects) {
    const dir = path.join(projectsDir, proj)
    let entries = []
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (e.isFile() && e.name.endsWith('.jsonl')) {
        out.push({ file: path.join(dir, e.name), proj, id: e.name.slice(0, -6), parent: '' })
      } else if (e.isDirectory()) {
        const sub = path.join(dir, e.name, 'subagents')
        let subs = []
        try {
          subs = await fs.readdir(sub)
        } catch {
          continue
        }
        for (const s of subs) {
          if (s.startsWith('agent-') && s.endsWith('.jsonl')) {
            out.push({ file: path.join(sub, s), proj, id: s.slice(6, -6), parent: e.name })
          }
        }
      }
    }
  }
  return out
}

async function skillNames() {
  try {
    return (await fs.readdir(path.join(configDir, 'skills'), { withFileTypes: true }))
      .filter(e => e.isDirectory() || e.isSymbolicLink())
      .map(e => e.name)
  } catch {
    return []
  }
}

// A cache entry from an older version, or one a crash cut short, is read again from the start.
const isRecord = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
function isUsable(entry) {
  const s = entry?.state
  return (
    isRecord(entry) &&
    Number.isFinite(entry.size) &&
    Number.isFinite(entry.offset) &&
    typeof entry.rest === 'string' &&
    isRecord(s) &&
    isRecord(s.days) &&
    isRecord(s.reads) &&
    isRecord(s.skills)
  )
}

async function main() {
  let cache = {}
  try {
    const stored = JSON.parse(await fs.readFile(cacheFile, 'utf8'))
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) cache = stored
  } catch {}

  const titles = await desktopTitles()
  const files = await listFiles()
  const next = {}
  const days = {}
  const report = []
  const agents = {}
  const skillsUsed = {}

  for (const f of files) {
    let st
    try {
      st = await fs.stat(f.file)
    } catch {
      continue
    }
    if (st.mtimeMs < now - 31 * DAY) continue
    let entry = cache[f.file]
    // A file that shrank was rewritten: start it over.
    if (!isUsable(entry) || entry.size > st.size) {
      entry = { size: 0, mtime: 0, offset: 0, rest: '', state: newFileState() }
    }
    if (entry.size !== st.size || entry.mtime !== st.mtimeMs) {
      try {
        readNew(f.file, entry, st.size)
      } catch {
        continue
      }
      entry.size = st.size
      entry.mtime = st.mtimeMs
    }
    next[f.file] = entry

    const s = entry.state
    for (const [day, byFam] of Object.entries(s.days)) {
      if (day < from30) continue
      const d = (days[day] ??= {})
      for (const [fam, u] of Object.entries(byFam)) {
        d[fam] = addUsage(d[fam] ?? emptyUsage(), u)
      }
    }
    for (const [k, n] of Object.entries(s.skills ?? {})) skillsUsed[k] = (skillsUsed[k] ?? 0) + n

    const by30 = sumDays(s.days, from30)
    const tokens30 = tokensOfFamilies(by30)
    if (tokens30 === 0) continue
    const proj = projectLabel(f.proj)
    const parentTitle = titles.get(f.parent) ?? ''
    const row = {
      id: f.id,
      title: f.parent ? `Subagent in ${parentTitle || f.parent.slice(0, 8)}` : titles.get(f.id) ?? `${proj} · ${f.id.slice(0, 8)}`,
      project: proj,
      model: s.model,
      isSubagent: Boolean(f.parent),
      isActive: now - st.mtimeMs < ACTIVE_MS,
      lastAt: st.mtimeMs,
      tokens30,
      cost30: costOfFamilies(by30),
      cacheReads: s.cacheReads,
      cacheWrites: s.cacheWrites,
      bigOutputs: s.bigOutputs,
      reads: Object.fromEntries(Object.entries(s.reads).sort((a, b) => b[1] - a[1]).slice(0, 5)),
      lastContext: s.lastContext,
    }
    report.push(row)
    if (f.parent && now - st.mtimeMs < 3 * DAY) {
      const all = sumDays(s.days, '0000')
      const usage = Object.values(all).reduce(addUsage, emptyUsage())
      agents[f.id] = { usage, model: s.model }
    }
  }

  // The cache holds file paths and totals, never message text. Owner-only all the same.
  await fs.writeFile(cacheFile, JSON.stringify(next), { mode: 0o600 }).catch(() => {})

  report.sort((a, b) => b.tokens30 - a.tokens30)
  const recent = report.filter(r => !r.isSubagent && now - r.lastAt < 7 * DAY)
  const findings = recent.flatMap(r => findingsFor(r, CTX_LIMIT)).sort((a, b) => b.saving - a.saving).slice(0, 12)
  const skills = await skillNames()
  const unusedSkills = skills.filter(n => !skillsUsed[n]).sort()

  process.stdout.write(
    JSON.stringify({
      scannedAt: now,
      days,
      files: report.slice(0, 40),
      agents,
      findings,
      unusedSkills,
      skillCount: skills.length,
    }),
  )
}

main().catch(err => {
  process.stdout.write(JSON.stringify({ scannedAt: now, days: {}, files: [], agents: {}, findings: [], unusedSkills: [], skillCount: 0, error: String(err?.message ?? err) }))
})
