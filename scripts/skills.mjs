// Agent Hub skill database: indexes every skill on this machine (installed,
// project, plugin and archived) and ranks them against a task.
//
// Usage: node skills.mjs <cwd> [query...]
//   no query: prints { count, bySource }
//   query:    prints { count, matches: [{ name, description, source, score, why }] }
// The index is cached for an hour in the system temp folder.
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = os.homedir()
const claude = process.env.CLAUDE_CONFIG_DIR?.trim() || path.join(home, '.claude')
const cwd = process.argv[2] || process.cwd()
const query = process.argv.slice(3).join(' ').trim()
const CACHE = path.join(os.tmpdir(), 'agent-hub-skills.json')
const CACHE_MS = 60 * 60_000

async function exists(p) {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

// The name and description from a SKILL.md's frontmatter, including the
// folded (>) and literal (|) block forms.
function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!m) return {}
  const lines = m[1].split(/\r?\n/)
  const out = {}
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([a-zA-Z_-]+):\s*(.*)$/)
    if (!kv) continue
    const [, key, raw] = kv
    if (key !== 'name' && key !== 'description') continue
    let value = raw.trim()
    if (value === '>' || value === '|' || value === '>-' || value === '|-' || value === '') {
      const parts = []
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) parts.push(lines[++i].trim())
      value = parts.join(' ')
    }
    out[key] = value.replace(/^['"]|['"]$/g, '')
  }
  return out
}

async function skillsIn(root, source, depth = 1) {
  const found = []
  async function walk(dir, d) {
    let entries = []
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue
      const sub = path.join(dir, e.name)
      const file = path.join(sub, 'SKILL.md')
      if (await exists(file)) {
        try {
          const fm = frontmatter((await fs.readFile(file, 'utf8')).slice(0, 8000))
          found.push({
            name: fm.name || e.name,
            folder: e.name,
            description: (fm.description || '').slice(0, 400),
            source,
            path: sub,
          })
        } catch {}
      } else if (d > 1) {
        await walk(sub, d - 1)
      }
    }
  }
  await walk(root, depth)
  return found
}

async function buildIndex() {
  const groups = await Promise.all([
    skillsIn(path.join(claude, 'skills'), 'installed'),
    skillsIn(path.join(cwd, '.claude', 'skills'), 'project'),
    skillsIn(path.join(claude, 'plugins', 'cache'), 'plugin', 6),
    skillsIn(path.join(home, 'claude-skills-archive'), 'archived'),
  ])
  const seen = new Set()
  const all = []
  // Earlier groups win a name clash: an installed copy beats an archived one.
  for (const s of groups.flat()) {
    const key = s.name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    all.push(s)
  }
  return all
}

async function index() {
  try {
    const st = await fs.stat(CACHE)
    if (Date.now() - st.mtimeMs < CACHE_MS) {
      const cached = JSON.parse(await fs.readFile(CACHE, 'utf8'))
      if (cached?.cwd === cwd && Array.isArray(cached.skills)) return cached.skills
    }
  } catch {}
  const skills = await buildIndex()
  await fs.writeFile(CACHE, JSON.stringify({ cwd, skills })).catch(() => {})
  return skills
}

const STOP = new Set(
  'the and for with that this from into your you are use when what how can make need want some about please just also will would should could have has then than them they its our out all any not but get got one two new add help using used like more most very really thing things stuff way want build create make'.split(
    ' ',
  ),
)

const stem = w => w.replace(/(ings|ing|ers|er|ed|es|s)$/, '')

function rawWords(text) {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9+#.-]{1,}/g) || [])
    .map(w => w.replace(/[.-]+$/, ''))
    .filter(w => w.length > 2 && !STOP.has(w))
}

// Each word as written and as its stem; an exact match counts in full and a
// shared stem alone for half, so "landing" finds "landing-report" before
// "land-and-deploy".
function terms(text) {
  const raw = new Set(rawWords(text))
  return { raw, stems: new Set([...raw].map(stem)) }
}

function rank(skills, q) {
  const docs = skills.map(s => ({
    s,
    name: terms(s.name.replace(/[-_:]/g, ' ')),
    desc: terms(s.description),
  }))
  const df = new Map()
  for (const d of docs) {
    for (const w of new Set([...d.name.stems, ...d.desc.stems])) df.set(w, (df.get(w) || 0) + 1)
  }
  const n = docs.length
  const qWords = [...new Set(rawWords(q))]
  const scored = []
  for (const d of docs) {
    let score = 0
    const why = []
    for (const w of qWords) {
      const st = stem(w)
      const idf = Math.log(1 + n / (1 + (df.get(st) || 0)))
      const hit = d.name.raw.has(w)
        ? 3
        : d.name.stems.has(st)
          ? 1.5
          : d.desc.raw.has(w)
            ? 1
            : d.desc.stems.has(st)
              ? 0.5
              : 0
      if (hit > 0) {
        score += hit * idf
        why.push(w)
      }
    }
    if (score > 0) {
      if (d.s.source === 'archived') score *= 0.85
      scored.push({
        name: d.s.name,
        description: d.s.description.slice(0, 180),
        source: d.s.source,
        folder: d.s.folder,
        score: Math.round(score * 10) / 10,
        why: why.slice(0, 5),
      })
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, 30)
}

// With AGENT_HUB_EMBED set ({provider, baseUrl, model}), a local embedding
// model ranks skills by meaning too. Any failure falls back to keywords.
async function semantic(skills, q, keyword) {
  let cfg = null
  try {
    cfg = process.env.AGENT_HUB_EMBED ? JSON.parse(process.env.AGENT_HUB_EMBED) : null
  } catch {
    // a broken setting means keywords only
  }
  if (!cfg?.model) return keyword.slice(0, 10)
  try {
    const { skills: rankByMeaning } = await import('./local-ai.mjs')
    const { blendSkillScores } = await import('../hooks/local.ts')
    const list = skills.map(s => ({ name: s.name, text: `${s.name.replace(/[-_:]/g, ' ')}: ${s.description}`, mtime: s.description.length }))
    const { scores } = await rankByMeaning({ ...cfg, query: q, skills: list })
    const byName = new Map(skills.map(s => [s.name, s]))
    const kw = new Map(keyword.map(k => [k.name, k]))
    return blendSkillScores(keyword, scores)
      .slice(0, 10)
      .map(b => {
        const k = kw.get(b.name)
        const s = byName.get(b.name)
        return {
          name: b.name,
          description: (s?.description ?? '').slice(0, 180),
          source: s?.source ?? 'installed',
          folder: s?.folder ?? b.name,
          score: Math.round(b.score * 100) / 10,
          why: k?.why ?? [],
          byMeaning: b.byMeaning,
        }
      })
  } catch (err) {
    process.stderr.write(`semantic ranking off: ${err?.message ?? err}
`)
    return keyword.slice(0, 10)
  }
}

async function main() {
  const skills = await index()
  const bySource = {}
  for (const s of skills) bySource[s.source] = (bySource[s.source] || 0) + 1
  if (!query) {
    process.stdout.write(JSON.stringify({ count: skills.length, bySource }))
    return
  }
  process.stdout.write(JSON.stringify({ count: skills.length, bySource, query, matches: await semantic(skills, query, rank(skills, query)) }))
}

main().catch(err => process.stdout.write(JSON.stringify({ count: 0, matches: [], error: String(err?.message ?? err) })))
