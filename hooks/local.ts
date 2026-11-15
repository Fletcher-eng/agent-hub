// Optional local model support: settings, and the pure maths the scripts and
// the mod share. Type-only imports, so Node can import this file too.

import type { HubLocalConfig, HubReduceConfig, HubTier } from '../types'

export const DEFAULT_LOCAL: HubLocalConfig = {
  isOn: false,
  provider: 'ollama',
  baseUrl: 'http://localhost:11434',
  model: '',
  embedModel: '',
  useClassifier: true,
  useEmbeddings: true,
  useSummaries: false,
  useDigests: false,
  useLocalTier: false,
}

export const BASE_URLS = { ollama: 'http://localhost:11434', openai: 'http://localhost:1234/v1' } as const

const isLocalUrl = (raw: string) => {
  try {
    const u = new URL(raw)
    return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(u.hostname)
  } catch {
    return false
  }
}

export function normalizeLocal(value: unknown): HubLocalConfig {
  const v = (value ?? {}) as Partial<HubLocalConfig>
  const provider = v.provider === 'openai' ? 'openai' : 'ollama'
  const bool = (k: keyof HubLocalConfig) => (typeof v[k] === 'boolean' ? (v[k] as boolean) : (DEFAULT_LOCAL[k] as boolean))
  return {
    isOn: bool('isOn'),
    provider,
    baseUrl: typeof v.baseUrl === 'string' && isLocalUrl(v.baseUrl) ? v.baseUrl : BASE_URLS[provider],
    model: typeof v.model === 'string' ? v.model : '',
    embedModel: typeof v.embedModel === 'string' ? v.embedModel : '',
    useClassifier: bool('useClassifier'),
    useEmbeddings: bool('useEmbeddings'),
    useSummaries: bool('useSummaries'),
    useDigests: bool('useDigests'),
    useLocalTier: bool('useLocalTier'),
  }
}

export const DEFAULT_REDUCE: HubReduceConfig = {
  wasteFinder: true,
  compactNudge: false,
  compactAt: 150_000,
  briefWarn: false,
  briefMaxTokens: 4_000,
  outputCaps: false,
  outputMaxChars: 40_000,
  truncateOutputs: false,
  localOffload: false,
  budgetTokens: 0,
  budgetUsd: 0,
  autoCompact: false,
  autoCompactAt: 300_000,
  blockEngineCompact: false,
  compactKeep: '',
}

export function normalizeReduce(value: unknown): HubReduceConfig {
  const v = (value ?? {}) as Partial<HubReduceConfig>
  const out = { ...DEFAULT_REDUCE }
  for (const k of Object.keys(DEFAULT_REDUCE) as (keyof HubReduceConfig)[]) {
    const d = DEFAULT_REDUCE[k]
    const x = v[k]
    if (typeof d === 'boolean' && typeof x === 'boolean') (out as Record<string, unknown>)[k] = x
    if (typeof d === 'string' && typeof x === 'string') (out as Record<string, unknown>)[k] = x.trim().slice(0, 500)
    if (typeof d === 'number' && typeof x === 'number' && Number.isFinite(x) && x >= 0) {
      ;(out as Record<string, unknown>)[k] = x
    }
  }
  return out
}

/** Reads "150k", "2M", "4000" or "$5" as a number; undefined when it isn't one. */
export function parseAmount(text: string): number | undefined {
  const m = text.trim().replace(/[$,\s]/g, '').match(/^(\d+(?:\.\d+)?)([kKmM]?)$/)
  if (!m) return undefined
  const n = Number(m[1])
  return m[2]?.toLowerCase() === 'k' ? n * 1e3 : m[2]?.toLowerCase() === 'm' ? n * 1e6 : n
}

/** The local classifier's reply read as a tier, or undefined. */
export function readTier(reply: string): HubTier | undefined {
  const m = reply.toLowerCase().match(/\b(simple|standard|complex)\b/)
  return m ? (m[1] as HubTier) : undefined
}

export const LOCAL_CLASSIFIER_PROMPT =
  'Rate how much reasoning this task for a coding agent needs. Reply with exactly one word.\n' +
  'simple = a lookup, search, read, summary or one-line edit.\n' +
  'standard = ordinary coding: build a feature, write tests, fix a clear bug.\n' +
  'complex = architecture, hard debugging, security, graphics or anything ambiguous and high stakes.\n\nTask:\n'

/** Text-in, text-out jobs a local model may take from /quick. */
const TEXT_ONLY = /^\s*(rewrite|reword|rephrase|summari[sz]e|shorten|translate|suggest (a |some )?names?|name ideas|rename suggestions?|proofread|tl;?dr)\b/i
const NEEDS_TOOLS = /([a-z]:\\|\/[\w.-]+\/|\.\w{2,4}\b|\b(file|folder|repo|codebase|run|test|install|edit|search|grep|open)\b)/i

export const isLocalJob = (task: string) => TEXT_ONLY.test(task) && !NEEDS_TOOLS.test(task.replace(TEXT_ONLY, ''))

/**
 * Blends keyword scores with embedding similarity. Each side is scaled to
 * 0..1 first; `byMeaning` marks results the embedding carried.
 */
export function blendSkillScores(
  keyword: { name: string; score: number }[],
  semantic: { name: string; score: number }[],
  weight = 0.5,
): { name: string; score: number; byMeaning: boolean }[] {
  const kMax = Math.max(0, ...keyword.map(k => k.score))
  const sTop = semantic.slice(0, 40)
  const sMax = Math.max(...sTop.map(s => s.score), 0)
  const sMin = Math.min(...sTop.map(s => s.score), sMax)
  const kOf = new Map(keyword.map(k => [k.name, kMax ? k.score / kMax : 0]))
  const sOf = new Map(sTop.map(s => [s.name, sMax > sMin ? (s.score - sMin) / (sMax - sMin) : 0]))
  const names = new Set([...kOf.keys(), ...sTop.slice(0, 10).map(s => s.name)])
  return [...names]
    .map(name => {
      const k = kOf.get(name) ?? 0
      const s = sOf.get(name) ?? 0
      return { name, score: (1 - weight) * k + weight * s, byMeaning: weight * s > (1 - weight) * k }
    })
    .sort((a, b) => b.score - a.score)
}
