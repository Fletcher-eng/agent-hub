import type { HubModelChoice, HubRouteConfig, HubTier } from '../types'

export const TIERS: readonly HubTier[] = ['simple', 'standard', 'complex']
export const MODEL_CHOICES: readonly HubModelChoice[] = ['haiku', 'sonnet', 'opus', 'fable', 'session']

/** Out of the box: lookups on Haiku, coding on Sonnet, hard work stays put. */
export const DEFAULT_CONFIG: HubRouteConfig = {
  models: { simple: 'haiku', standard: 'sonnet', complex: 'session' },
  neverUp: true,
  useClassifier: true,
  rules: [],
}

/** A stored config with any missing or unknown field put back to the default. */
export function normalizeConfig(value: unknown): HubRouteConfig {
  const v = (value ?? {}) as Partial<HubRouteConfig>
  const models = { ...DEFAULT_CONFIG.models }
  for (const t of TIERS) {
    const m = v.models?.[t]
    if (m && MODEL_CHOICES.includes(m)) models[t] = m
  }
  const rules = Array.isArray(v.rules)
    ? v.rules
        .filter(r => r && typeof r.word === 'string' && r.word.trim() && TIERS.includes(r.tier))
        .map(r => ({ word: r.word.trim().toLowerCase(), tier: r.tier }))
        .slice(0, 50)
    : []
  return {
    models,
    neverUp: typeof v.neverUp === 'boolean' ? v.neverUp : DEFAULT_CONFIG.neverUp,
    useClassifier: typeof v.useClassifier === 'boolean' ? v.useClassifier : DEFAULT_CONFIG.useClassifier,
    rules,
  }
}

/**
 * Reads "word = tier" (or "word: tier", "word tier") as a custom rule;
 * `undefined` when it names no tier.
 */
export function parseRule(text: string): { word: string; tier: HubTier } | undefined {
  const m = text.trim().match(/^(.+?)\s*(?:=|:|->|→|\s)\s*(simple|standard|complex)\s*$/i)
  if (!m || !m[1]) return undefined
  return { word: m[1].trim().toLowerCase(), tier: m[2]!.toLowerCase() as HubTier }
}

/** Agent types that pick their own model, or that this mod already set. */
export const SKIP_TYPES = new Set([
  'Explore',
  'claude-code-guide',
  'statusline-setup',
  'web-fetch',
  'agent-hub:planner',
  'agent-hub:builder',
])

const COMPLEX =
  /\b(architect\w*|system design|security (review|audit)|threat model|root[- ]cause|race condition|deadlock|concurren\w+|migrat\w+|shader|animation|3d scene|graphics|novel algorithm|prove|optimi[sz]e performance|design (a|the|an) (new )?(system|architecture|api|schema))\b/i
const STANDARD =
  /\b(implement|build|write (the |a )?(code|tests?|function|component|module)|refactor|fix (the |a )?bug|debug|add (a |the )?(feature|endpoint|test)|create (a |the )?(page|component|script)|review (the )?(code|diff|pr))\b/i
const SIMPLE =
  /^\s*(find|search|locate|list|grep|look up|lookup|read|open|count|check (whether|if)|summari[sz]e|fetch|get|show|what is|which|where is|rename|fix (a |the )?typo|format|lint)\b/i

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A verdict from the prompt's wording: the person's own rules first, then
 * the built-in ones. `undefined` when wording does not settle it.
 */
export function ruleTier(
  prompt: string,
  rules: HubRouteConfig['rules'] = [],
): { tier: HubTier; reason: string; isCustom?: true } | undefined {
  const text = prompt.trim()
  for (const r of rules) {
    if (new RegExp(`\\b${escape(r.word)}\\b`, 'i').test(text)) {
      return { tier: r.tier, reason: `your rule "${r.word}"`, isCustom: true }
    }
  }
  if (COMPLEX.test(text)) return { tier: 'complex', reason: `mentions "${text.match(COMPLEX)?.[0]}"` }
  if (text.length > 2500) return { tier: 'complex', reason: 'long, detailed brief' }
  if (STANDARD.test(text)) return { tier: 'standard', reason: `asks to "${text.match(STANDARD)?.[0]}"` }
  if (SIMPLE.test(text) && text.length < 600) {
    return { tier: 'simple', reason: `short lookup ("${text.match(SIMPLE)?.[0].trim()}")` }
  }

  return undefined
}

/** Cheapest first. Unknown ids count as the most capable. */
export function modelRank(model: string | undefined): number {
  const m = (model ?? '').toLowerCase()
  if (m.includes('haiku')) return 0
  if (m.includes('sonnet')) return 1
  if (m.includes('opus')) return 2
  if (m.includes('fable')) return 3

  return 3
}

/**
 * The model to run a tier on under `parentModel`, or `undefined` to leave
 * the spawn on its own model. With `neverUp`, nothing goes to a model as
 * capable as the parent or more.
 */
export function pickModel(
  tier: HubTier,
  parentModel: string,
  config: HubRouteConfig = DEFAULT_CONFIG,
): string | undefined {
  const target = config.models[tier]
  if (target === 'session') return undefined
  if (config.neverUp) return modelRank(target) < modelRank(parentModel) ? target : undefined

  return modelRank(target) === modelRank(parentModel) ? undefined : target
}

export const CLASSIFIER_LABELS = ['simple', 'standard', 'complex'] as const

export const CLASSIFIER_PREAMBLE =
  'Rate how much reasoning this task for a coding agent needs. simple = a lookup, search, read, ' +
  'summary or one-line edit. standard = ordinary coding: build a feature, write tests, fix a clear bug. ' +
  'complex = architecture, hard debugging, security, graphics or anything ambiguous and high stakes.\n\nTask:\n'
