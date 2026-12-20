// Reading Claude Code transcripts: the pure parts the scanners share. Plain
// TypeScript with no imports, so the scripts can import it under Node's type
// stripping and the tests can check it without touching a disk.

/** One parsed transcript line. Every field is optional: transcripts change shape between versions. */
export type Row = Record<string, any>

/**
 * Parses JSON lines into rows. A cut line (the start of a tail read, the end
 * of a head read), a broken line, or a line that is not an object is skipped,
 * so one bad line never costs the rest of the file.
 */
export function parseLines(text: string): Row[] {
  const out: Row[] = []
  for (const line of String(text ?? '').split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (row && typeof row === 'object' && !Array.isArray(row)) out.push(row)
    } catch {
      // a cut or malformed line
    }
  }
  return out
}

/** One line of plain text: tags and line breaks out, cut to `n` characters. */
export const clipText = (s: unknown, n = 140): string => {
  if (typeof s !== 'string') return ''
  const one = s.replace(/<\/?[a-zA-Z_-]+[^>]{0,80}>/g, ' ').replace(/\s+/g, ' ').trim()
  return one.length > n ? one.slice(0, n - 1) + '…' : one
}

/** The text of a message's content, whether a string or a list of blocks. */
export function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(b => b && b.type === 'text' && typeof b.text === 'string')
    .map(b => b.text)
    .join(' ')
}

/** A prompt the person typed: not a tool result, a hook note or a command wrapper. */
export function isRealPrompt(row: Row): boolean {
  if (row?.type !== 'user' || row.isMeta) return false
  const c = row.message?.content
  if (Array.isArray(c) && c.some(b => b?.type === 'tool_result')) return false
  const t = textOf(c)
  return Boolean(t) && !t.startsWith('<') && !t.startsWith('Caveat:')
}

/** A tool call as one short line: its name and its most telling argument. */
export function describeTool(block: Row): string {
  const i = block?.input && typeof block.input === 'object' ? block.input : {}
  const arg = i.description ?? i.file_path ?? i.command ?? i.pattern ?? i.query ?? i.url ?? i.prompt ?? ''
  const name = String(block?.name ?? 'tool').replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '')
  return clipText(`${name}${arg ? ': ' + String(arg) : ''}`, 120)
}

/** The tool name as the pane reads it: `mcp__server__tool`, or `Bash:<first word>`. */
export function blockToolKey(block: Row): string {
  const name = String(block?.name ?? '')
  if (name === 'Bash' || name === 'PowerShell') {
    const cmd = String(block?.input?.command ?? '').trim()
    return `${name}:${cmd.split(/\s+/)[0] ?? ''}`
  }
  return name
}

const SERVICE_COMMAND = /^(Bash|PowerShell):(gh|obsidian|obsidian-cli|qmd|firebase)$/

/** Distinct MCP tools and service-like commands the rows used, newest first. */
export function toolsUsed(rows: readonly Row[]): string[] {
  const out: string[] = []
  for (let k = rows.length - 1; k >= 0 && out.length < 40; k--) {
    const row = rows[k]
    const content = row?.message?.content
    if (row?.type !== 'assistant' || !Array.isArray(content)) continue
    for (const b of content) {
      if (b?.type !== 'tool_use') continue
      const key = blockToolKey(b)
      if (!key.startsWith('mcp__') && !SERVICE_COMMAND.test(key)) continue
      if (!out.includes(key)) out.push(key)
    }
  }
  return out
}

export type Activity = { kind: 'tool' | 'text' | 'none'; text: string; tool?: string; model?: string }

/** What the transcript's tail says the session is doing now. */
export function lastActivity(rows: readonly Row[]): Activity {
  for (let k = rows.length - 1; k >= 0; k--) {
    const r = rows[k]
    if (r?.type !== 'assistant') continue
    const content = r.message?.content
    if (!Array.isArray(content)) continue
    const model = typeof r.message?.model === 'string' ? r.message.model : undefined
    const tool = [...content].reverse().find(b => b?.type === 'tool_use')
    if (tool) return { kind: 'tool', text: describeTool(tool), tool: blockToolKey(tool), model }
    const t = textOf(content)
    if (t) return { kind: 'text', text: clipText(t, 160), model }
  }
  return { kind: 'none', text: '' }
}

/** A first string among the values, for fields that may hold anything. */
export const firstString = (...values: unknown[]): string => {
  for (const v of values) if (typeof v === 'string' && v) return v
  return ''
}

type Env = Record<string, string | undefined>

const joinWith = (sep: string, parts: string[]) => parts.map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p)).join(sep)

/** Claude Code's own folder: `CLAUDE_CONFIG_DIR` when set, else `~/.claude`. */
export function claudeDir(home: string, env: Env = {}, sep = '/'): string {
  const set = env.CLAUDE_CONFIG_DIR?.trim()
  return set ? set : joinWith(sep, [home, '.claude'])
}

/**
 * Where the desktop app keeps its Code tab sessions, by operating system.
 * `platform` is Node's `process.platform`.
 */
export function desktopSessionsDir(platform: string, home: string, env: Env = {}): string {
  if (platform === 'win32') {
    const roaming = env.APPDATA?.trim() || joinWith('\\', [home, 'AppData', 'Roaming'])
    return joinWith('\\', [roaming, 'Claude', 'claude-code-sessions'])
  }
  if (platform === 'darwin') {
    return joinWith('/', [home, 'Library', 'Application Support', 'Claude', 'claude-code-sessions'])
  }
  const config = env.XDG_CONFIG_HOME?.trim() || joinWith('/', [home, '.config'])
  return joinWith('/', [config, 'Claude', 'claude-code-sessions'])
}

/**
 * A readable name for a project folder under `~/.claude/projects`. Claude
 * Code names each one after the working directory with every separator
 * turned into a dash, so the home prefix is dropped on any system:
 * `C--Users-me-My-App`, `-Users-me-My-App` and `-home-me-My-App` all read
 * "My App".
 */
export function projectLabel(folder: string): string {
  const rest = String(folder ?? '')
    .replace(/^(?:[A-Za-z]--Users|-Users|-home)-[^-]+-?/, '')
    .replace(/^-root-?/, '')
  return rest.replace(/-+/g, ' ').trim() || 'home'
}

/** A positive whole number from a command-line argument, else the fallback. */
export function positiveInt(value: unknown, fallback: number): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}
