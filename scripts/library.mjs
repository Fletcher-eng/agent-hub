// Agent Hub library: everything that extends Claude Code on this computer,
// with a link to where each one lives (GitHub first).
//
// Usage: node library.mjs <cwd>
// Prints { at, items: [{ id, kind, name, description, source, isOn, repo, url, install }] }
//
// kinds: plugin, mod, skill, connector, marketplace
//
// It reads names, descriptions and source addresses only. MCP server settings
// are read for the server's name, transport and package name: env values,
// headers, arguments and URL paths or queries are never printed, since they
// can hold keys.
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = os.homedir()
const claude = process.env.CLAUDE_CONFIG_DIR?.trim() || path.join(home, '.claude')
const cwd = process.argv[2] || process.cwd()
const items = []
const seen = new Set()

// Whatever goes wrong, the pane still gets one JSON answer: what was found so far, and why it stopped.
const fail = err => {
  process.stdout.write(JSON.stringify({ at: Date.now(), items, error: String(err?.message ?? err) }))
  process.exit(0)
}
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)

async function readJson(p) {
  try {
    return JSON.parse(await fs.readFile(p, 'utf8'))
  } catch {
    return undefined
  }
}

async function readText(p) {
  try {
    return await fs.readFile(p, 'utf8')
  } catch {
    return undefined
  }
}

async function dirs(p) {
  try {
    return (await fs.readdir(p, { withFileTypes: true })).filter(d => d.isDirectory() || d.isSymbolicLink()).map(d => d.name)
  } catch {
    return []
  }
}

const isRecord = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const record = v => (isRecord(v) ? v : {})
const list = v => (Array.isArray(v) ? v : [])

const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)

/** `owner/repo` from any GitHub address (https, ssh, .git, tree paths). */
export function githubRepo(url) {
  const m = String(url ?? '').match(/github\.com[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?].*)?$/i)
  return m ? `${m[1]}/${m[2]}` : undefined
}

/** A web address safe to show: https only, with no credentials, query or fragment. */
function safeUrl(url) {
  try {
    const u = new URL(String(url))
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined
    return `${u.protocol}//${u.host}${u.pathname.replace(/\.git$/, '')}`
  } catch {
    return undefined
  }
}

function add(item) {
  if (seen.has(item.id)) return
  seen.add(item.id)
  items.push({ description: '', source: '', ...item })
}

// ------------------------------------------------------------ frontmatter

function frontmatter(text) {
  const m = String(text ?? '').match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!m) return {}
  const out = {}
  const lines = m[1].split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([a-zA-Z_-]+):\s*(.*)$/)
    if (!kv) continue
    const [, key, raw] = kv
    let value = raw.trim()
    if (['>', '|', '>-', '|-', ''].includes(value)) {
      const parts = []
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) parts.push(lines[++i].trim())
      value = parts.join(' ')
    }
    out[key] = value.replace(/^["']|["']$/g, '')
  }
  return out
}

// The git remote of the checkout a folder sits in, looking no higher than `stop`.
const remoteCache = new Map()
async function gitRemote(dir, stop) {
  let d = dir
  for (let i = 0; i < 6; i++) {
    if (remoteCache.has(d)) return remoteCache.get(d)
    const cfg = await readText(path.join(d, '.git', 'config'))
    if (cfg) {
      const m = cfg.match(/\[remote "origin"\][^[]*?url\s*=\s*(\S+)/)
      const url = m ? m[1] : undefined
      remoteCache.set(d, url)
      return url
    }
    if (d === stop || path.dirname(d) === d) break
    d = path.dirname(d)
  }
  return undefined
}

// ------------------------------------------------------------ plugins

const settings = record(await readJson(path.join(claude, 'settings.json')))
const enabled = record(settings.enabledPlugins)
const known = record(await readJson(path.join(claude, 'plugins', 'known_marketplaces.json')))
const installed = record((await readJson(path.join(claude, 'plugins', 'installed_plugins.json')))?.plugins)

const catalogs = {}
for (const [name, mk] of Object.entries(known)) {
  const src = record(mk?.source)
  const url = src.url ?? (src.repo ? `https://github.com/${src.repo}` : undefined)
  const repo = githubRepo(url) ?? (src.source === 'github' ? src.repo : undefined)
  add({
    id: `marketplace:${name}`,
    kind: 'marketplace',
    name,
    source: src.source ?? 'marketplace',
    isOn: true,
    repo,
    url: repo ? `https://github.com/${repo}` : safeUrl(url),
    install: repo ? `/plugin marketplace add ${repo}` : undefined,
  })
  const loc = mk?.installLocation
  if (typeof loc === 'string' && loc) catalogs[name] = list((await readJson(path.join(loc, '.claude-plugin', 'marketplace.json')))?.plugins)
}

/** Where a plugin's code lives, from its marketplace entry. */
function entryLink(entry, mkRepo) {
  const s = entry?.source
  if (typeof s === 'string') {
    if (!mkRepo) return {}
    const sub = s.replace(/^\.\/?/, '').replace(/\/$/, '')
    return { repo: mkRepo, url: sub ? `https://github.com/${mkRepo}/tree/HEAD/${sub}` : `https://github.com/${mkRepo}` }
  }
  if (!s) return {}
  if (s.source === 'github' && s.repo) return { repo: s.repo, url: `https://github.com/${s.repo}` }
  const repo = githubRepo(s.url)
  if (!repo) return { url: safeUrl(s.url) }
  if (s.source === 'git-subdir' && s.path) return { repo, url: `https://github.com/${repo}/tree/${s.ref || 'HEAD'}/${s.path}` }
  return { repo, url: `https://github.com/${repo}` }
}

const pluginDirs = []
for (const [id, raw] of Object.entries(installed)) {
  const entry = record(Array.isArray(raw) ? raw[0] : raw)
  if (typeof entry.installPath !== 'string') entry.installPath = undefined
  const [name, mk] = id.split('@')
  const manifest = entry?.installPath ? await readJson(path.join(entry.installPath, '.claude-plugin', 'plugin.json')) : undefined
  const catEntry = (catalogs[mk] ?? []).find(p => p?.name === name)
  const mkRepo = items.find(i => i.id === `marketplace:${mk}`)?.repo
  const repoField = typeof manifest?.repository === 'string' ? manifest.repository : manifest?.repository?.url
  const fromEntry = entryLink(catEntry, mkRepo)
  const repo = githubRepo(repoField) ?? fromEntry.repo
  const hooks = entry?.installPath ? await readJson(path.join(entry.installPath, 'hooks', 'hooks.json')) : undefined
  add({
    id: `plugin:${id}`,
    kind: Array.isArray(hooks?.modules) ? 'mod' : 'plugin',
    name,
    description: oneLine(manifest?.description ?? catEntry?.description),
    source: mk ?? 'local',
    isOn: enabled[id] === true,
    repo,
    url: fromEntry.url ?? (repo ? `https://github.com/${repo}` : safeUrl(manifest?.homepage ?? catEntry?.homepage)),
    homepage: safeUrl(manifest?.homepage ?? catEntry?.homepage),
    install: `/plugin install ${id}`,
  })
  if (entry?.installPath) pluginDirs.push({ dir: entry.installPath, name, repo, mk })
}

// ------------------------------------------------------------ mods (dev folders)

const modRoots = [path.join(claude, 'dev-mods')]
const extra = (process.env.CLAUDE_CODE_PLUGIN_DIRS ?? '').split(path.delimiter).filter(Boolean)
const modDirs = []
for (const root of modRoots) for (const s of await dirs(root)) for (const m of await dirs(path.join(root, s))) modDirs.push(path.join(root, s, m))
for (const d of extra) modDirs.push(d)

const newest = new Map()
for (const dir of modDirs) {
  const manifest = await readJson(path.join(dir, '.claude-plugin', 'plugin.json'))
  if (!isRecord(manifest) || typeof manifest.name !== 'string' || !manifest.name) continue
  const stat = await fs.stat(dir).catch(() => undefined)
  const prev = newest.get(manifest.name)
  if (!prev || (stat?.mtimeMs ?? 0) > prev.mtime) newest.set(manifest.name, { dir, manifest, mtime: stat?.mtimeMs ?? 0 })
}
for (const { dir, manifest } of newest.values()) {
  const repoField = typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url
  const repo = githubRepo(repoField) ?? githubRepo(await gitRemote(dir, dir))
  add({
    id: `mod:${manifest.name}`,
    kind: 'mod',
    name: manifest.name,
    description: oneLine(manifest.description),
    source: 'dev folder',
    isOn: true,
    repo,
    url: repo ? `https://github.com/${repo}` : safeUrl(manifest.homepage),
    path: dir,
  })
}

// ------------------------------------------------------------ skills

async function skillsIn(root, source, inherit) {
  for (const name of await dirs(root)) {
    const dir = path.join(root, name)
    const text = await readText(path.join(dir, 'SKILL.md'))
    if (!text) continue
    const fm = frontmatter(text)
    const link = fm.repository || fm.repo || fm.source || fm.homepage || fm.url
    const repo = githubRepo(link) ?? githubRepo(await gitRemote(dir, root)) ?? inherit?.repo
    add({
      id: `skill:${source}:${fm.name || name}`,
      kind: 'skill',
      name: fm.name || name,
      description: oneLine(fm.description),
      source,
      isOn: source !== 'archived',
      repo,
      url: repo ? `https://github.com/${repo}` : safeUrl(link),
      install: source === 'archived' ? `mv ~/claude-skills-archive/${name} ~/.claude/skills/` : undefined,
      folder: name,
    })
  }
}

await skillsIn(path.join(claude, 'skills'), 'installed')
await skillsIn(path.join(cwd, '.claude', 'skills'), 'project')
for (const p of pluginDirs) await skillsIn(path.join(p.dir, 'skills'), `plugin ${p.name}`, p)
await skillsIn(path.join(home, 'claude-skills-archive'), 'archived')

// ------------------------------------------------------------ connectors (MCP servers)

// Words a package runner takes before the package name.
const RUNNER_WORDS = new Set(['exec', 'dlx', 'x', 'run', 'tool', 'create'])
// Options known to take no value, so the argument after them can be the package.
const BARE_FLAGS = new Set(['-y', '--yes', '-q', '--quiet', '--silent', '--offline', '--prefer-offline', '--no-install', '--'])

/**
 * The package a stdio server runs, with a link to its registry page. Only the
 * first plain argument is ever read as a name, and only when nothing but
 * value-free options come before it: the argument after any other option may
 * be a key, so then the command alone is shown.
 */
function packageOf(server) {
  const cmd = path.basename(String(server.command ?? '')).replace(/\.(cmd|exe|bat)$/i, '').toLowerCase()
  const args = Array.isArray(server.args) ? server.args.map(String) : []
  const gh = args.map(githubRepo).find(Boolean)
  if (gh) return { repo: gh, url: `https://github.com/${gh}` }
  const isNode = cmd === 'npx' || cmd === 'bunx' || cmd === 'pnpm' || cmd === 'npm' || cmd === 'yarn'
  const isPython = cmd === 'uvx' || cmd === 'pipx' || cmd === 'uv'
  if (!isNode && !isPython) return { label: cmd }
  let pkg
  for (const a of args) {
    if (BARE_FLAGS.has(a) || RUNNER_WORDS.has(a) || /^--[\w-]+=/.test(a)) continue
    if (!a.startsWith('-')) pkg = a
    break
  }
  if (!pkg || !/^(@[\w.-]+\/)?[\w.-]+(@[\w.^~-]+)?$/.test(pkg)) return { label: cmd }
  const bare = pkg.replace(/(.)@[\w.^~-]+$/, '$1')
  if (isNode) return { label: bare, url: `https://www.npmjs.com/package/${bare}` }
  return { label: bare, url: `https://pypi.org/project/${bare}/` }
}

function addServer(name, server, source) {
  if (!server || typeof server !== 'object') return
  const transport = oneLine(typeof server.type === 'string' ? server.type : server.command ? 'stdio' : server.url ? 'http' : '?').slice(0, 20)
  let url
  let repo
  let detail = transport
  if (server.url) {
    try {
      url = `https://${new URL(server.url).host}`
      detail = `${transport} · ${new URL(server.url).host}`
    } catch {}
  } else {
    const p = packageOf(server)
    url = p.url
    repo = p.repo
    if (p.label) detail = `${transport} · ${p.label}`
  }
  add({ id: `connector:${source}:${name}`, kind: 'connector', name, description: detail, source, isOn: true, repo, url })
}

const claudeJson = record((await readJson(path.join(home, '.claude.json'))) ?? (await readJson(path.join(claude, '.claude.json'))))
for (const [n, s] of Object.entries(record(claudeJson.mcpServers))) addServer(n, s, 'user')
// Claude Code keys projects by path; on Windows the slashes may point either way.
const projects = record(claudeJson.projects)
const proj = projects[cwd] ?? projects[cwd.replace(/\\/g, '/')] ?? projects[cwd.replace(/\//g, '\\')]
for (const [n, s] of Object.entries(record(proj?.mcpServers))) addServer(n, s, 'project')
for (const [n, s] of Object.entries(record((await readJson(path.join(cwd, '.mcp.json')))?.mcpServers))) addServer(n, s, '.mcp.json')
for (const p of pluginDirs) {
  const mcp = await readJson(path.join(p.dir, '.mcp.json'))
  for (const [n, s] of Object.entries(record(mcp?.mcpServers ?? mcp))) {
    if (s && typeof s === 'object' && (s.command || s.url)) addServer(n, s, `plugin ${p.name}`)
  }
}

process.stdout.write(JSON.stringify({ at: Date.now(), items }))
