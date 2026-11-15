// Reply styling: how replies are drawn (callout boxes) and how Claude writes
// them (a base style per conversation, plus an adaptive hint per prompt).

import type { HubStyleConfig, HubStyleKind } from '../types'

// ---------------------------------------------------------------- drawing

export type CalloutTone = 'note' | 'tip' | 'important' | 'warning' | 'caution' | 'insight'

export type Segment =
  | { kind: 'markdown'; text: string }
  | { kind: 'callout'; tone: CalloutTone; title: string; text: string }

const TONES: Record<string, CalloutTone> = {
  note: 'note',
  info: 'note',
  tip: 'tip',
  hint: 'tip',
  important: 'important',
  warning: 'warning',
  caution: 'caution',
  danger: 'caution',
}

export const TONE_STYLE: Record<CalloutTone, { color: string; glyph: string; label: string }> = {
  note: { color: 'suggestion', glyph: 'ℹ', label: 'Note' },
  tip: { color: 'success', glyph: '✦', label: 'Tip' },
  important: { color: 'claude', glyph: '◆', label: 'Important' },
  warning: { color: 'warning', glyph: '▲', label: 'Warning' },
  caution: { color: 'error', glyph: '✕', label: 'Caution' },
  insight: { color: 'claude', glyph: '✶', label: 'Insight' },
}

/**
 * Splits a reply into plain markdown and callouts. Two forms count:
 * GitHub's `> [!NOTE]` blockquotes, and the backticked
 * "✶ Insight ───" … "────" blocks the learning style writes.
 * Code fences are never looked inside.
 */
export function splitCallouts(text: string): Segment[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const out: Segment[] = []
  let plain: string[] = []
  let inFence = false
  const flush = () => {
    const t = plain.join('\n')
    if (t.trim()) out.push({ kind: 'markdown', text: t })
    plain = []
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
    if (inFence) {
      plain.push(line)
      continue
    }

    const gh = line.match(/^\s*>\s*\[!(\w+)\]\s*(.*)$/)
    if (gh && TONES[gh[1]!.toLowerCase()]) {
      const tone = TONES[gh[1]!.toLowerCase()]!
      const body: string[] = []
      while (i + 1 < lines.length && /^\s*>/.test(lines[i + 1]!)) {
        i++
        body.push(lines[i]!.replace(/^\s*>\s?/, ''))
      }
      flush()
      out.push({ kind: 'callout', tone, title: gh[2]!.trim() || TONE_STYLE[tone].label, text: body.join('\n').trim() })
      continue
    }

    const ins = line.match(/^\s*`?\s*✶\s*([^─`]*?)\s*─{3,}\s*`?\s*$/)
    if (ins) {
      const end = lines.findIndex((l, k) => k > i && /^\s*`?\s*─{5,}\s*`?\s*$/.test(l))
      if (end !== -1) {
        flush()
        out.push({
          kind: 'callout',
          tone: 'insight',
          title: ins[1]!.trim() || 'Insight',
          text: lines.slice(i + 1, end).join('\n').trim(),
        })
        i = end
        continue
      }
    }
    plain.push(line)
  }
  flush()
  return out
}

export const hasCallouts = (text: string) => splitCallouts(text).some(s => s.kind === 'callout')

// ---------------------------------------------------------------- writing

export const STYLE_PRESETS: Record<HubStyleConfig['base'], { label: string; text: string }> = {
  default: { label: "Claude Code's own", text: '' },
  concise: {
    label: 'Concise',
    text:
      'Keep answers short. Lead with the answer or the result in one or two sentences. Use a list only for three or more parallel items. ' +
      'Skip recaps of what the person already knows and of steps that went as expected.',
  },
  explanatory: {
    label: 'Explanatory',
    text:
      'After finishing a task, explain the why behind the important choices in plain words: what the code does, why this approach, ' +
      'and what it means for the project. Keep each explanation to a short paragraph.',
  },
  teaching: {
    label: 'Teaching',
    text:
      'The person is learning. When code or a concept is new, explain it briefly before or after using it, and point out one pattern ' +
      'worth remembering. Mark these asides as GitHub callouts (> [!TIP] or > [!NOTE]) so they stand apart from the work.',
  },
  custom: { label: 'Your own', text: '' },
}

export const KIND_LABEL: Record<HubStyleKind, string> = {
  question: 'Questions',
  build: 'Building',
  debug: 'Fixing bugs',
  explain: 'Learning',
  review: 'Reviews',
}

export const DEFAULT_HINTS: Record<HubStyleKind, string> = {
  question: 'This is a question: answer it directly in a few sentences, with no headings and no task summary.',
  build: 'This is building work: when done, say what changed, what was checked and what was not, in that order.',
  debug: 'This is a bug: lead with the cause once known, then the fix, then how it was verified.',
  explain: 'The person wants to understand: explain step by step in plain words, with one small example.',
  review: 'This is a review: list findings most severe first, each with where it is and why it matters.',
}

export const DEFAULT_STYLE: HubStyleConfig = {
  drawCallouts: true,
  base: 'default',
  customText: '',
  isAdaptive: false,
  hints: { ...DEFAULT_HINTS },
}

const KINDS = Object.keys(DEFAULT_HINTS) as HubStyleKind[]

export function normalizeStyle(value: unknown): HubStyleConfig {
  const v = (value ?? {}) as Partial<HubStyleConfig>
  const hints = { ...DEFAULT_HINTS }
  for (const k of KINDS) {
    const h = v.hints?.[k]
    if (typeof h === 'string') hints[k] = h.slice(0, 600)
  }
  return {
    drawCallouts: typeof v.drawCallouts === 'boolean' ? v.drawCallouts : DEFAULT_STYLE.drawCallouts,
    base: v.base && v.base in STYLE_PRESETS ? v.base : 'default',
    customText: typeof v.customText === 'string' ? v.customText.slice(0, 4000) : '',
    isAdaptive: typeof v.isAdaptive === 'boolean' ? v.isAdaptive : false,
    hints,
  }
}

/** The text the base style adds to the system prompt; empty for none. */
export function baseStyleText(c: HubStyleConfig): string {
  if (c.base === 'custom') return c.customText.trim()
  return STYLE_PRESETS[c.base].text
}

const KIND_RULES: [HubStyleKind, RegExp][] = [
  ['debug', /\b(bug|broken|error|crash|fails?|failing|doesn'?t work|not working|stopped working|regress\w*|exception|stack trace|why (is|does) .* (fail|break))\b/i],
  ['review', /\b(review|audit|critique|look over|check (my|this|the) (code|pr|diff))\b/i],
  ['explain', /\b(explain|how does|how do .* work|why does|what does .* mean|teach me|walk me through|help me understand|eli5)\b/i],
  ['build', /\b(build|add|implement|create|make|write|refactor|set up|setup|migrate|update|change|rename|delete|remove)\b/i],
  ['question', /(\?\s*$|^\s*(what|which|who|when|where|why|how|is|are|can|could|should|does|do|will)\b)/i],
]

/** What kind of request a prompt is, for the adaptive hint; undefined when unclear. */
export function kindOf(prompt: string): HubStyleKind | undefined {
  const text = prompt.trim()
  if (!text || text.startsWith('/')) return undefined
  for (const [kind, re] of KIND_RULES) if (re.test(text)) return kind
  return undefined
}
