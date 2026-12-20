// Token counting, cost estimates and waste findings. Plain TypeScript with
// type-only imports, so scripts/tokens.mjs can import it under Node's type
// stripping as well as the mod.

import type { HubTokenFile, HubTokenFinding, HubTokens, HubUsage } from '../types'

export type ModelFamily = 'fable' | 'opus' | 'sonnet' | 'haiku' | 'local' | 'other'

/**
 * Estimated US dollars per million tokens. Edit freely: these are list prices
 * from the Claude API docs (Nov 2026). Cache writes are priced at 1.25x input
 * (the 5-minute cache); the 1-hour cache costs 2x, so cache-write cost is a
 * floor, not exact.
 */
export const PRICES: Record<ModelFamily, { input: number; output: number; cacheWrite: number; cacheRead: number }> = {
  fable: { input: 8, output: 40, cacheWrite: 10, cacheRead: 0.2 },
  opus: { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  sonnet: { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  haiku: { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
  local: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 },
  other: { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
}

export const FAMILIES: readonly ModelFamily[] = ['fable', 'opus', 'sonnet', 'haiku', 'local', 'other']

export function familyOf(model: string | undefined): ModelFamily {
  const m = (model ?? '').toLowerCase()
  if (m.includes('fable') || m.includes('mythos')) return 'fable'
  if (m.includes('opus')) return 'opus'
  if (m.includes('sonnet')) return 'sonnet'
  if (m.includes('haiku')) return 'haiku'
  if (m === 'local' || m.startsWith('local:')) return 'local'
  return 'other'
}

export const emptyUsage = (): HubUsage => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0 })

export const addUsage = (a: HubUsage, b: HubUsage): HubUsage => ({
  input: a.input + b.input,
  output: a.output + b.output,
  cacheWrite: a.cacheWrite + b.cacheWrite,
  cacheRead: a.cacheRead + b.cacheRead,
})

export const totalOf = (u: HubUsage) => u.input + u.output + u.cacheWrite + u.cacheRead

export function costOf(u: HubUsage, family: ModelFamily): number {
  const p = PRICES[family]
  return (u.input * p.input + u.output * p.output + u.cacheWrite * p.cacheWrite + u.cacheRead * p.cacheRead) / 1e6
}

/** Running state for one transcript, carried between incremental reads. */
export type FileState = {
  /** Per local day (YYYY-MM-DD) and model family. */
  days: Record<string, Partial<Record<ModelFamily, HubUsage>>>
  model: string
  lastId: string
  turns: number
  bigOutputs: number
  reads: Record<string, number>
  lastContext: number
  cacheReads: number
  cacheWrites: number
  /** Skills used, by name (Skill tool calls and slash commands). */
  skills: Record<string, number>
}

export const newFileState = (): FileState => ({
  days: {},
  model: '',
  lastId: '',
  turns: 0,
  bigOutputs: 0,
  reads: {},
  lastContext: 0,
  cacheReads: 0,
  cacheWrites: 0,
  skills: {},
})

/** A local calendar day as YYYY-MM-DD. */
export const dayKey = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const dayOf = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : dayKey(d)
}

const BIG_OUTPUT_CHARS = 40_000

/**
 * Folds transcript lines into `state`. A line that isn't whole JSON (the
 * file's cut last line while it is being written) is skipped and reported
 * back in `rest`, so the next read can start from it.
 */
export function foldLines(state: FileState, text: string): { state: FileState; rest: string } {
  const lines = text.split('\n')
  const tail = lines.pop() ?? ''
  let rest = ''
  // An unterminated last line is held back unless it already parses.
  if (tail.trim()) {
    try {
      JSON.parse(tail)
      lines.push(tail)
    } catch {
      rest = tail
    }
  }
  for (const line of lines) {
    if (!line.trim()) continue
    let row: any
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    const msg = row?.message
    if (row?.type === 'assistant' && msg?.usage) {
      const id = String(msg.id ?? row.requestId ?? '')
      // One API response is written as several rows; count it once.
      if (id && id === state.lastId) continue
      state.lastId = id
      const u = msg.usage
      const usage: HubUsage = {
        input: Number(u.input_tokens) || 0,
        output: Number(u.output_tokens) || 0,
        cacheWrite: Number(u.cache_creation_input_tokens) || 0,
        cacheRead: Number(u.cache_read_input_tokens) || 0,
      }
      const model = String(msg.model ?? '')
      if (model && model !== '<synthetic>') state.model = model
      const fam = familyOf(model || state.model)
      const day = dayOf(String(row.timestamp ?? ''))
      if (!day) continue
      const bucket = (state.days[day] ??= {})
      bucket[fam] = addUsage(bucket[fam] ?? emptyUsage(), usage)
      state.turns += 1
      state.lastContext = usage.input + usage.cacheWrite + usage.cacheRead
      state.cacheReads += usage.cacheRead
      state.cacheWrites += usage.cacheWrite
      for (const block of Array.isArray(msg.content) ? msg.content : []) {
        if (block?.type === 'tool_use' && block.name === 'Read' && block.input?.file_path) {
          const f = String(block.input.file_path)
          state.reads[f] = (state.reads[f] ?? 0) + 1
        }
        if (block?.type === 'tool_use' && block.name === 'Skill' && block.input?.skill) {
          const k = String(block.input.skill).replace(/^.*:/, '')
          state.skills[k] = (state.skills[k] ?? 0) + 1
        }
      }
    } else if (row?.type === 'user' && typeof msg?.content === 'string') {
      const m = msg.content.match(/<command-name>\/?([\w:.-]+)<\/command-name>/)
      if (m) {
        const k = m[1]!.replace(/^.*:/, '')
        state.skills[k] = (state.skills[k] ?? 0) + 1
      }
    } else if (row?.type === 'user' && Array.isArray(msg?.content)) {
      for (const block of msg.content) {
        if (block?.type !== 'tool_result') continue
        const c = block.content
        const size = typeof c === 'string' ? c.length : JSON.stringify(c ?? '').length
        if (size > BIG_OUTPUT_CHARS) state.bigOutputs += 1
      }
    }
  }
  return { state, rest }
}

/** Sums a file's days that fall on or after `fromDay` (YYYY-MM-DD). */
export function sumDays(days: FileState['days'], fromDay: string): Partial<Record<ModelFamily, HubUsage>> {
  const out: Partial<Record<ModelFamily, HubUsage>> = {}
  for (const [day, byFam] of Object.entries(days)) {
    if (day < fromDay) continue
    for (const [fam, u] of Object.entries(byFam) as [ModelFamily, HubUsage][]) {
      out[fam] = addUsage(out[fam] ?? emptyUsage(), u)
    }
  }
  return out
}

export const costOfFamilies = (by: Partial<Record<ModelFamily, HubUsage>>) =>
  (Object.entries(by) as [ModelFamily, HubUsage][]).reduce((s, [f, u]) => s + costOf(u, f), 0)

export const tokensOfFamilies = (by: Partial<Record<ModelFamily, HubUsage>>) =>
  Object.values(by).reduce((s, u) => s + totalOf(u as HubUsage), 0)

/**
 * What a routed subagent saved: its usage priced on the parent's model minus
 * its cost on the model it ran on. Never negative.
 */
export function routingSaving(usage: HubUsage, ranOn: string, parentModel: string): number {
  return Math.max(0, costOf(usage, familyOf(parentModel)) - costOf(usage, familyOf(ranOn)))
}

/** Waste findings for one transcript file, each with a fix and a rough saving. */
export function findingsFor(file: HubTokenFile, ctxLimit: number): HubTokenFinding[] {
  const out: HubTokenFinding[] = []
  const fam = familyOf(file.model)
  const p = PRICES[fam]
  const cached = file.cacheReads + file.cacheWrites
  if (cached > 200_000 && file.cacheReads / cached < 0.5) {
    // Each rewritten token cost cacheWrite instead of cacheRead.
    const wasted = file.cacheWrites - file.cacheReads
    out.push({
      kind: 'cache',
      title: 'Cache keeps breaking',
      where: file.title,
      detail: `Only ${Math.round((file.cacheReads / cached) * 100)} % of cached tokens were reused. Long pauses (over an hour), model switches and edits to CLAUDE.md mid-session reset it.`,
      saving: Math.max(0, (wasted * (p.cacheWrite - p.cacheRead)) / 1e6),
    })
  }
  if (file.bigOutputs >= 3) {
    out.push({
      kind: 'output',
      title: `${file.bigOutputs} oversized tool results`,
      where: file.title,
      detail: 'Reads and commands returned over 40,000 characters each. Ask for a line range, head or a grep instead of whole files and logs.',
      saving: (file.bigOutputs * 10_000 * p.input) / 1e6,
    })
  }
  const repeats = Object.entries(file.reads).filter(([, n]) => n >= 4)
  if (repeats.length > 0) {
    const [top, n] = repeats.sort((a, b) => b[1] - a[1])[0]!
    out.push({
      kind: 'rereads',
      title: `${repeats.length} file${repeats.length === 1 ? '' : 's'} read 4 or more times`,
      where: file.title,
      detail: `${top.split(/[\\/]/).pop()} was read ${n} times. Reading it once and keeping notes, or reading only the changed part, saves the repeats.`,
      saving: (repeats.reduce((s, [, k]) => s + (k - 1), 0) * 3_000 * p.input) / 1e6,
    })
  }
  if (file.isActive && file.lastContext > ctxLimit) {
    out.push({
      kind: 'context',
      title: `Context at ${Math.round(file.lastContext / 1000)}k tokens`,
      where: file.title,
      detail: 'Every turn resends the whole context. /compact, or a fresh session with a short handover, makes each turn cheaper.',
      saving: ((file.lastContext - 40_000) * p.cacheRead * 20) / 1e6,
    })
  }
  return out
}

/** "1.2M", "48k", "950". */
export function fmtTokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`
  return String(Math.round(n))
}

export const fmtUsd = (n: number) => (n >= 100 ? `$${Math.round(n)}` : n >= 1 ? `$${n.toFixed(2)}` : `$${n.toFixed(3)}`)

/** Rough tokens in a piece of text (4 characters a token). */
export const estimateTokens = (text: string) => Math.ceil((text ?? '').length / 4)

export type { HubTokens }

// ---------------------------------------------------------------- prediction

export type DayTotals = { day: string; tokens: number; usd: number }

/** Daily totals across every family, oldest first. */
export function dailyTotals(days: Record<string, Record<string, HubUsage>>): DayTotals[] {
  return Object.entries(days)
    .map(([day, by]) => ({
      day,
      tokens: tokensOfFamilies(by as Partial<Record<ModelFamily, HubUsage>>),
      usd: costOfFamilies(by as Partial<Record<ModelFamily, HubUsage>>),
    }))
    .sort((a, b) => (a.day < b.day ? -1 : 1))
}

export type Forecast = {
  todayTokens: number
  todayUsd: number
  endOfDayTokens: number
  endOfDayUsd: number
  next30Tokens: number
  next30Usd: number
  avgDayUsd: number
  /** Share of the budget the day is on course to use, when a budget is set. */
  budgetShare?: number
}

/**
 * Where today and the next 30 days are heading. Today's pace so far is
 * blended with the average of the last 7 full days, leaning on the pace as
 * the day goes on.
 */
export function forecast(
  totals: DayTotals[],
  today: string,
  dayFraction: number,
  budget: { tokens: number; usd: number } = { tokens: 0, usd: 0 },
): Forecast {
  const t = totals.find(d => d.day === today) ?? { day: today, tokens: 0, usd: 0 }
  const past = totals.filter(d => d.day < today).slice(-7)
  const avgTok = past.length ? past.reduce((s, d) => s + d.tokens, 0) / past.length : t.tokens
  const avgUsd = past.length ? past.reduce((s, d) => s + d.usd, 0) / past.length : t.usd
  const f = Math.min(1, Math.max(0.05, dayFraction))
  const pace = (x: number) => x / f
  const blend = (now: number, avg: number) => Math.max(now, f * pace(now) + (1 - f) * Math.max(avg, now))
  const endTok = blend(t.tokens, avgTok)
  const endUsd = blend(t.usd, avgUsd)
  const out: Forecast = {
    todayTokens: t.tokens,
    todayUsd: t.usd,
    endOfDayTokens: endTok,
    endOfDayUsd: endUsd,
    next30Tokens: (past.length ? avgTok : endTok) * 30,
    next30Usd: (past.length ? avgUsd : endUsd) * 30,
    avgDayUsd: avgUsd,
  }
  const shares = [budget.tokens ? endTok / budget.tokens : 0, budget.usd ? endUsd / budget.usd : 0]
  if (budget.tokens || budget.usd) out.budgetShare = Math.max(...shares)
  return out
}

export type SpawnEstimate = { tokens: number; usd: number; basis: string }

/**
 * A subagent's likely spend before it runs: the median of earlier subagents
 * on the same model family, nudged up for a long brief. Falls back to a
 * rough default when there is no history.
 */
export function predictSpawn(
  prompt: string,
  model: string,
  history: Record<string, { usage: HubUsage; model: string }>,
): SpawnEstimate {
  const fam = familyOf(model)
  const runs = Object.values(history)
    .filter(h => familyOf(h.model) === fam)
    .map(h => h.usage)
    .sort((a, b) => totalOf(a) - totalOf(b))
  const brief = estimateTokens(prompt)
  if (runs.length === 0) {
    const tokens = 60_000 + brief * 20
    const usd = costOf({ input: brief * 2, output: 6_000, cacheWrite: 30_000, cacheRead: tokens - 36_000 - brief * 2 }, fam)
    return { tokens, usd, basis: 'rough default, no earlier runs on this model' }
  }
  const mid = runs[Math.floor(runs.length / 2)]!
  // A brief longer than usual is resent on every turn of the run.
  const scale = Math.max(1, Math.min(3, brief / 1_500))
  const scaled: HubUsage = {
    input: mid.input * scale,
    output: mid.output,
    cacheWrite: mid.cacheWrite * scale,
    cacheRead: mid.cacheRead * scale,
  }
  return {
    tokens: totalOf(scaled),
    usd: costOf(scaled, fam),
    basis: `median of ${runs.length} earlier run${runs.length === 1 ? '' : 's'} on ${fam}`,
  }
}

/** The hours most of a day's work falls between, on a 24-hour clock. Edit to fit yours. */
export const WORK_HOURS = { start: 8, end: 23 }

/**
 * How much of today's spending is already behind us, from 0 to 1. The forecast
 * divides today's spend by this to get a pace, so it decides how fast the
 * forecast trusts today over the 7-day average.
 *
 * Tokens are spent while someone is at the keyboard, not evenly round the
 * clock, so the day is counted across the working hours alone: nothing is
 * behind us before they start, all of it after they end. A window that runs
 * past midnight (start 20, end 4) gives the calendar day two stretches, the
 * small hours and the evening, and both are counted.
 */
export function activeDayFraction(now: Date, hours: { start: number; end: number } = WORK_HOURS): number {
  const minute = now.getHours() * 60 + now.getMinutes()
  const at = (h: number) => Math.min(24, Math.max(0, Number.isFinite(h) ? h : 0)) * 60
  const start = at(hours.start)
  const end = at(hours.end)
  if (start === end) return minute / 1440
  if (start < end) return Math.min(1, Math.max(0, (minute - start) / (end - start)))
  const worked = Math.min(minute, end) + Math.max(0, minute - start)
  return worked / (end + 1440 - start)
}
