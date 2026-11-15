import type { ThemeKey } from 'claude-code'

import type { HubGhResult, HubLibConfig, HubLibItem, HubLibKind, HubTab } from '../types'
import { servicesOf } from './services'

/** How each kind of entry is labelled and marked. Theme keys only. */
export const KIND_INFO: Record<HubLibKind, { label: string; plural: string; glyph: string; color: ThemeKey }> = {
  plugin: { label: 'Plugin', plural: 'Plugins', glyph: '⊞', color: 'suggestion' },
  mod: { label: 'Mod', plural: 'Mods', glyph: '⊛', color: 'claude' },
  skill: { label: 'Skill', plural: 'Skills', glyph: '/', color: 'merged' },
  connector: { label: 'Connector', plural: 'Connectors', glyph: '⇌', color: 'ide' },
  marketplace: { label: 'Marketplace', plural: 'Marketplaces', glyph: '⌂', color: 'warning' },
  link: { label: 'Link', plural: 'Your links', glyph: '↗', color: 'suggestion' },
}

/** The order groups appear in. */
export const KIND_ORDER: HubLibKind[] = ['link', 'plugin', 'mod', 'connector', 'marketplace', 'skill']

export const ALL_TABS: { id: HubTab; label: string }[] = [
  { id: 'sessions', label: 'Sessions' },
  { id: 'agents', label: 'Agents' },
  { id: 'links', label: 'Links' },
  { id: 'router', label: 'Router' },
  { id: 'skills', label: 'Skills' },
  { id: 'btw', label: 'Btw' },
  { id: 'tokens', label: 'Tokens' },
  { id: 'style', label: 'Style' },
  { id: 'library', label: 'Library' },
]

export const PER_GROUP_CHOICES = [5, 8, 15, 30, 100]

export const DEFAULT_LIB_CONFIG: HubLibConfig = {
  kinds: { plugin: true, mod: true, skill: true, connector: true, marketplace: true },
  githubOnly: false,
  showArchived: false,
  pinned: [],
  hidden: [],
  links: [],
  topics: ['claude-code-plugin', 'claude-skills', 'claude-code', 'mcp-server', 'agent-skills'],
  perGroup: 8,
  hiddenTabs: [],
  searchSuffix: '',
}

const strings = (v: unknown, max: number) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, max) : []

/** A stored config read safely: unknown or missing fields fall back to the defaults. */
export function normalizeLibConfig(raw: unknown): HubLibConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<HubLibConfig>
  const d = DEFAULT_LIB_CONFIG
  const kinds = { ...d.kinds }
  for (const k of Object.keys(kinds) as (keyof typeof kinds)[]) {
    const v = (r.kinds as Record<string, unknown> | undefined)?.[k]
    if (typeof v === 'boolean') kinds[k] = v
  }
  const links = Array.isArray(r.links)
    ? r.links
        .filter(l => l && typeof l.name === 'string' && typeof l.url === 'string')
        .map(l => ({ name: l.name.slice(0, 80), url: l.url.slice(0, 2000) }))
        .slice(0, 200)
    : []
  const tabs = ALL_TABS.map(t => t.id)
  const topics = strings(r.topics, 20).map(t => t.trim()).filter(Boolean)
  return {
    kinds,
    githubOnly: typeof r.githubOnly === 'boolean' ? r.githubOnly : d.githubOnly,
    showArchived: typeof r.showArchived === 'boolean' ? r.showArchived : d.showArchived,
    pinned: strings(r.pinned, 500),
    hidden: strings(r.hidden, 2000),
    links,
    topics: topics.length ? topics : d.topics,
    perGroup: PER_GROUP_CHOICES.includes(Number(r.perGroup)) ? Number(r.perGroup) : d.perGroup,
    hiddenTabs: strings(r.hiddenTabs, 20).filter((t): t is HubTab => tabs.includes(t as HubTab) && t !== 'library'),
    searchSuffix: typeof r.searchSuffix === 'string' ? r.searchSuffix.slice(0, 80) : d.searchSuffix,
  }
}

/** `owner/repo` from a GitHub address or the shorthand itself. */
export function githubRepo(text: string | undefined): string | undefined {
  const s = String(text ?? '').trim()
  const m = s.match(/github\.com[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?].*)?$/i)
  if (m) return `${m[1]}/${m[2]}`
  return /^[\w.-]+\/[\w.-]+$/.test(s) && !s.includes('..') ? s : undefined
}

/**
 * A hand-added link from what was typed: `name = url`, a bare URL, or
 * `owner/repo` for GitHub. Only http(s) addresses are kept.
 */
export function parseLink(text: string): { name: string; url: string } | undefined {
  const raw = text.trim()
  if (!raw) return undefined
  const eq = raw.match(/^(.+?)\s*=\s*(\S+)$/)
  const name = eq ? eq[1]!.trim() : ''
  const target = eq ? eq[2]!.trim() : raw
  const repo = !/^https?:/i.test(target) ? githubRepo(target) : undefined
  const url = repo ? `https://github.com/${repo}` : target
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined
    return { name: name || repo || u.host + (u.pathname === '/' ? '' : u.pathname), url: u.toString() }
  } catch {
    return undefined
  }
}

/** Hand-added links as Library entries. */
export function linkItems(links: HubLibConfig['links']): HubLibItem[] {
  return links.map(l => ({
    id: `link:${l.url}`,
    kind: 'link',
    name: l.name,
    description: '',
    source: 'yours',
    repo: githubRepo(l.url),
    url: l.url,
  }))
}

// Where the services the hub recognises live on the web.
const SERVICE_HOME: Record<string, string> = {
  github: 'https://github.com',
  obsidian: 'https://obsidian.md',
  notion: 'https://www.notion.so',
  gmail: 'https://mail.google.com',
  calendar: 'https://calendar.google.com',
  drive: 'https://drive.google.com',
  figma: 'https://www.figma.com',
  canva: 'https://www.canva.com',
  slack: 'https://slack.com',
  linear: 'https://linear.app',
  roblox: 'https://create.roblox.com',
  zapier: 'https://zapier.com',
  firebase: 'https://console.firebase.google.com',
  spotify: 'https://open.spotify.com',
  higgsfield: 'https://higgsfield.ai',
  composio: 'https://composio.dev',
  apollo: 'https://studio.apollographql.com',
}

/**
 * Connectors seen in use (claude.ai connectors live online, so tool names are
 * the only trace of them), minus ones the scan already listed.
 */
export function connectorsInUse(tools: readonly string[], listed: readonly HubLibItem[]): HubLibItem[] {
  const names = new Set(listed.filter(i => i.kind === 'connector').map(i => i.name.toLowerCase().replace(/[\s_-]+/g, '')))
  return servicesOf(tools)
    .filter(s => !names.has(s.label.toLowerCase().replace(/[\s_-]+/g, '')) && !names.has(s.id.toLowerCase()))
    .map(s => ({
      id: `connector:in-use:${s.id}`,
      kind: 'connector' as const,
      name: s.label,
      description: 'seen in use by an agent',
      source: 'in use',
      isOn: true,
      url: SERVICE_HOME[s.id],
    }))
}

export type LibView = {
  pinned: HubLibItem[]
  groups: { kind: HubLibKind; items: HubLibItem[]; total: number }[]
  hiddenCount: number
  shownCount: number
}

const matches = (i: HubLibItem, words: string[]) => {
  if (words.length === 0) return true
  const hay = `${i.name} ${i.description} ${i.source} ${i.repo ?? ''} ${KIND_INFO[i.kind].label}`.toLowerCase()
  return words.every(w => hay.includes(w))
}

/** What the Library tab shows, after the person's filters, pins and hides. */
export function viewLibrary(items: readonly HubLibItem[], config: HubLibConfig, filter: string): LibView {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  const hidden = new Set(config.hidden)
  const pinned = new Set(config.pinned)
  let hiddenCount = 0
  const visible = items.filter(i => {
    if (hidden.has(i.id)) {
      hiddenCount++
      return false
    }
    if (i.kind !== 'link' && !config.kinds[i.kind]) return false
    if (i.kind === 'skill' && i.source === 'archived' && !config.showArchived) return false
    if (config.githubOnly && !i.repo) return false
    return matches(i, words)
  })
  const byPin = visible.filter(i => pinned.has(i.id))
  const rest = visible.filter(i => !pinned.has(i.id))
  const groups = KIND_ORDER.map(kind => {
    const all = rest
      .filter(i => i.kind === kind)
      // Entries with a GitHub home first, then by name.
      .sort((a, b) => Number(!!b.repo) - Number(!!a.repo) || a.name.localeCompare(b.name))
    return { kind, items: all, total: all.length }
  }).filter(g => g.total > 0)
  return { pinned: byPin, groups, hiddenCount, shownCount: visible.length }
}

/** The `gh` command a GitHub search runs. Only words and a topic reach it. */
export function githubSearchArgs(query: string, topic: string, suffix: string): string[] {
  const words = `${query} ${suffix}`
    .split(/\s+/)
    .map(w => w.replace(/[^\w.@/+#-]/g, ''))
    .filter(Boolean)
    .slice(0, 8)
  const args = ['gh', 'search', 'repos', ...words]
  const t = topic.trim().replace(/[^\w-]/g, '')
  if (t) args.push('--topic', t)
  args.push('--sort', 'stars', '--order', 'desc', '--limit', '12', '--json', 'fullName,description,stargazersCount,url,updatedAt')
  return args
}

/** `gh search repos --json` output as results. */
export function parseGithub(stdout: string, topic: string): HubGhResult[] {
  const rows = JSON.parse(stdout || '[]') as {
    fullName?: string
    description?: string
    stargazersCount?: number
    url?: string
    updatedAt?: string
  }[]
  return rows
    .filter(r => typeof r.fullName === 'string')
    .map(r => ({
      repo: r.fullName!,
      description: String(r.description ?? '').replace(/\s+/g, ' ').slice(0, 300),
      stars: Number(r.stargazersCount ?? 0),
      url: typeof r.url === 'string' && r.url.startsWith('https://github.com/') ? r.url : `https://github.com/${r.fullName}`,
      updatedAt: String(r.updatedAt ?? ''),
      topics: topic ? [topic] : [],
    }))
}

/** How a found repository is usually added, guessed from its topic and name. */
export function installHint(r: HubGhResult): string {
  const text = `${r.repo} ${r.topics.join(' ')} ${r.description}`.toLowerCase()
  const name = r.repo.split('/')[1] ?? r.repo
  if (/\bmcp\b|mcp-server|model context protocol/.test(text)) return `MCP server: see its README, then claude mcp add ${name} …`
  if (/skill/.test(text) && !/plugin|marketplace/.test(text)) return `git clone https://github.com/${r.repo} ~/.claude/skills/${name}`
  return `/plugin marketplace add ${r.repo}`
}

export const fmtStars = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n))
