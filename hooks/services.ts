import type { ThemeKey } from 'claude-code'

/** A service an agent reached: through an MCP server or a CLI it ran. */
export type Service = { id: string; label: string; glyph: string; color: ThemeKey }

// Theme keys only, so every symbol follows Claude's light and dark themes.
const KNOWN: Record<string, Omit<Service, 'id'>> = {
  github: { label: 'GitHub', glyph: '⎇', color: 'text' },
  obsidian: { label: 'Obsidian', glyph: '◆', color: 'merged' },
  qmd: { label: 'Notes search', glyph: '⌕', color: 'merged' },
  notion: { label: 'Notion', glyph: '▤', color: 'text' },
  gmail: { label: 'Gmail', glyph: '✉', color: 'error' },
  calendar: { label: 'Calendar', glyph: '▦', color: 'suggestion' },
  drive: { label: 'Drive', glyph: '△', color: 'warning' },
  figma: { label: 'Figma', glyph: '◐', color: 'merged' },
  canva: { label: 'Canva', glyph: '◍', color: 'suggestion' },
  slack: { label: 'Slack', glyph: '#', color: 'merged' },
  linear: { label: 'Linear', glyph: '◢', color: 'suggestion' },
  roblox: { label: 'Roblox Studio', glyph: '▣', color: 'error' },
  chrome: { label: 'Chrome', glyph: '◎', color: 'suggestion' },
  browser: { label: 'Browser', glyph: '◎', color: 'ide' },
  computer: { label: 'Computer use', glyph: '▭', color: 'permission' },
  zapier: { label: 'Zapier', glyph: 'ϟ', color: 'warning' },
  firebase: { label: 'Firebase', glyph: '▲', color: 'warning' },
  spotify: { label: 'Spotify', glyph: '♫', color: 'success' },
  wispr: { label: 'Wispr Flow', glyph: '≋', color: 'suggestion' },
  docs: { label: 'Claude Docs', glyph: '✻', color: 'claude' },
  higgsfield: { label: 'Higgsfield', glyph: '✦', color: 'warning' },
  composio: { label: 'Composio', glyph: '⧉', color: 'ide' },
  terminal: { label: 'Terminal', glyph: '›', color: 'bashBorder' },
  hub: { label: 'Agent Hub', glyph: '⇄', color: 'claude' },
  apollo: { label: 'Apollo', glyph: '◇', color: 'merged' },
  pdf: { label: 'PDF', glyph: '▯', color: 'error' },
}

const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s)

// claude.ai connectors arrive as a UUID server, so the tool's own name says
// which service it is.
const BY_TOOL: [RegExp, string][] = [
  [/thread|draft|label|spam|forward|gmail/i, 'gmail'],
  [/calendar|event|suggest_time/i, 'calendar'],
  [/^notion-/i, 'notion'],
  [/figma|figjam|code_connect|shader/i, 'figma'],
  [/playlist|currently_playing|library/i, 'spotify'],
  [/meeting|scratchpad/i, 'wispr'],
  [/brand-template|design|comment-on/i, 'canva'],
  [/file|drive/i, 'drive'],
  [/website|generate_video|influencer|gpu_/i, 'higgsfield'],
  [/^COMPOSIO_/, 'composio'],
  [/^(batch|guide|update|create|read|query|export|delete)$/i, 'docs'],
]

// MCP server names (or parts of them) and what they are.
const BY_SERVER: [RegExp, string][] = [
  [/github/i, 'github'],
  [/obsidian/i, 'obsidian'],
  [/^qmd$/i, 'qmd'],
  [/notion/i, 'notion'],
  [/gmail/i, 'gmail'],
  [/calendar/i, 'calendar'],
  [/drive/i, 'drive'],
  [/figma/i, 'figma'],
  [/canva/i, 'canva'],
  [/slack/i, 'slack'],
  [/linear/i, 'linear'],
  [/roblox/i, 'roblox'],
  [/claude-in-chrome/i, 'chrome'],
  [/Claude_Browser|Claude_Preview|playwright|chrome-devtools/i, 'browser'],
  [/higgsfield/i, 'higgsfield'],
  [/spotify/i, 'spotify'],
  [/wispr/i, 'wispr'],
  [/composio/i, 'composio'],
  [/computer-use/i, 'computer'],
  [/zapier/i, 'zapier'],
  [/firebase/i, 'firebase'],
  [/apollo|graphos/i, 'apollo'],
  [/pdf/i, 'pdf'],
  [/agent-hub/i, 'hub'],
]

// CLIs run through Bash that stand for a service.
const BY_COMMAND: [RegExp, string][] = [
  [/^gh$/, 'github'],
  [/^(obsidian|obsidian-cli)$/, 'obsidian'],
  [/^qmd$/, 'qmd'],
  [/^(firebase)$/, 'firebase'],
]

const make = (id: string): Service | undefined => {
  const k = KNOWN[id]
  return k ? { id, ...k } : undefined
}

/**
 * The service behind one tool call, named as `mcp__<server>__<tool>`, or as
 * `Bash:<first word>` for a command; `undefined` for a built-in tool.
 */
export function serviceOf(tool: string): Service | undefined {
  if (tool.startsWith('Bash:') || tool.startsWith('PowerShell:')) {
    const word = tool.slice(tool.indexOf(':') + 1).trim()
    const hit = BY_COMMAND.find(([re]) => re.test(word))
    return hit ? make(hit[1]) : undefined
  }
  const m = tool.match(/^mcp__(.+?)__(.+)$/)
  if (!m) return undefined
  // The desktop app's own plumbing (task list, sessions, panes) is not a service.
  const server = (m[1] ?? '').replace(/^claude_ai_/i, '')
  const name = m[2] ?? ''
  if (/^ccd_/.test(server)) return undefined
  const hit = isUuid(server) ? BY_TOOL.find(([re]) => re.test(name)) : BY_SERVER.find(([re]) => re.test(server))
  if (hit) return make(hit[1])
  if (isUuid(server)) return { id: server, label: 'Connector', glyph: '⬡', color: 'ide' }
  const label = server.replace(/^plugin_[^_]+_/, '').replace(/[-_]+/g, ' ')
  return { id: server, label: label.charAt(0).toUpperCase() + label.slice(1), glyph: '⬡', color: 'ide' }
}

/** Distinct services across many tool names, in first-seen order. */
export function servicesOf(tools: readonly string[] | undefined): Service[] {
  const seen = new Map<string, Service>()
  for (const t of tools ?? []) {
    const s = serviceOf(t)
    if (s && !seen.has(s.id)) seen.set(s.id, s)
  }
  return [...seen.values()]
}

/** The tool name a hook sees, in the form serviceOf reads. */
export function toolKey(tool: string, input: unknown): string {
  if (tool === 'Bash' || tool === 'PowerShell') {
    const cmd = String((input as { command?: unknown })?.command ?? '').trim()
    return `${tool}:${cmd.split(/\s+/)[0] ?? ''}`
  }
  return tool
}
