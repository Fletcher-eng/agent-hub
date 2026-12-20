import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren, RenderElement, RenderInput } from 'claude-code'

import type {
  HubLink,
  HubLiveAgent,
  HubLocalConfig,
  HubStyleConfig,
  HubStyleKind,
  HubReduceConfig,
  HubTokens,
  HubModelChoice,
  HubRoute,
  HubRouteConfig,
  HubScan,
  HubSession,
  HubSkills,
  HubTab,
  HubTier,
} from '../types'
import { PLAN_PATH_MARK, builderPrompt, handoffPrompt, joinPath, plannerPrompt } from './links'
import {
  CLASSIFIER_LABELS,
  CLASSIFIER_PREAMBLE,
  DEFAULT_CONFIG,
  MODEL_CHOICES,
  SKIP_TYPES,
  TIERS,
  normalizeConfig,
  parseRule,
  pickModel,
  ruleTier,
} from './router'
import { serviceOf, servicesOf, toolKey } from './services'
import type { Service } from './services'
import type { HubGhSearch, HubLibConfig, HubLibrary } from '../types'
import { DEFAULT_LIB_CONFIG, connectorsInUse, githubSearchArgs, linkItems, normalizeLibConfig, parseGithub } from './library'
import { libraryTab } from './library-view'
import { ago, cleanScan, clip, folderOf, newId, scriptJson, shortModel } from './state'
import {
  BASE_URLS,
  DEFAULT_LOCAL,
  DEFAULT_REDUCE,
  LOCAL_CLASSIFIER_PROMPT,
  isLocalJob,
  normalizeLocal,
  normalizeReduce,
  parseAmount,
  readTier,
} from './local'
import {
  FAMILIES,
  activeDayFraction,
  costOf,
  dailyTotals,
  estimateTokens,
  familyOf,
  fmtTokens,
  fmtUsd,
  forecast,
  predictSpawn,
  routingSaving,
  sumDays,
  totalOf,
  tokensOfFamilies,
  dayKey,
} from './tokens'
import type { ModelFamily } from './tokens'
import {
  DEFAULT_STYLE,
  KIND_LABEL,
  STYLE_PRESETS,
  TONE_STYLE,
  baseStyleText,
  hasCallouts,
  kindOf,
  normalizeStyle,
  splitCallouts,
} from './style'

const PANE = 'agent-hub'
const TITLE = 'Agent Hub'
const SCAN_EVERY_MS = 30_000
const TOKENS_EVERY_MS = 120_000

type $ = EngineInterface

// Bump a shape tag when that value's fields change: older stored values are
// then read as the initial value instead of a mismatched shape.
const scanAtom = atom({ plugin: 'agent-hub', key: 'scan' } as const, null, { shape: 'scan-3' })
const liveAtom = atom({ plugin: 'agent-hub', key: 'live' } as const, [], { shape: 'live-2' })
const linksAtom = atom({ plugin: 'agent-hub', key: 'links' } as const, [], { shape: 'links-1' })
const routesAtom = atom({ plugin: 'agent-hub', key: 'routes' } as const, [], { shape: 'routes-1' })
const skillsAtom = atom({ plugin: 'agent-hub', key: 'skills' } as const, null, { shape: 'skills-1' })
const btwLiveAtom = atom({ plugin: 'agent-hub', key: 'btwLive' } as const, [], { shape: 'btw-1' })
const routeConfigAtom = atom({ plugin: 'agent-hub', key: 'routeConfig' } as const, DEFAULT_CONFIG, {
  shape: 'cfg-1',
})
const tokensAtom = atom({ plugin: 'agent-hub', key: 'tokens' } as const, null, { shape: 'tokens-1' })
const reduceAtom = atom({ plugin: 'agent-hub', key: 'reduceConfig' } as const, DEFAULT_REDUCE, { shape: 'reduce-1' })
const localAtom = atom({ plugin: 'agent-hub', key: 'localConfig' } as const, DEFAULT_LOCAL, { shape: 'local-1' })
const localStatusAtom = atom({ plugin: 'agent-hub', key: 'localStatus' } as const, null, { shape: 'lstatus-1' })
const digestsAtom = atom({ plugin: 'agent-hub', key: 'digests' } as const, {}, { shape: 'digests-1' })
const liveUsageAtom = atom(
  { plugin: 'agent-hub', key: 'liveUsage' } as const,
  { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, model: '', mod: 0, usd: 0, context: 0 },
  { shape: 'lusage-1' },
)
const styleAtom = atom({ plugin: 'agent-hub', key: 'styleConfig' } as const, DEFAULT_STYLE, { shape: 'style-1' })
const lastKindAtom = atom({ plugin: 'agent-hub', key: 'lastStyleKind' } as const, '' as HubStyleKind | '')
const tabAtom = atom({ plugin: 'agent-hub', key: 'tab' } as const, 'sessions')
const routerOnAtom = atom({ plugin: 'agent-hub', key: 'routerOn' } as const, true)
const scanningAtom = atom({ plugin: 'agent-hub', key: 'isScanning' } as const, false)
const showIdleAtom = atom({ plugin: 'agent-hub', key: 'showIdle' } as const, false)
const libraryAtom = atom({ plugin: 'agent-hub', key: 'library' } as const, null as HubLibrary | null, { shape: 'lib-1' })
const ghSearchAtom = atom({ plugin: 'agent-hub', key: 'ghSearch' } as const, null as HubGhSearch | null, { shape: 'gh-1' })
const libConfigAtom = atom({ plugin: 'agent-hub', key: 'libConfig' } as const, DEFAULT_LIB_CONFIG, { shape: 'libcfg-1' })
const libFilterAtom = atom({ plugin: 'agent-hub', key: 'libFilter' } as const, '')
const libExpandedAtom = atom({ plugin: 'agent-hub', key: 'libExpanded' } as const, [] as string[])

// ---------------------------------------------------------------- library

async function scanLibrary($: $) {
  try {
    const run = await $.process.run(['node', `${$.plugin.root}/scripts/library.mjs`, sessionCwd], { timeoutMs: 60_000 })
    const data = scriptJson(run) as Partial<HubLibrary> | null
    if (!Array.isArray(data?.items)) throw new Error('the scan printed no list')
    const items = data.items.filter(i => i && typeof i.id === 'string' && typeof i.kind === 'string' && typeof i.name === 'string')
    // A scan that stopped part way still shows what it found, with the reason.
    const error = typeof data.error === 'string' && data.error ? `library scan stopped early: ${clip(data.error, 160)}` : undefined
    await update($, libraryAtom, () => ({ at: Number(data.at) || Date.now(), items, ...(error ? { error } : {}) }))
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await update($, libraryAtom, prev => ({ at: Date.now(), items: prev?.items ?? [], error: `library scan failed: ${clip(message, 160)}` }))
  }
}

async function saveLib($: $, change: (c: HubLibConfig) => HubLibConfig) {
  const next = normalizeLibConfig(change(await read($, libConfigAtom)))
  await update($, libConfigAtom, () => next)
  await $.store.set('libConfig', next)
}

async function searchGithub($: $, query: string, topic: string) {
  const cfg = await read($, libConfigAtom)
  await update($, ghSearchAtom, prev => ({ query, topic, at: Date.now(), results: prev?.results ?? [], isLoading: true }))
  try {
    const run = await $.process.run(githubSearchArgs(query, topic, cfg.searchSuffix), { timeoutMs: 30_000 })
    const results = parseGithub(run.stdout, topic)
    await update($, ghSearchAtom, () => ({ query, topic, at: Date.now(), results, isLoading: false }))
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const why = /auth|login|401/i.test(message)
      ? 'GitHub CLI is not signed in. Run `gh auth login` in a terminal, then search again.'
      : /not found|ENOENT|spawn/i.test(message)
        ? 'GitHub CLI (gh) is not installed or not on PATH. Install it from cli.github.com.'
        : `GitHub search failed: ${clip(message, 160)}`
    await update($, ghSearchAtom, () => ({ query, topic, at: Date.now(), results: [], isLoading: false, error: why }))
  }
}

async function libraryCommand($: $, words: string) {
  await update($, tabAtom, () => 'library')
  await $.ui.open({ id: PANE, title: TITLE })
  if (!words) {
    await scanLibrary($)
    const lib = await read($, libraryAtom)
    const items = Array.isArray(lib?.items) ? lib.items : []
    const n = (k: string) => items.filter(i => i.kind === k).length
    return {
      text: `Library: ${n('plugin')} plugins, ${n('mod')} mods, ${n('skill')} skills, ${n('connector')} connectors, ${n('marketplace')} marketplaces, ${items.filter(i => i.repo).length} with a GitHub repo. Add words to search GitHub: /library <words>`,
    }
  }
  const cfg = await read($, libConfigAtom)
  await searchGithub($, words, cfg.topics[0] ?? '')
  const found = await read($, ghSearchAtom)
  if (found?.error) return { text: found.error }
  const top = (found?.results ?? []).slice(0, 5)
  return {
    text: top.length
      ? `On GitHub (#${found?.topic || 'any'}): ${top.map(r => `${r.repo} ★${r.stars}`).join(', ')}. The Library tab has links and install lines.`
      : 'No repositories found. Try another topic on the Library tab.',
  }
}


// ---------------------------------------------------------------- scanning

async function scan($: $) {
  if (await read($, scanningAtom)) return
  await update($, scanningAtom, () => true)
  try {
    const run = await $.process.run(['node', `${$.plugin.root}/scripts/scan.mjs`, '40', '14'], {
      timeoutMs: 60_000,
    })
    const data = cleanScan(scriptJson(run))
    await update($, scanAtom, () => data)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await update($, scanAtom, prev => ({
      scannedAt: Date.now(),
      sessions: prev?.sessions ?? [],
      btw: prev?.btw ?? [],
      error: `scan failed: ${clip(message, 160)}`,
    }))
  } finally {
    await update($, scanningAtom, () => false)
  }
}

async function syncAgents($: $) {
  const list = await $.agent.list().catch(() => [])
  if (list.length === 0) return
  await update($, liveAtom, prev => {
    const next = [...prev]
    for (const info of list) {
      const i = next.findIndex(a => a.id === info.id)
      if (i === -1) {
        next.push({
          id: info.id,
          description: info.description,
          type: info.type,
          model: '',
          status: info.status,
          lastTool: '',
          tools: 0,
          startedAt: Date.now(),
        })
      } else {
        const cur = next[i]
        if (cur) next[i] = { ...cur, status: info.status }
      }
    }
    return next.slice(-40)
  })
}

// ---------------------------------------------------------------- skills

let sessionCwd = ''

async function recommendSkills($: $, query: string, isSearch: boolean) {
  try {
    const args = ['node', `${$.plugin.root}/scripts/skills.mjs`, sessionCwd, query]
    let run: { stdout: string } | undefined
    if (!isWarming && (await isLocalReady($, 'useEmbeddings'))) {
      const cfg = await read($, localAtom)
      run = await $.process
        .run(args, {
          env: { AGENT_HUB_EMBED: JSON.stringify({ provider: cfg.provider, baseUrl: cfg.baseUrl, model: cfg.embedModel }) },
          timeoutMs: 15_000,
        })
        .catch(() => undefined)
    }
    run ??= await $.process.run(args, { timeoutMs: 30_000 })
    const out = (scriptJson(run) ?? {}) as Partial<Omit<HubSkills, 'at' | 'isSearch'>>
    await update($, skillsAtom, () => ({
      count: Number(out.count) || 0,
      bySource: out.bySource && typeof out.bySource === 'object' ? out.bySource : {},
      query,
      matches: Array.isArray(out.matches) ? out.matches.filter(m => m && typeof m.name === 'string') : [],
      at: Date.now(),
      isSearch,
      error: out.error,
    }))
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await update($, skillsAtom, prev => ({
      count: prev?.count ?? 0,
      bySource: prev?.bySource ?? {},
      query,
      matches: [],
      at: Date.now(),
      isSearch,
      error: `skill search failed: ${clip(message, 160)}`,
    }))
  }
}

// ---------------------------------------------------------------- tokens

let budgetWarned = 0
let lastCompactNudge = 0

async function scanTokens($: $) {
  const reduce = await read($, reduceAtom)
  try {
    const run = await $.process.run(['node', `${$.plugin.root}/scripts/tokens.mjs`, String(reduce.compactAt)], {
      timeoutMs: 300_000,
    })
    const raw = scriptJson(run) as Partial<HubTokens> | null
    if (!raw || typeof raw.days !== 'object' || raw.days === null || !Array.isArray(raw.files)) {
      throw new Error(raw?.error ?? 'the token scan printed something else')
    }
    const data: HubTokens = {
      scannedAt: raw.scannedAt ?? Date.now(),
      days: raw.days,
      files: raw.files,
      agents: raw.agents && typeof raw.agents === 'object' ? raw.agents : {},
      findings: Array.isArray(raw.findings) ? raw.findings : [],
      unusedSkills: Array.isArray(raw.unusedSkills) ? raw.unusedSkills : [],
      skillCount: Number(raw.skillCount) || 0,
      error: raw.error,
    }
    await update($, tokensAtom, () => data)
    await checkBudget($, data, reduce)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await update($, tokensAtom, prev =>
      prev ? { ...prev, error: `token scan failed: ${clip(message, 160)}` } : null,
    )
  }
}

const todayKey = () => dayKey(new Date())

const dayFraction = () => activeDayFraction(new Date())

async function checkBudget($: $, data: HubTokens, reduce: HubReduceConfig) {
  if (!reduce.budgetTokens && !reduce.budgetUsd) return
  const f = forecast(dailyTotals(data.days), todayKey(), dayFraction(), {
    tokens: reduce.budgetTokens,
    usd: reduce.budgetUsd,
  })
  const used = Math.max(
    reduce.budgetTokens ? f.todayTokens / reduce.budgetTokens : 0,
    reduce.budgetUsd ? f.todayUsd / reduce.budgetUsd : 0,
  )
  const level = used >= 1 ? 2 : used >= 0.8 ? 1 : 0
  if (level > budgetWarned) {
    budgetWarned = level
    $.ui.toast(
      `Agent Hub: ${Math.round(used * 100)} % of today's budget used (${fmtTokens(f.todayTokens)} tokens, ${fmtUsd(f.todayUsd)} est.)`,
    )
  }
}

async function trackMainTurn(
  $: $,
  usage?: {
    input_tokens?: number
    output_tokens?: number
    cache_creation_input_tokens?: number | null
    cache_read_input_tokens?: number | null
    model?: string
  },
) {
  const sess = await $.session.usage().catch(() => undefined)
  const context = sess?.context.tokens ?? 0
  await update($, liveUsageAtom, prev => ({
    input: prev.input + (usage?.input_tokens ?? 0),
    output: prev.output + (usage?.output_tokens ?? 0),
    cacheWrite: prev.cacheWrite + (usage?.cache_creation_input_tokens ?? 0),
    cacheRead: prev.cacheRead + (usage?.cache_read_input_tokens ?? 0),
    model: usage?.model ?? prev.model,
    mod: prev.mod,
    usd: sess?.cost?.usd ?? prev.usd,
    context,
  }))
  const reduce = await read($, reduceAtom)
  if (reduce.compactNudge && context > reduce.compactAt && Date.now() - lastCompactNudge > 20 * 60_000) {
    lastCompactNudge = Date.now()
    $.ui.toast(`Agent Hub: context is ${fmtTokens(context)} tokens. /compact would make every next turn cheaper.`)
  }
  // The mod's own auto-compact, run just after the turn ends (a compaction
  // is refused while a turn runs; a refusal just waits for the next turn).
  if (reduce.autoCompact && context > reduce.autoCompactAt) {
    $.clock.after(1500, () => {
      void $.session
        .compact(reduce.compactKeep ? { instructions: reduce.compactKeep } : undefined)
        .then(r => {
          if (!r.skip) $.ui.toast(`Agent Hub: compacted at ${fmtTokens(context)} tokens.`)
        })
        .catch(() => {})
    })
  }
}

async function saveStyle($: $, change: (c: HubStyleConfig) => HubStyleConfig) {
  const before = await read($, styleAtom)
  const next = normalizeStyle(change(before))
  await update($, styleAtom, () => next)
  await $.store.set('styleConfig', next)
  // The base style lives in the system prompt, fixed for a conversation: a
  // change goes out with the next conversation or compaction.
  if (baseStyleText(next) !== baseStyleText(before)) $.ui.invalidate('prompt.section')
}

async function saveReduce($: $, change: (c: HubReduceConfig) => HubReduceConfig) {
  const next = normalizeReduce(change(await read($, reduceAtom)))
  await update($, reduceAtom, () => next)
  await $.store.set('reduceConfig', next)
}

// ---------------------------------------------------------------- local AI

/** One call to the local model bridge; `undefined` on any failure. */
async function runLocal<T>($: $, action: string, req: object, timeoutMs = 4_000): Promise<T | undefined> {
  const cfg = await read($, localAtom)
  try {
    const run = await $.process.run(['node', `${$.plugin.root}/scripts/local-ai.mjs`, action], {
      stdin: JSON.stringify({ provider: cfg.provider, baseUrl: cfg.baseUrl, ...req }),
      timeoutMs,
    })
    const out = JSON.parse(run.stdout) as T & { isOk?: boolean; error?: string }
    return out.error ? undefined : out
  } catch {
    return undefined
  }
}

async function testLocal($: $) {
  const cfg = await read($, localAtom)
  const run = await $.process
    .run(['node', `${$.plugin.root}/scripts/local-ai.mjs`, 'status'], {
      stdin: JSON.stringify({ provider: cfg.provider, baseUrl: cfg.baseUrl }),
      timeoutMs: 6_000,
    })
    .catch(err => ({ stdout: JSON.stringify({ isOk: false, error: String(err) }) }))
  let out: { isOk?: boolean; ms?: number; models?: string[]; error?: string } = {}
  try {
    out = JSON.parse(run.stdout)
  } catch {
    out = { isOk: false, error: 'no answer' }
  }
  const models = out.models ?? []
  await update($, localStatusAtom, () => ({
    isOk: Boolean(out.isOk),
    ms: out.ms ?? 0,
    models,
    at: Date.now(),
    error: out.error,
  }))
  // Fill in sensible models the first time the server answers.
  if (out.isOk && (!cfg.model || !cfg.embedModel)) {
    const embed = models.find(m => /embed/i.test(m)) ?? ''
    const chat = models.find(m => !/embed/i.test(m)) ?? ''
    await saveLocal($, c => ({ ...c, model: c.model || chat, embedModel: c.embedModel || embed }))
  }
}

async function saveLocal($: $, change: (c: HubLocalConfig) => HubLocalConfig) {
  const before = await read($, localAtom)
  const next = normalizeLocal(change(before))
  await update($, localAtom, () => next)
  await $.store.set('localConfig', next)
  if (next.isOn && next.useEmbeddings && next.embedModel && !(before.isOn && before.useEmbeddings && before.embedModel)) {
    void warmEmbeddings($)
  }
}

const isLocalReady = async ($: $, feature: keyof HubLocalConfig) => {
  const cfg = await read($, localAtom)
  return cfg.isOn && Boolean(cfg[feature]) && Boolean(feature === 'useEmbeddings' ? cfg.embedModel : cfg.model)
}

let isWarming = false

/** Embeds every skill once, in the background; the first run can take minutes. */
async function warmEmbeddings($: $) {
  if (isWarming) return
  isWarming = true
  try {
    const cfg = await read($, localAtom)
    await $.process.run(['node', `${$.plugin.root}/scripts/skills.mjs`, sessionCwd, 'warm up'], {
      env: { AGENT_HUB_EMBED: JSON.stringify({ provider: cfg.provider, baseUrl: cfg.baseUrl, model: cfg.embedModel }) },
      timeoutMs: 1_800_000,
    })
    $.ui.toast('Agent Hub: skills indexed by meaning')
  } catch {
    // stays on keyword matching
  } finally {
    isWarming = false
  }
}

async function localClassify($: $, prompt: string) {
  const cfg = await read($, localAtom)
  const out = await runLocal<{ text: string }>(
    $,
    'chat',
    { model: cfg.model, prompt: LOCAL_CLASSIFIER_PROMPT + prompt.slice(0, 3000), maxTokens: 5, timeoutMs: 3_000 },
    4_000,
  )
  return out ? readTier(out.text) : undefined
}

let isDigesting = false

/** One local summary at a time; skipped when busy or off. */
async function digest($: $, key: string, text: string, ask: string) {
  if (isDigesting || !text.trim()) return
  isDigesting = true
  try {
    const cfg = await read($, localAtom)
    const out = await runLocal<{ text: string }>(
      $,
      'chat',
      { model: cfg.model, prompt: `${ask}\n\n${text.slice(-6000)}`, maxTokens: 60, timeoutMs: 30_000 },
      35_000,
    )
    if (out?.text) {
      const line = clip(out.text.replace(/^["'\s]+|["'\s]+$/g, ''), 200)
      await update($, digestsAtom, prev => {
        const next = { ...prev, [key]: { text: line, at: Date.now() } }
        const keys = Object.keys(next)
        return keys.length > 80 ? Object.fromEntries(keys.slice(-80).map(k => [k, next[k]!])) : next
      })
    }
  } finally {
    isDigesting = false
  }
}

/** Summaries of active and recent sessions, newest first, cached by activity. */
async function summarizeSessions($: $) {
  if (!(await isLocalReady($, 'useSummaries'))) return
  const data = await read($, scanAtom)
  const have = await read($, digestsAtom)
  for (const s of (data?.sessions ?? []).filter(x => x.status !== 'idle').slice(0, 6)) {
    const key = `s:${s.id}:${s.lastAt}`
    if (have[key]) continue
    await digest(
      $,
      key,
      `Title: ${s.title}\nLast prompt: ${s.lastPrompt}\nDoing now: ${s.doing}`,
      'In one short plain sentence, say where this coding session stands. No preamble.',
    )
  }
}

// ---------------------------------------------------------------- routing

async function saveConfig($: $, change: (c: HubRouteConfig) => HubRouteConfig) {
  const next = normalizeConfig(change(await read($, routeConfigAtom)))
  await update($, routeConfigAtom, () => next)
  await $.store.set('routeConfig', next)
}

type Decision = { model?: string; route?: Omit<HubRoute, 'at' | 'description' | 'parentModel'> }

async function decide($: $, prompt: string, parentModel: string, forced: boolean): Promise<Decision> {
  if (!forced && !(await read($, routerOnAtom))) return {}
  const config = await read($, routeConfigAtom)

  const rule = ruleTier(prompt, config.rules)
  let tier: HubTier | undefined = rule?.tier
  let how: HubRoute['how'] = forced ? 'quick' : 'rule'
  let reason = rule?.reason ?? ''

  if (tier === undefined && (await isLocalReady($, 'useClassifier'))) {
    const label = await localClassify($, prompt)
    if (label) {
      tier = label
      how = forced ? 'quick' : 'local'
      reason = `local model (${(await read($, localAtom)).model})`
    }
  }
  if (tier === undefined && config.useClassifier) {
    try {
      const label = await $.model.classify(CLASSIFIER_PREAMBLE + prompt.slice(0, 3000), CLASSIFIER_LABELS, {
        model: 'haiku',
      })
      if (label === 'simple' || label === 'standard' || label === 'complex') {
        tier = label
        how = forced ? 'quick' : 'classifier'
        reason = 'Haiku classifier'
      }
    } catch {
      // classifier unavailable: leave the spawn alone
    }
  }
  if (tier === undefined) return {}

  const model = pickModel(tier, parentModel, config)
  const kept =
    config.models[tier] === 'session'
      ? "this tier keeps the session's model"
      : config.neverUp
        ? 'already on the cheapest fitting model'
        : 'already on that model'
  return {
    model,
    route: { tier, model: model ?? parentModel, how, reason: model ? reason : `${reason}; ${kept}` },
  }
}

async function logRoute($: $, route: HubRoute) {
  await update($, routesAtom, prev => [route, ...prev].slice(0, 60))
}

// ---------------------------------------------------------------- agent links

const PLANNER_PROMPT = `You are the planning agent in a plan-then-build pipeline. You do not write product code.
Study the task and the codebase, then write a concrete, ordered implementation plan to the exact file path you are given.
The plan must name every file to create or change, what goes in each, and how to check the work.
End your final message with one line per file the builder must read, each starting with "FILE: " and an absolute path. Always include the plan file.`

const BUILDER_PROMPT = `You are the building agent in a plan-then-build pipeline. A planning agent has handed you a plan file and a list of files.
Read the plan first, follow it step by step, run whatever checks it names, and report what you built, what you verified and anything left undone.`

async function registerAgents($: $) {
  await $.agent.register({
    name: 'planner',
    description:
      'Planning agent: turns a task into a written implementation plan file, then hands it to agent-hub:builder.',
    prompt: PLANNER_PROMPT,
    model: 'fable',
    effort: 'medium',
    tools: ['Read', 'Glob', 'Grep', 'Write', 'WebFetch', 'WebSearch'],
  })
  await $.agent.register({
    name: 'builder',
    description: 'Building agent: implements a plan file handed over by agent-hub:planner and verifies it.',
    prompt: BUILDER_PROMPT,
    model: 'sonnet',
    effort: 'high',
  })
}

let hasRegisteredAgents = false

// The pipeline runs its two roles as general-purpose agents with the role
// prompt and model set on the spawn, so it never depends on the registered
// agent types (a reload drops those until they are registered again).
const PLANNER_SPAWN = { subagentType: 'general-purpose', model: 'fable' } as const
const BUILDER_SPAWN = { subagentType: 'general-purpose', model: 'sonnet' } as const

/** The planner's spawn: role prompt, the task and the plan path it must write. */
const plannerSpawn = (task: string, planFile: string) => ({
  ...PLANNER_SPAWN,
  description: `Plan: ${clip(task, 40)}`,
  prompt: `${PLANNER_PROMPT}\n\n${plannerPrompt(task, planFile)}`,
})

async function startPipeline($: $, task: string): Promise<string> {
  const id = newId()
  const planFile = joinPath(sessionCwd, '.agent-hub', 'handoffs', id, 'plan.md')
  const res = await $.agent.spawn(plannerSpawn(task, planFile))
  const link: HubLink = {
    id,
    kind: 'pipeline',
    task: task.slice(0, 4000),
    from: 'planner',
    to: 'builder',
    files: [planFile],
    stage: res.deny !== undefined ? 'failed' : 'planning',
    plannerId: res.deny === undefined ? res.agentId : undefined,
    planFile,
    note: res.deny !== undefined ? `Planner refused: ${res.deny}` : 'Planner is writing the plan',
    at: Date.now(),
  }
  await update($, linksAtom, prev => [link, ...prev].slice(0, 30))
  return res.deny !== undefined
    ? `Pipeline not started: ${res.deny}`
    : `Pipeline ${id} started. The planner writes ${planFile}, then the builder takes over.`
}

async function advanceLinks($: $, agentId: string, answer: string, isOk: boolean) {
  const links = await read($, linksAtom)
  const link = links.find(l => l.plannerId === agentId || l.builderId === agentId)
  if (!link) return

  const patch = (p: Partial<HubLink>) =>
    update($, linksAtom, prev => prev.map(l => (l.id === link.id ? { ...l, ...p } : l)))

  if (link.plannerId === agentId && link.stage === 'planning') {
    const hasPlan = link.planFile ? await $.fs.exists(link.planFile).catch(() => false) : false
    if (!isOk || !hasPlan) {
      await patch({ stage: 'failed', note: hasPlan ? 'Planner stopped early' : 'Planner wrote no plan file' })
      $.ui.toast(`Agent Hub: pipeline ${link.id} stopped, no plan to hand over`)
      return
    }
    const { prompt, files } = builderPrompt(link.task, link.planFile ?? '', answer)
    const res = await $.agent.spawn({
      ...BUILDER_SPAWN,
      description: `Build: ${clip(link.task, 40)}`,
      prompt: `${BUILDER_PROMPT}\n\n${prompt}`,
    })
    if (res.deny !== undefined) {
      await patch({ stage: 'failed', files, note: `Builder refused: ${res.deny}` })
      return
    }
    await patch({ stage: 'building', files, builderId: res.agentId, note: `Plan handed over with ${files.length} file(s)` })
    $.ui.toast(`Agent Hub: plan ready, builder started (${files.length} file(s) handed over)`)
    return
  }

  if (link.builderId === agentId) {
    const note = clip(answer, 220) || (isOk ? 'Finished' : 'Stopped')
    await patch({ stage: isOk ? 'done' : 'failed', note })
    $.ui.toast(`Agent Hub: ${link.kind === 'pipeline' ? 'pipeline' : 'handoff'} ${link.id} ${isOk ? 'finished' : 'stopped'}`)
    void $.ui.notify(`${link.to} ${isOk ? 'finished' : 'stopped'}: ${clip(link.task, 80)}`, { title: TITLE }).catch(() => {})
  }
}

/** What a command says when its hook threw: the reason, instead of going quiet. */
const commandFailed = (name: string, error: { kind?: string; message?: string } | undefined) => ({
  text: `Agent Hub: /${name} did not finish (${clip(String(error?.message ?? error?.kind ?? 'unknown reason'), 120)}). The rest of Claude Code is unaffected.`,
})

const AGENT_ALIASES: Record<string, string> = {
  builder: 'agent-hub:builder',
  planner: 'agent-hub:planner',
}

/** A text-only /quick job answered by the local model, or undefined. */
async function quickLocal($: $, task: string): Promise<string | undefined> {
  if (!(await isLocalReady($, 'useLocalTier')) || !isLocalJob(task)) return undefined
  const cfg = await read($, localAtom)
  const out = await runLocal<{ text: string; usage?: { input: number; output: number } }>(
    $,
    'chat',
    { model: cfg.model, prompt: task, maxTokens: 800, timeoutMs: 90_000 },
    95_000,
  )
  if (!out?.text) return undefined
  await logRoute($, {
    at: Date.now(),
    description: `Quick: ${clip(task, 40)}`,
    tier: 'simple',
    model: `local:${cfg.model}`,
    parentModel: (await read($, liveUsageAtom)).model || 'session',
    how: 'local',
    reason: 'text-only job, answered on this computer',
    estimate: { tokens: (out.usage?.input ?? 0) + (out.usage?.output ?? 0), usd: 0, basis: 'local model, no API cost' },
  })
  return out.text
}

const quick = async ($: $, task: string) => {
  await update($, tabAtom, () => 'router')
  return $.agent.spawn({ description: `Quick: ${clip(task, 40)}`, prompt: task })
}

// ---------------------------------------------------------------- the pane


/** What the pane's buttons and fields ask the module to do. */
export type PaneActions = {
  scan: () => Promise<void>
  startPipeline: (task: string) => Promise<string>
  quick: (task: string) => Promise<void>
  searchSkills: (query: string) => Promise<void>
  saveConfig: (change: (c: HubRouteConfig) => HubRouteConfig) => Promise<void>
  saveReduce: (change: (c: HubReduceConfig) => HubReduceConfig) => Promise<void>
  saveStyle: (change: (c: HubStyleConfig) => HubStyleConfig) => Promise<void>
  saveLocal: (change: (c: HubLocalConfig) => HubLocalConfig) => Promise<void>
  testLocal: () => Promise<void>
  scanTokens: () => Promise<void>
  scanLibrary: () => Promise<void>
  saveLib: (change: (c: HubLibConfig) => HubLibConfig) => Promise<void>
  searchGithub: (query: string, topic: string) => Promise<void>
}

const FAMILY_LABEL: Record<ModelFamily, string> = {
  fable: 'Fable',
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  local: 'Local',
  other: 'Other',
}

const bar = (share: number, width: number) => {
  const n = Math.max(0, Math.min(width, Math.round(share * width)))
  return '█'.repeat(n) + '░'.repeat(width - n)
}

const TIER_HINT: Record<HubTier, string> = {
  simple: 'lookups, searches, summaries, one-line edits',
  standard: 'features, tests, clear bugs',
  complex: 'architecture, security, graphics, anything ambiguous',
}

const MODEL_LABEL: Record<HubModelChoice, string> = {
  haiku: 'Haiku',
  sonnet: 'Sonnet',
  opus: 'Opus',
  fable: 'Fable',
  session: "Session's model",
}

const GLYPH: Record<string, string> = {
  active: '●',
  working: '◉',
  running: '◉',
  pending: '◌',
  planning: '◉',
  building: '◉',
  recent: '◐',
  idle: '○',
  stopped: '○',
  done: '✓',
  completed: '✓',
  failed: '✕',
  killed: '✕',
}

const tone = (s: string) =>
  s === 'active' || s === 'working' || s === 'running' || s === 'building' || s === 'planning'
    ? 'success'
    : s === 'recent' || s === 'pending'
      ? 'warning'
      : s === 'failed' || s === 'killed'
        ? 'error'
        : 'inactive'

export async function drawPane($: $, e: RenderInput<'Pane'>, act: PaneActions) {
  const { Box, Text, Button, Input, Select, Link } = $.ui.resolve(e)
  // A checkbox row: one Button whose label starts with ☑ or ☐.
  const check = (key: string, on: boolean, label: string, press: () => unknown) => (
    <Button key={key} plain onPress={() => void press()}>
      {on ? '☑' : '☐'} {label}
    </Button>
  )
  const width = Math.max(34, e.props.bodyColumns ?? 60)
  // pane padding (2) + hanging indent (2)
  const inner = width - 4

  const tab = await read($, tabAtom)
  const data = await read($, scanAtom)
  const live = await read($, liveAtom)
  const links = await read($, linksAtom)
  const routes = await read($, routesAtom)
  const skills = await read($, skillsAtom)
  const btwLive = await read($, btwLiveAtom)
  const config = await read($, routeConfigAtom)
  const isRouterOn = await read($, routerOnAtom)
  const isScanning = await read($, scanningAtom)
  const showIdle = await read($, showIdleAtom)
  const tokens = await read($, tokensAtom)
  const style = await read($, styleAtom)
  const lastKind = await read($, lastKindAtom)
  const reduce = await read($, reduceAtom)
  const local = await read($, localAtom)
  const localStatus = await read($, localStatusAtom)
  const digests = await read($, digestsAtom)
  const liveUsage = await read($, liveUsageAtom)
  const library = await read($, libraryAtom)
  const ghSearch = await read($, ghSearchAtom)
  const libConfig = await read($, libConfigAtom)
  const libFilter = await read($, libFilterAtom)
  const libExpanded = await read($, libExpandedAtom)
  const totals = tokens ? dailyTotals(tokens.days) : []
  const fc = forecast(totals, todayKey(), dayFraction(), { tokens: reduce.budgetTokens, usd: reduce.budgetUsd })

  const sessions = (data?.sessions ?? []).filter(s => !s.isArchived)
  const liveSessions = sessions.filter(s => s.status === 'active').length
  const workingElsewhere = sessions.flatMap(s => s.subagents.filter(a => a.status === 'working')).length
  const workingHere = live.filter(a => a.status === 'running' || a.status === 'pending').length
  const openLinks = links.filter(l => l.stage === 'planning' || l.stage === 'building' || l.stage === 'running').length
  const routedDown = routes.filter(r => r.how !== 'pinned' && r.how !== 'skipped' && r.model !== r.parentModel).length
  const btwCount = btwLive.length + (data?.btw?.length ?? 0)

  // ------------------------------------------------------------ pieces

  // Vertical rhythm, in rows: 0 inside a card, 1 between cards of a group,
  // 2 above a heading and 0 below it, so a heading belongs to what it labels.
  const section = (title: string, count?: number | string, isFirst = false) => (
    <Box marginTop={isFirst ? 0 : 2}>
      <Text bold color="claude">
        {title}
      </Text>
      {count !== undefined && <Text dimColor> {count}</Text>}
    </Box>
  )

  const empty = (text: string) => (
    <Box paddingLeft={2}>
      <Text dimColor italic>
        {text}
      </Text>
    </Box>
  )

  /** Sibling cards with one quiet row between them. */
  const stack = (items: RenderElement[]) =>
    items.length === 0 ? null : (
      <Box flexDirection="column" rowGap={1}>
        {items}
      </Box>
    )

  /**
   * One task, drawn the way Claude Code draws its own: a coloured mark, the
   * title, and detail lines hanging under the title's first letter. Space
   * between entries separates tasks, so no frame is needed.
   */
  const card = (
    key: string,
    status: string,
    title: string,
    right: string,
    lines: RenderChildren,
  ) => (
    <Box key={key} flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between">
        <Text wrap="truncate-end">
          <Text color={tone(status)}>{GLYPH[status] ?? '•'} </Text>
          <Text bold={tone(status) !== 'inactive'}>{clip(title, inner - right.length - 2)}</Text>
        </Text>
        <Text dimColor tabular>
          {right}
        </Text>
      </Box>
      <Box flexDirection="column" paddingLeft={2}>
        {lines}
      </Box>
    </Box>
  )

  const meta = (text: string) => (
    <Text dimColor wrap="truncate-end">
      {clip(text, inner)}
    </Text>
  )

  /** What a card is doing, under it the way Claude Code shows a tool's result. */
  const activity = (label: string, text: string, tool?: string) => {
    if (!text) return null
    const svc = tool ? serviceOf(tool) : undefined
    return (
      <Text wrap="truncate-end">
        <Text dimColor>⎿ </Text>
        {svc && <Text color={svc.color}>{svc.glyph} </Text>}
        <Text dimColor>{label ? `${label} ` : ''}</Text>
        {clip(text, inner - label.length - (svc ? 6 : 4))}
      </Text>
    )
  }

  /** The services a card's agent reached, each with its symbol. */
  const reached = (list: Service[]) =>
    list.length === 0 ? null : (
      <Text wrap="truncate-end">
        <Text dimColor>via </Text>
        {list.slice(0, 6).map((s, i) => (
          <Text key={`svc-${s.id}`}>
            {i > 0 ? <Text dimColor> · </Text> : ''}
            <Text color={s.color}>{s.glyph}</Text> {s.label}
          </Text>
        ))}
        {list.length > 6 ? <Text dimColor> +{list.length - 6}</Text> : ''}
      </Text>
    )

  // A tab taken off the bar on the Library tab's Customise section is not
  // drawn, unless it is the one open now.
  const tabButton = (id: HubTab, label: string, hotkey: string) =>
    libConfig.hiddenTabs.includes(id) && tab !== id ? null : (
    <Button
      key={`tab-${id}`}
      hotkey={hotkey}
      variant={tab === id ? 'primary' : 'secondary'}
      onPress={() => update($, tabAtom, () => id)}
    >
      {label}
    </Button>
  )

  // ------------------------------------------------------------ header

  // Header rhythm: one row of air above the title, the stats hugging the title
  // they describe, one row before the tabs, the rule under the tabs as their
  // underline, then one row before the body.
  const working = workingHere + workingElsewhere
  const header = (
    <Box flexDirection="column" paddingTop={1}>
      <Box flexDirection="row" justifyContent="space-between">
        <Text bold color="claude" size="heading">
          ✻ Agent Hub
        </Text>
        <Text dimColor tabular>
          {isScanning ? 'scanning…' : data ? `updated ${ago(data.scannedAt)} ago` : 'starting…'}
        </Text>
      </Box>
      {/* Stats wrap as whole items instead of being cut off at the pane's edge. */}
      <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
        <Text color="success" tabular>
          ● {liveSessions} live
        </Text>
        <Text color={working ? 'success' : 'inactive'} tabular>
          ◉ {working} agent{working === 1 ? '' : 's'} working
        </Text>
        <Text color={openLinks ? 'claude' : 'inactive'} tabular>
          ⇄ {openLinks} handoff{openLinks === 1 ? '' : 's'}
        </Text>
        <Text color={isRouterOn ? 'claude' : 'inactive'} tabular>
          ↘ {routedDown} routed cheaper
        </Text>
        <Text color={fc.budgetShare !== undefined && fc.budgetShare >= 1 ? 'warning' : 'claude'} tabular>
          ◈ {tokens ? fmtTokens(fc.todayTokens) : '…'} tokens today
        </Text>
      </Box>
      <Box marginTop={1} flexDirection="row" flexWrap="wrap" columnGap={1} rowGap={1}>
        {tabButton('sessions', `Sessions ${sessions.filter(s => s.status !== 'idle').length}`, '1')}
        {tabButton('agents', `Agents ${workingHere + workingElsewhere}`, '2')}
        {tabButton('links', `Links ${openLinks}`, '3')}
        {tabButton('router', `Router ${isRouterOn ? 'on' : 'off'}`, '4')}
        {tabButton('skills', 'Skills', '5')}
        {tabButton('btw', `Btw ${btwCount}`, '6')}
        {tabButton('tokens', `Tokens ${tokens ? fmtUsd(fc.todayUsd) : ''}`, '7')}
        {tabButton('style', 'Style', '8')}
        {tabButton('library', `Library ${library?.items?.length ? library.items.filter(i => i.kind !== 'skill').length : ''}`.trim(), '9')}
      </Box>
      <Text dimColor>{'─'.repeat(Math.max(10, width - 2))}</Text>
    </Box>
  )

  // ------------------------------------------------------------ tabs

  const sessionCard = (s: HubSession) => {
    const busy = s.subagents.filter(a => a.status === 'working')
    const where = `${folderOf(s.cwd)}${s.branch ? ` (${s.branch})` : ''}${s.model ? ` · ${shortModel(s.model)}` : ''}`
    return card(
      `s-${s.id}`,
      s.status,
      s.title,
      `${s.source === 'desktop' ? 'Desktop' : s.source === 'sdk' ? 'SDK' : 'Terminal'} · ${ago(s.lastAt)}`,
      <Box flexDirection="column">
        {activity(s.status === 'idle' ? 'last' : 'now', s.doing, s.doingTool)}
        {digests[`s:${s.id}:${s.lastAt}`] && activity('summary', digests[`s:${s.id}:${s.lastAt}`]!.text)}
        {meta(where)}
        {reached(servicesOf([...(s.tools ?? []), ...s.subagents.flatMap(a => a.tools ?? [])]))}
        {busy.length > 0 && (
          <Text color="success" wrap="truncate-end">
            ◉ {busy.length} agent{busy.length === 1 ? '' : 's'}: {clip(busy.map(a => a.description || a.type).join(', '), inner - 14)}
          </Text>
        )}
      </Box>,
    )
  }

  let body: RenderChildren

  if (tab === 'sessions') {
    const active = sessions.filter(s => s.status === 'active')
    const recent = sessions.filter(s => s.status === 'recent')
    const idle = sessions.filter(s => s.status === 'idle')
    body = (
      <Box flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between">
          <Text dimColor tabular>
            {data ? `${data.total ?? sessions.length} sessions in the last 14 days` : 'Reading sessions…'}
          </Text>
          <Button key="refresh" hotkey="r" plain onPress={() => act.scan()}>
            {isScanning ? 'Scanning…' : '↻ Refresh'}
          </Button>
        </Box>
        {data?.error && <Text color="error">{data.error}</Text>}
        {section('Active now', active.length)}
        {active.length === 0 && empty('Nothing running this minute.')}
        {stack(active.map(sessionCard))}
        {recent.length > 0 && section('Earlier this hour', recent.length)}
        {stack(recent.map(sessionCard))}
        {idle.length > 0 && (
          <Box marginTop={1}>
            <Button key="idle" plain onPress={() => update($, showIdleAtom, v => !v)}>
              {showIdle ? '▾ Hide' : '▸ Show'} {idle.length} idle session{idle.length === 1 ? '' : 's'}
            </Button>
          </Box>
        )}
        {showIdle && stack(idle.slice(0, 25).map(sessionCard))}
        <Box marginTop={2}>
          <Text dimColor>
            Covers Claude Code in the terminal and the desktop app. Chats on claude.ai are stored online, so this
            computer can't read them.
          </Text>
        </Box>
      </Box>
    )
  } else if (tab === 'agents') {
    const others = sessions.flatMap(s => s.subagents.map(a => ({ ...a, session: s.title })))
    const othersWorking = others.filter(a => a.status === 'working')
    const othersRecent = others
      .filter(a => a.status !== 'working')
      .sort((a, b) => b.lastAt - a.lastAt)
      .slice(0, 8)
    body = (
      <Box flexDirection="column">
        {section('In this session', live.length, true)}
        {live.length === 0 && empty('No agents started here yet.')}
        {stack([...live]
          .reverse()
          .slice(0, 10)
          .map(a =>
            card(
              `l-${a.id}`,
              a.status,
              a.description || a.type,
              shortModel(a.model),
              <Box flexDirection="column">
                {meta(`${a.type || 'agent'} · ${a.tools} tool call${a.tools === 1 ? '' : 's'} · started ${ago(a.startedAt)} ago`)}
                {activity('last', a.lastTool, a.lastToolKey)}
                {reached(servicesOf(a.toolNames))}
              </Box>,
            ),
          ))}
        {section('Working in other sessions', othersWorking.length)}
        {othersWorking.length === 0 && empty('All quiet elsewhere.')}
        {stack(othersWorking.map(a =>
          card(
            `o-${a.id}`,
            a.status,
            a.description || a.type,
            shortModel(a.model),
            <Box flexDirection="column">
              {meta(`${a.type} in “${clip(a.session, 40)}” · ${ago(a.lastAt)}`)}
              {activity('now', a.doing, a.doingTool)}
              {reached(servicesOf(a.tools))}
            </Box>,
          ),
        ))}
        {othersRecent.length > 0 && section('Recently finished', othersRecent.length)}
        {stack(othersRecent.map(a =>
          card(
            `r-${a.id}`,
            a.status,
            a.description || a.type,
            [shortModel(a.model), ago(a.lastAt)].filter(Boolean).join(' · '),
            meta(`${a.type} in “${clip(a.session, 40)}”`),
          ),
        ))}
      </Box>
    )
  } else if (tab === 'links') {
    body = (
      <Box flexDirection="column">
        {section('Start a plan → build pipeline', undefined, true)}
        <Box paddingLeft={2} flexDirection="column">
          <Input
            key="pipeline"
            label="Task "
            placeholder="Describe it, then press Enter"
            submitLabel="start"
            onSubmit={task => {
              if (task.trim()) void act.startPipeline(task.trim())
            }}
          />
          <Text dimColor>
            The planner (Fable) writes a plan file. When it finishes, the plan and every file it lists go to the
            builder (Sonnet). Any Agent call described “Pipeline: …” starts one too.
          </Text>
        </Box>
        {section('Handoffs', links.length)}
        {links.length === 0 && empty('No agents have handed anything over yet.')}
        {stack(links.map(l =>
          card(
            `k-${l.id}`,
            l.stage,
            clip(l.task, 120),
            l.stage,
            <Box flexDirection="column">
              <Text wrap="truncate-end">
                <Text color="claude">{l.from}</Text>
                <Text dimColor> ──⇢ </Text>
                <Text color="claude">{l.to}</Text>
                <Text dimColor>
                  {'  '}
                  {l.files.length} file{l.files.length === 1 ? '' : 's'} · {ago(l.at)} ago
                </Text>
              </Text>
              {l.files.slice(0, 4).map(f => (
                <Text dimColor wrap="truncate-start">
                  {'  '}
                  {f}
                </Text>
              ))}
              {activity('', l.note)}
            </Box>,
          ),
        ))}
      </Box>
    )
  } else if (tab === 'router') {
    const options = MODEL_CHOICES.map(m => ({ value: m, label: MODEL_LABEL[m] }))
    body = (
      <Box flexDirection="column">
        {section('Routing', undefined, true)}
        <Box flexDirection="column" paddingLeft={2}>
          <Box flexDirection="row" justifyContent="space-between">
            <Text>
              Subagents that name no model are{' '}
              <Text bold color={isRouterOn ? 'success' : 'inactive'}>
                {isRouterOn ? 'routed' : 'left alone'}
              </Text>
            </Text>
            <Button
              key="router-toggle"
              hotkey="t"
              onPress={async () => {
                const next = !(await read($, routerOnAtom))
                await update($, routerOnAtom, () => next)
                await $.store.set('routerOn', next)
              }}
            >
              {isRouterOn ? 'Turn off' : 'Turn on'}
            </Button>
          </Box>
          <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
            {check('never-up', config.neverUp, "Never use a stronger model than the session's", () => act.saveConfig(c => ({ ...c, neverUp: !c.neverUp })))}
          </Box>
          {check('classifier', config.useClassifier, 'Ask a Haiku classifier when the wording is unclear', () => act.saveConfig(c => ({ ...c, useClassifier: !c.useClassifier })))}
        </Box>

        {section('Local model', local.isOn ? (localStatus?.isOk ? `✓ ${localStatus.ms} ms` : localStatus ? '✕ not answering' : 'not tested') : 'off')}
        <Box flexDirection="column" paddingLeft={2}>
          <Box flexDirection="row" justifyContent="space-between">
            <Text>
              {local.isOn ? 'Using' : 'Not using'} a model on this computer{local.isOn && local.model ? `: ${local.model}` : ''}
            </Text>
            <Button
              key="local-toggle"
              onPress={async () => {
                await act.saveLocal(c => ({ ...c, isOn: !c.isOn }))
                if (!local.isOn) await act.testLocal()
              }}
            >
              {local.isOn ? 'Turn off' : 'Turn on'}
            </Button>
          </Box>
          <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
            <Select
              key="local-provider"
              options={[
                { value: 'ollama', label: 'Ollama' },
                { value: 'openai', label: 'LM Studio / OpenAI-compatible' },
              ]}
              value={local.provider}
              onSelect={v => act.saveLocal(c => ({ ...c, provider: v === 'openai' ? 'openai' : 'ollama', baseUrl: BASE_URLS[v === 'openai' ? 'openai' : 'ollama'] }))}
            />
            <Button key="local-test" plain onPress={() => act.testLocal()}>
              ↻ Test connection
            </Button>
          </Box>
          <Input
            key="local-url"
            label="Address "
            placeholder={local.baseUrl}
            submitLabel="save"
            onSubmit={url => {
              if (url.trim()) void act.saveLocal(c => ({ ...c, baseUrl: url.trim() })).then(() => act.testLocal())
            }}
          />
          {localStatus && !localStatus.isOk && (
            <Text color="warning" wrap="wrap">
              {localStatus.error ?? 'No answer'}. Everything falls back to the normal behaviour.
            </Text>
          )}
          {localStatus?.isOk && localStatus.models.length > 0 && (
            <Box flexDirection="column">
              <Box flexDirection="row" justifyContent="space-between">
                <Text dimColor>Chat model</Text>
                <Select
                  key="local-model"
                  options={localStatus.models.filter(m => !/embed/i.test(m)).map(m => ({ value: m, label: m }))}
                  value={local.model}
                  onSelect={v => act.saveLocal(c => ({ ...c, model: String(v) }))}
                />
              </Box>
              <Box flexDirection="row" justifyContent="space-between">
                <Text dimColor>Embedding model</Text>
                <Select
                  key="local-embed"
                  options={localStatus.models.map(m => ({ value: m, label: m }))}
                  value={local.embedModel}
                  onSelect={v => act.saveLocal(c => ({ ...c, embedModel: String(v) }))}
                />
              </Box>
            </Box>
          )}
          {(
            [
              ['useClassifier', 'Classify unclear subagent tasks locally before asking Haiku'],
              ['useEmbeddings', 'Match skills by meaning (embeddings), not just words'],
              ['useSummaries', 'One-line summaries of active sessions'],
              ['useDigests', 'One-line digests of finished agents'],
              ['useLocalTier', 'Answer text-only /quick jobs locally (rewrite, summarise, name ideas)'],
            ] as const
          ).map(([k, label]) => check(`local-${k}`, local[k], label, () => act.saveLocal(c => ({ ...c, [k]: !c[k] }))))}
          <Text dimColor wrap="wrap">
            Planner and builder agents stay on Claude: local models can't use Claude Code's tools. Only localhost
            addresses are accepted.
          </Text>
        </Box>

        {section('Model for each tier')}
        {stack(TIERS.map(t => (
          <Box key={`tier-${t}`} flexDirection="column" paddingLeft={2}>
            <Box flexDirection="row" justifyContent="space-between">
              <Text bold>{t.charAt(0).toUpperCase() + t.slice(1)}</Text>
              <Select
                key={`model-${t}`}
                options={options}
                value={config.models[t]}
                onSelect={value =>
                  act.saveConfig(c => ({ ...c, models: { ...c.models, [t]: value as HubModelChoice } }))
                }
              />
            </Box>
            <Text dimColor wrap="truncate-end">
              {TIER_HINT[t]}
            </Text>
          </Box>
        )))}

        {section('Your rules', config.rules.length)}
        <Box paddingLeft={2} flexDirection="column">
          <Input
            key="rule"
            label="Add "
            placeholder="word = simple, standard or complex"
            submitLabel="add"
            onSubmit={text => {
              const rule = parseRule(text)
              if (!rule) {
                $.ui.toast('Agent Hub: write a rule as  word = simple | standard | complex')
                return
              }
              void act.saveConfig(c => ({ ...c, rules: [...c.rules.filter(r => r.word !== rule.word), rule] }))
            }}
          />
          <Text dimColor>Checked before the built-in rules, so a word here always wins.</Text>
          {config.rules.map((r, i) => (
            <Box key={`rule-${i}`} flexDirection="row" justifyContent="space-between">
              <Text>
                “{r.word}” <Text dimColor>→</Text> <Text bold>{r.tier}</Text>{' '}
                <Text dimColor>({MODEL_LABEL[config.models[r.tier]]})</Text>
              </Text>
              <Button
                key={`rule-del-${r.word}`}
                plain
                onPress={() => act.saveConfig(c => ({ ...c, rules: c.rules.filter(x => x.word !== r.word) }))}
              >
                ✕
              </Button>
            </Box>
          ))}
        </Box>

        {section('Quick task')}
        <Box paddingLeft={2}>
          <Input
            key="quick"
            label="Run "
            placeholder="a task on the cheapest model that fits"
            submitLabel="run"
            onSubmit={task => {
              if (task.trim()) void act.quick(task.trim())
            }}
          />
        </Box>

        {section('Decisions', `${routedDown} of ${routes.length} moved cheaper`)}
        {routes.length === 0 && empty('No subagents spawned yet this session.')}
        {routes.slice(0, 15).map((r, i) => (
          <Box key={`d-${i}-${r.at}`} flexDirection="column" paddingLeft={2}>
            <Text wrap="truncate-end">
              <Text dimColor tabular>{ago(r.at).padStart(3)} </Text>
              <Text bold>{r.tier}</Text>
              <Text dimColor> → </Text>
              <Text color={r.model !== r.parentModel && r.how !== 'pinned' ? 'success' : undefined}>
                {shortModel(r.model) || 'own model'}
              </Text>
              <Text dimColor> {clip(r.description, inner - 26)}</Text>
            </Text>
            <Text dimColor wrap="truncate-end">
              {'    '}
              {r.how}: {r.reason}
              {r.estimate ? ` · predicted ~${fmtTokens(r.estimate.tokens)} tokens, ${fmtUsd(r.estimate.usd)}` : ''}
            </Text>
          </Box>
        ))}
      </Box>
    )
  } else if (tab === 'skills') {
    const by = skills?.bySource ?? {}
    body = (
      <Box flexDirection="column">
        <Box paddingLeft={0} flexDirection="column">
          <Input
            key="skill-search"
            label="Find a skill for "
            placeholder="what you're about to do"
            submitLabel="search"
            onSubmit={q => {
              if (q.trim()) void act.searchSkills(q.trim())
            }}
          />
          <Text dimColor tabular>
            {skills
              ? [
                  `${skills.count} skills`,
                  by.installed ? `${by.installed} installed` : '',
                  by.project ? `${by.project} in this project` : '',
                  by.plugin ? `${by.plugin} from plugins` : '',
                  by.archived ? `${by.archived} archived` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'Each prompt sent is matched against every skill on this computer.'}
          </Text>
        </Box>
        {skills?.error && <Text color="error">{skills.error}</Text>}
        {section(skills?.isSearch ? 'Matches for' : 'Fits the last prompt', skills ? `“${clip(skills.query, 50)}”` : undefined)}
        {!skills && empty('Send a prompt or search above.')}
        {skills && skills.matches.length === 0 && empty('No skill matches those words.')}
        {stack((skills?.matches ?? []).slice(0, 8).map((m, i) =>
          card(
            `sk-${m.name}`,
            m.source === 'archived' ? 'recent' : i === 0 ? 'active' : 'idle',
            m.source === 'archived' ? m.name : `/${m.name}`,
            m.source,
            <Box flexDirection="column">
              <Text dimColor wrap="wrap">
                {clip(m.description, inner * 2)}
              </Text>
              <Text wrap="truncate-end">
                <Text dimColor>⎿ </Text>
                <Text dimColor>{m.byMeaning ? 'matched by meaning' : 'matched words '}</Text>
                {m.byMeaning ? (m.why.length ? ` · words: ${m.why.join(', ')}` : '') : m.why.join(', ')}
              </Text>
              {m.source === 'archived' && (
                <Text color="warning" wrap="truncate-end">
                  Archived. Restore: mv ~/claude-skills-archive/{m.folder} ~/.claude/skills/
                </Text>
              )}
            </Box>,
          ),
        ))}
      </Box>
    )
  } else if (tab === 'tokens') {
    const today = todayKey()
    const weekAgo = dayKey(new Date(Date.now() - 7 * 86400_000))
    const week = totals.filter(d => d.day > weekAgo)
    const sum = (list: typeof totals) => ({
      tokens: list.reduce((a, d) => a + d.tokens, 0),
      usd: list.reduce((a, d) => a + d.usd, 0),
    })
    const w = sum(week)
    const m = sum(totals)
    const byFam = tokens ? sumDays(
      Object.fromEntries(Object.entries(tokens.days)) as Parameters<typeof sumDays>[0],
      '0000',
    ) : {}
    const famRows = FAMILIES.filter(f => byFam[f]).map(f => ({
      f,
      tokens: totalOf(byFam[f]!),
      usd: costOf(byFam[f]!, f),
      u: byFam[f]!,
    }))
    const famMax = Math.max(1, ...famRows.map(r => r.usd))
    const last14 = totals.slice(-14)
    const dayMax = Math.max(1, ...last14.map(d => d.usd))
    const routedSaving = live.reduce((acc, a) => {
      const route = routes.find(r => r.description === a.description && r.model !== r.parentModel && r.how !== 'pinned')
      const run = tokens?.agents[a.id]
      return route && run ? acc + routingSaving(run.usage, run.model || a.model, route.parentModel) : acc
    }, 0)
    const findings = reduce.wasteFinder ? tokens?.findings ?? [] : []
    const unused = tokens?.unusedSkills ?? []
    const findingsSaving = findings.reduce((a, f) => a + f.saving, 0)
    const toggle = (
      k: 'wasteFinder' | 'compactNudge' | 'briefWarn' | 'outputCaps' | 'localOffload' | 'autoCompact' | 'blockEngineCompact',
      label: string,
    ) =>
      check(`red-${k}`, reduce[k], label, () => act.saveReduce(c => ({ ...c, [k]: !c[k] })))
    const amount = (k: 'compactAt' | 'autoCompactAt' | 'briefMaxTokens' | 'budgetTokens' | 'budgetUsd', label: string, hint: string) => (
      <Input
        key={`amt-${k}`}
        label={`${label} `}
        placeholder={reduce[k] ? (k === 'budgetUsd' ? `$${reduce[k]}` : fmtTokens(reduce[k])) : hint}
        submitLabel="set"
        onSubmit={text => {
          const n = parseAmount(text)
          if (n === undefined) {
            $.ui.toast('Agent Hub: write an amount like 150k, 2M or $5')
            return
          }
          void act.saveReduce(c => ({ ...c, [k]: n }))
        }}
      />
    )
    body = (
      <Box flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between">
          <Text dimColor tabular>
            {tokens ? `Counted from every transcript on this computer · ${ago(tokens.scannedAt)} ago` : 'Counting tokens… the first scan reads every transcript once.'}
          </Text>
          <Button key="tok-refresh" plain onPress={() => act.scanTokens()}>
            ↻ Refresh
          </Button>
        </Box>
        {tokens?.error && <Text color="error">{tokens.error}</Text>}

        {section('Spend')}
        <Box flexDirection="column" paddingLeft={2}>
          {(
            [
              ['Today', fc.todayTokens, fc.todayUsd],
              ['Last 7 days', w.tokens, w.usd],
              ['Last 30 days', m.tokens, m.usd],
            ] as const
          ).map(([label, t, usd]) => (
            <Box key={`sp-${label}`} flexDirection="row" justifyContent="space-between">
              <Text>{label}</Text>
              <Text tabular>
                {fmtTokens(t).padStart(6)} tokens <Text dimColor>·</Text> {fmtUsd(usd).padStart(7)}
              </Text>
            </Box>
          ))}
          <Text dimColor tabular>
            This session: {fmtTokens(totalOf(liveUsage))} tokens{liveUsage.usd ? `, ${fmtUsd(liveUsage.usd)} by /cost` : ''}
            {liveUsage.context ? ` · context ${fmtTokens(liveUsage.context)}` : ''}
          </Text>
        </Box>

        {section('Forecast')}
        <Box flexDirection="column" paddingLeft={2}>
          <Box flexDirection="row" justifyContent="space-between">
            <Text>Today, at this pace</Text>
            <Text tabular>
              {fmtTokens(fc.endOfDayTokens)} tokens · {fmtUsd(fc.endOfDayUsd)}
            </Text>
          </Box>
          <Box flexDirection="row" justifyContent="space-between">
            <Text>Next 30 days</Text>
            <Text tabular>
              {fmtTokens(fc.next30Tokens)} tokens · {fmtUsd(fc.next30Usd)}
            </Text>
          </Box>
          {fc.budgetShare !== undefined && (
            <Text color={fc.budgetShare >= 1 ? 'warning' : undefined} tabular>
              On course for {Math.round(fc.budgetShare * 100)} % of the daily budget
            </Text>
          )}
          <Text dimColor wrap="wrap">
            Blends today's pace with the last 7 days. Each subagent also gets its own prediction on the Router tab before it runs.
          </Text>
          {last14.length > 1 && (
            <Box flexDirection="column" marginTop={1}>
              {last14.map(d => (
                <Text key={`day-${d.day}`} tabular wrap="truncate-end">
                  <Text dimColor>{d.day.slice(5)} </Text>
                  <Text color={d.day === today ? 'claude' : 'inactive'}>{bar(d.usd / dayMax, Math.max(8, inner - 22))}</Text>
                  <Text dimColor> {fmtUsd(d.usd)}</Text>
                </Text>
              ))}
            </Box>
          )}
        </Box>

        {section('By model', 'last 30 days')}
        {famRows.length === 0 && empty('No usage counted yet.')}
        {famRows.sort((a, b) => b.usd - a.usd).map(r => (
          <Box key={`fam-${r.f}`} flexDirection="column" paddingLeft={2}>
            <Box flexDirection="row" justifyContent="space-between">
              <Text bold>{FAMILY_LABEL[r.f]}</Text>
              <Text tabular>
                {fmtTokens(r.tokens)} tokens · {fmtUsd(r.usd)}
              </Text>
            </Box>
            <Text color="claude">{bar(r.usd / famMax, Math.max(8, inner - 4))}</Text>
            <Text dimColor tabular wrap="truncate-end">
              in {fmtTokens(r.u.input)} · out {fmtTokens(r.u.output)} · cache write {fmtTokens(r.u.cacheWrite)} · cache read {fmtTokens(r.u.cacheRead)}
            </Text>
          </Box>
        ))}

        {section('Biggest spenders', 'last 30 days')}
        {(tokens?.files ?? []).slice(0, 8).map(f =>
          card(
            `tf-${f.id}`,
            f.isActive ? 'active' : 'idle',
            f.title,
            fmtUsd(f.cost30),
            meta(`${f.isSubagent ? 'subagent' : 'session'} · ${f.project} · ${shortModel(f.model)} · ${fmtTokens(f.tokens30)} tokens`),
          ),
        )}

        {section('Routing savings', fmtUsd(routedSaving))}
        <Box paddingLeft={2}>
          <Text dimColor wrap="wrap">
            What this session's routed subagents would have cost on the session's model, minus what they did cost. Local model calls count as free.
          </Text>
        </Box>

        {section('Ways to cut it', findings.length ? `~${fmtUsd(findingsSaving)} a week` : undefined)}
        {!reduce.wasteFinder && empty('The waste finder is off.')}
        {reduce.wasteFinder && findings.length === 0 && empty(tokens ? 'Nothing wasteful found in the last 7 days.' : 'Waiting for the first scan.')}
        {findings.slice(0, 8).map((f, i) =>
          card(
            `wf-${i}`,
            'recent',
            f.title,
            `~${fmtUsd(f.saving)}`,
            <Box flexDirection="column">
              {meta(f.where)}
              <Text wrap="wrap">{f.detail}</Text>
            </Box>,
          ),
        )}
        {unused.length > 0 &&
          card(
            'unused-skills',
            'idle',
            `${unused.length} of ${tokens?.skillCount ?? 0} skills unused in 30 days`,
            'every prompt',
            <Box flexDirection="column">
              <Text wrap="wrap">
                Each installed skill's description loads into every session. Archiving ones you never call trims that.
              </Text>
              <Text dimColor wrap="wrap">
                {clip(unused.slice(0, 30).join(', '), inner * 3)}
              </Text>
              <Text color="warning" wrap="truncate-end">
                Archive one: mv ~/.claude/skills/NAME ~/claude-skills-archive/
              </Text>
            </Box>,
          )}

        {section('Reduction settings')}
        <Box flexDirection="column" paddingLeft={2}>
          {toggle('wasteFinder', 'Find waste in recent sessions')}
          {toggle('compactNudge', 'Suggest /compact when the context gets big')}
          {reduce.compactNudge && amount('compactAt', 'at', '150k')}
          {toggle('autoCompact', 'Compact automatically when the context gets big')}
          {reduce.autoCompact && amount('autoCompactAt', 'at', '300k')}
          {toggle('blockEngineCompact', "Turn off Claude Code's own auto-compact (a full window then needs /compact)")}
          <Input
            key="compact-keep"
            label="Keep when compacting "
            placeholder={reduce.compactKeep ? clip(reduce.compactKeep, 50) : 'e.g. the plan and open tasks, then Enter'}
            submitLabel="save"
            onSubmit={text => void act.saveReduce(c => ({ ...c, compactKeep: text.trim() }))}
          />
          {toggle('briefWarn', 'Warn about long subagent briefs, with their predicted cost')}
          {reduce.briefWarn && amount('briefMaxTokens', 'over', '4k')}
          {toggle('outputCaps', 'Tell the model when a tool result was huge and how to ask for less')}
          {toggle('localOffload', 'Run summaries and digests on the local model (turn it on in Router)')}
          <Box flexDirection="column" rowGap={1} marginY={1}>
            {amount('budgetTokens', 'Daily token budget', 'none')}
            {amount('budgetUsd', 'Daily $ budget', 'none')}
          </Box>
          <Text dimColor wrap="wrap">
            Costs are estimates from list prices in hooks/tokens.ts (PRICES), editable there. A subscription is billed differently.
          </Text>
        </Box>
      </Box>
    )
  } else if (tab === 'style') {
    const presets = Object.entries(STYLE_PRESETS) as [HubStyleConfig['base'], { label: string; text: string }][]
    body = (
      <Box flexDirection="column">
        {section('How replies look', undefined, true)}
        <Box flexDirection="column" paddingLeft={2}>
          {check('style-callouts', style.drawCallouts, 'Draw callouts and insight blocks as coloured panels', () => act.saveStyle(c => ({ ...c, drawCallouts: !c.drawCallouts })))}
          <Text dimColor wrap="wrap">
            Works on `&gt; [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` and `[!CAUTION]` blockquotes and on "✶ Insight" blocks. The stored reply is not changed; ctrl+o shows it as written.
          </Text>
          <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
            {(Object.keys(TONE_STYLE) as (keyof typeof TONE_STYLE)[]).map(t => (
              <Text key={`tone-${t}`} color={TONE_STYLE[t].color}>
                {TONE_STYLE[t].glyph} {TONE_STYLE[t].label}
              </Text>
            ))}
          </Box>
        </Box>

        {section('How Claude writes', STYLE_PRESETS[style.base].label)}
        <Box flexDirection="column" paddingLeft={2}>
          <Select
            key="style-base"
            options={presets.map(([value, p]) => ({ value, label: p.label }))}
            value={style.base}
            onSelect={v => act.saveStyle(c => ({ ...c, base: v as HubStyleConfig['base'] }))}
          />
          {style.base === 'custom' ? (
            <Input
              key="style-custom"
              label="Style "
              placeholder={style.customText ? clip(style.customText, 60) : 'describe how replies should read, then Enter'}
              submitLabel="save"
              onSubmit={text => {
                if (text.trim()) void act.saveStyle(c => ({ ...c, customText: text.trim() }))
              }}
            />
          ) : (
            baseStyleText(style) && (
              <Text dimColor wrap="wrap">
                {baseStyleText(style)}
              </Text>
            )
          )}
          <Text dimColor wrap="wrap">
            Added to the system prompt. It takes effect in the next conversation or after /compact, because a conversation's prompt stays fixed to keep its cache. This works alongside Claude Code's own output style setting.
          </Text>
        </Box>

        {section('Adapt to each prompt', style.isAdaptive ? (lastKind ? `last: ${KIND_LABEL[lastKind]}` : 'on') : 'off')}
        <Box flexDirection="column" paddingLeft={2}>
          {check('style-adaptive', style.isAdaptive, 'Add a one-line hint that fits what each prompt asks for', () => act.saveStyle(c => ({ ...c, isAdaptive: !c.isAdaptive })))}
          <Text dimColor wrap="wrap">
            Sent beside the prompt, so it changes the very next reply and keeps the cache. Prompts that match no kind get no hint.
          </Text>
        </Box>
        {stack(
          (Object.keys(KIND_LABEL) as HubStyleKind[]).map(k => (
            <Box key={`hint-${k}`} flexDirection="column" paddingLeft={2}>
              <Text wrap="truncate-end">
                <Text color={lastKind === k && style.isAdaptive ? 'success' : 'claude'}>{lastKind === k && style.isAdaptive ? '●' : '○'} </Text>
                <Text bold>{KIND_LABEL[k]}</Text>
              </Text>
              <Text dimColor wrap="wrap">
                {'  '}
                {style.hints[k]}
              </Text>
              <Input
                key={`hint-in-${k}`}
                label="  Change "
                placeholder="new hint, then Enter"
                submitLabel="save"
                onSubmit={text => {
                  if (text.trim()) void act.saveStyle(c => ({ ...c, hints: { ...c.hints, [k]: text.trim() } }))
                }}
              />
            </Box>
          )),
        )}
      </Box>
    )
  } else {
    const history = data?.btw ?? []
    body = (
      <Box flexDirection="column">
        <Text dimColor>
          /btw asks a side question without adding it to the chat. Claude Code keeps no copy of the answers, so
          older ones show the question alone; this session's are caught with their answer.
        </Text>
        {section('This session', btwLive.length)}
        {btwLive.length === 0 && empty('No /btw questions asked here yet.')}
        {stack(btwLive.map((b, i) =>
          card(
            `bl-${i}-${b.at}`,
            'active',
            b.question,
            ago(b.at),
            b.answer ? (
              <Text wrap="wrap">{clip(b.answer, inner * 4)}</Text>
            ) : (
              meta('No answer came back through the command.')
            ),
          ),
        ))}
        {section('Earlier', history.length)}
        {history.length === 0 && empty('No /btw questions in the prompt history.')}
        {stack(history.slice(0, 25).map((b, i) =>
          card(
            `bh-${i}-${b.at}`,
            'idle',
            b.question,
            ago(b.at),
            meta(b.sessionTitle ? `in “${clip(b.sessionTitle, 50)}”` : folderOf(b.project)),
          ),
        ))}
      </Box>
    )
  }

  if (tab === 'library') {
    // Everything installed, plus hand-added links and connectors seen in use.
    const scanned = Array.isArray(library?.items) ? library.items : []
    const seenTools = [
      ...sessions.flatMap(s => [...(s.tools ?? []), ...s.subagents.flatMap(a => a.tools ?? [])]),
      ...live.flatMap(a => a.toolNames ?? []),
    ]
    const items = [...linkItems(libConfig.links), ...scanned, ...connectorsInUse(seenTools, scanned)]
    body = libraryTab({
      el: { Box, Text, Button, Input, Select, Link },
      inner,
      section,
      stack,
      empty,
      check,
      library,
      items,
      config: libConfig,
      filter: libFilter,
      expanded: libExpanded,
      gh: ghSearch,
      act: {
        scan: () => act.scanLibrary(),
        save: change => act.saveLib(change),
        setFilter: text => update($, libFilterAtom, () => text),
        toggleExpanded: kind => update($, libExpandedAtom, list => (list.includes(kind) ? list.filter(k => k !== kind) : [...list, kind])),
        searchGithub: (q, t) => act.searchGithub(q, t),
      },
    })
  }

  // Minimized on the desktop app (a corner widget or the session rail): the
  // counts alone, readable at a glance. Clicks may not reach a widget, so it
  // holds no buttons; expanding it brings back the full pane.
  if (e.props.placement === 'widget') {
    const isRail = (e.props.anchoredEdges ?? []).length === 0
    return (
      <Box flexDirection="column" paddingX={1}>
        <Text bold color="claude">
          ✻ Agent Hub
        </Text>
        <Box flexDirection={isRail ? 'column' : 'row'} flexWrap="wrap" columnGap={2}>
          <Text color="success" tabular>
            ● {liveSessions} live
          </Text>
          <Text color={working ? 'success' : 'inactive'} tabular>
            ◉ {working} working
          </Text>
          {openLinks > 0 && (
            <Text color="claude" tabular>
              ⇄ {openLinks} handoff{openLinks === 1 ? '' : 's'}
            </Text>
          )}
          <Text color={fc.budgetShare !== undefined && fc.budgetShare >= 1 ? 'warning' : 'claude'} tabular>
            ◈ {tokens ? fmtTokens(fc.todayTokens) : '…'} today
          </Text>
        </Box>
      </Box>
    )
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      {header}
      <Box flexDirection="column" marginTop={1}>
        {body}
      </Box>
    </Box>
  )
}

// ---------------------------------------------------------------- the module

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    sessionCwd = e.cwd
    // A setting that cannot be read falls back to its default; the session still starts.
    const saved = (key: string) => $.store.get(key).catch(() => undefined)
    const stored = await saved('routerOn')
    if (typeof stored === 'boolean') await update($, routerOnAtom, () => stored)
    const storedConfig = await saved('routeConfig')
    if (storedConfig !== undefined) await update($, routeConfigAtom, () => normalizeConfig(storedConfig))
    const storedReduce = await saved('reduceConfig')
    if (storedReduce !== undefined) await update($, reduceAtom, () => normalizeReduce(storedReduce))
    const storedStyle = await saved('styleConfig')
    if (storedStyle !== undefined) await update($, styleAtom, () => normalizeStyle(storedStyle))
    const storedLocal = await saved('localConfig')
    if (storedLocal !== undefined) await update($, localAtom, () => normalizeLocal(storedLocal))
    const storedLib = await saved('libConfig')
    if (storedLib !== undefined) await update($, libConfigAtom, () => normalizeLibConfig(storedLib))

    // One refused name (say, a built-in that appears later) must not stop the
    // rest. Each name is written out at its call, where the validator reads it.
    const refused = (name: string) => (err: unknown) => {
      $.ui.toast(`Agent Hub: /${name} not added (${clip(err instanceof Error ? err.message : String(err), 80)})`)
    }
    await $.command
      .register({ name: 'tokens', description: 'See where your tokens went, where today is heading, and how to spend less' })
      .catch(refused('tokens'))
    await $.command
      .register({ name: 'hub', description: 'Open Agent Hub: every session and agent you have running, in one pane' })
      .catch(refused('hub'))
    await $.command
      .register({ name: 'pipeline', description: 'Have a planning agent write the plan, then hand it straight to a building agent', argumentHint: '<task>' })
      .catch(refused('pipeline'))
    await $.command
      .register({ name: 'quick', description: 'Run a small job on the cheapest model that can handle it', argumentHint: '<task>' })
      .catch(refused('quick'))
    await $.command
      .register({ name: 'find-skills', description: 'Find the skills on your computer that best fit a task', argumentHint: '<task>' })
      .catch(refused('find-skills'))
    await $.command
      .register({ name: 'library', description: 'Browse your skills, plugins and connectors with their GitHub links, or add words to search GitHub', argumentHint: '[search words]' })
      .catch(refused('library'))
    await $.tool
      .register({
        name: 'handoff',
        description:
          'Hand work and files from one agent to another. Use it when a planning step is done and a building agent ' +
          'should take over, or to pass any finished files to a fresh agent. The target runs in the background and the ' +
          'Agent Hub pane tracks it. `to` is "builder", "planner", "pipeline" (a planner writes a plan file, then a ' +
          'builder is handed the plan automatically) or any agent type name.',
        inputSchema: {
          type: 'object',
          properties: {
            to: { type: 'string', description: 'builder, planner, pipeline, or an agent type such as general-purpose' },
            brief: { type: 'string', description: 'What the receiving agent should do with the files' },
            files: { type: 'array', items: { type: 'string' }, description: 'Absolute paths the receiver must read' },
          },
          required: ['to', 'brief'],
        },
        isDeferred: false,
      })
      .catch(err => {
        $.ui.toast(`Agent Hub: the handoff tool was not added (${clip(err instanceof Error ? err.message : String(err), 80)})`)
      })
    await registerAgents($).catch(() => {})

    // Starts minimized on the desktop app (a widget, in a corner or the session
    // rail); the terminal and VS Code have no widgets and open it as usual.
    void $.ui.open({ id: PANE, title: TITLE, placement: 'widget' }).catch(() => {})
    void scan($)
    void scanTokens($)
    void scanLibrary($)
    void read($, localAtom)
      .then(c => (c.isOn ? testLocal($) : undefined))
      .catch(() => {})
    $.clock.every(SCAN_EVERY_MS, () => {
      void scan($)
        .then(() => summarizeSessions($))
        .catch(() => {})
      void syncAgents($)
    })
    $.clock.every(TOKENS_EVERY_MS, () => {
      void scanTokens($)
    })

    return next(e)
  })

  on('command.run', { command: 'hub' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    void scan($)
    return { text: 'Agent Hub opened.' }
  }).catch((_, __, next) => commandFailed('hub', next.error))

  on('command.run', { command: 'tokens' }, async $ => {
    await update($, tabAtom, () => 'tokens')
    await $.ui.open({ id: PANE, title: TITLE })
    await scanTokens($)
    const t = await read($, tokensAtom)
    if (!t) return { text: 'Token scan has not finished yet.' }
    const f = forecast(dailyTotals(t.days), todayKey(), dayFraction())
    return {
      text: `Today ${fmtTokens(f.todayTokens)} tokens (${fmtUsd(f.todayUsd)} est.), heading for ${fmtTokens(f.endOfDayTokens)} (${fmtUsd(f.endOfDayUsd)}). Next 30 days at this rate: ${fmtUsd(f.next30Usd)}. ${t.findings.length} ways to cut it are on the Tokens tab.`,
    }
  }).catch((_, __, next) => commandFailed('tokens', next.error))

  on('command.run', { command: 'pipeline' }, async ($, e) => {
    const task = e.args.trim()
    if (!task) return { text: 'Usage: /pipeline <task>' }
    await update($, tabAtom, () => 'links')
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: await startPipeline($, task) }
  }).catch((_, __, next) => commandFailed('pipeline', next.error))

  on('command.run', { command: 'quick' }, async ($, e) => {
    const task = e.args.trim()
    if (!task) return { text: 'Usage: /quick <task>' }
    const local = await quickLocal($, task)
    if (local) return { text: `${local}\n\n(answered by the local model, no API tokens)` }
    const res = await quick($, task)
    return {
      text:
        res.deny !== undefined
          ? `Not started: ${res.deny}`
          : `Started on ${shortModel(res.model)}. The Agent Hub pane shows its progress.`,
    }
  }).catch((_, __, next) => commandFailed('quick', next.error))

  on('command.run', { command: 'library' }, async ($, e) =>
    libraryCommand($, e.args.trim()).catch(err => ({
      text: `Library: ${clip(err instanceof Error ? err.message : String(err), 160)}`,
    })),
  )

  on('command.run', { command: 'find-skills' }, async ($, e) => {
    const task = e.args.trim()
    if (!task) return { text: 'Usage: /find-skills <task>' }
    await update($, tabAtom, () => 'skills')
    await $.ui.open({ id: PANE, title: TITLE })
    await recommendSkills($, task, true)
    const found = await read($, skillsAtom)
    const top = (found?.matches ?? []).slice(0, 5)
    return {
      text: top.length
        ? `Skills that fit: ${top.map(m => (m.source === 'archived' ? `${m.name} (archived)` : `/${m.name}`)).join(', ')}`
        : 'No skill matches those words.',
    }
  }).catch((_, __, next) => commandFailed('find-skills', next.error))

  // /btw side questions: catch this session's, with the answer when the
  // command hands one back.
  on('command.run', { command: 'btw' }, async ($, e, next) => {
    const out = await next(e)
    try {
      const question = clip(e.args, 300)
      if (question) {
        await update($, btwLiveAtom, prev =>
          [
            {
              question,
              answer: out.text ? out.text.slice(0, 4000) : undefined,
              at: Date.now(),
              project: sessionCwd,
              sessionId: '',
              sessionTitle: 'this session',
              isLive: true,
            },
            ...prev,
          ].slice(0, 30),
        )
      }
    } catch {
      // bookkeeping only
    }
    return out
  }).catch(($, e, next) => next(e))

  // Every prompt sent is matched against the skill database, and with the
  // adaptive style on it gets a one-line hint fitted to what it asks for.
  on('prompt.submit', async ($, e, next) => {
    if (!e.command && !e.isMeta && e.text.trim().length > 8) void recommendSkills($, e.text.slice(0, 1500), false)
    if (!e.command && !e.isMeta && !e.origin) {
      const style = await read($, styleAtom)
      const kind = style.isAdaptive ? kindOf(e.text) : undefined
      await update($, lastKindAtom, () => kind ?? '')
      if (kind && style.hints[kind]) {
        return next({ ...e, context: [...(e.context ?? []), `Reply style (from the Agent Hub mod): ${style.hints[kind]}`] })
      }
    }
    return next(e)
  })

  // The base writing style, as one section of the system prompt.
  on('prompt.compose', async ($, e, next) => {
    const out = await next(e)
    const text = baseStyleText(await read($, styleAtom))
    if (!text) return out
    return {
      sections: [...out.sections, { id: 'agent-hub-style', text: `# Reply style\n${text}`, scope: 'session' as const }],
    }
  })

  // Callouts drawn as coloured panels; replies without one draw as usual.
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const text = e.props.text
    if (e.props.isSummary || !text.includes('[!') && !text.includes('✶')) return next(e)
    if (!(await read($, styleAtom)).drawCallouts || !hasCallouts(text)) return next(e)
    const { Box, Text, Markdown } = $.ui.resolve(e)
    const parts = splitCallouts(text)
    return (
      <Box flexDirection="column" rowGap={1}>
        {parts.map((p, i) =>
          p.kind === 'markdown' ? (
            <Markdown key={`md-${i}`} text={p.text} />
          ) : (
            <Box
              key={`co-${i}`}
              flexDirection="column"
              borderStyle="round"
              borderColor={TONE_STYLE[p.tone].color}
              paddingX={1}
            >
              <Text bold color={TONE_STYLE[p.tone].color}>
                {TONE_STYLE[p.tone].glyph} {p.title}
              </Text>
              {p.text ? <Markdown text={p.text} /> : <Text dimColor>(empty)</Text>}
            </Box>
          ),
        )}
      </Box>
    )
  })

  // The handoff tool: one agent passes files to another.
  on('tool.call', { tool: 'mcp__agent-hub__handoff' }, async ($, e) => {
    const input = e as unknown as { to?: string; brief?: string; files?: string[]; agentId?: string }
    const to = String(input.to ?? 'builder')
    const brief = String(input.brief ?? '')
    const files = Array.isArray(input.files) ? input.files.map(String).slice(0, 30) : []
    if (to === 'pipeline') {
      const text = await startPipeline($, handoffPrompt(brief, files))
      return { result: text, text }
    }
    const live = await read($, liveAtom)
    const from = input.agentId ? live.find(a => a.id === input.agentId)?.description ?? 'an agent' : 'main session'
    const res = await $.agent.spawn({
      subagentType: AGENT_ALIASES[to] ?? to,
      description: `Handoff: ${clip(brief, 40)}`,
      prompt: handoffPrompt(brief, files),
    })
    const link: HubLink = {
      id: newId(),
      kind: 'handoff',
      task: brief.slice(0, 4000),
      from,
      to,
      files,
      stage: res.deny !== undefined ? 'failed' : 'running',
      builderId: res.deny === undefined ? res.agentId : undefined,
      note: res.deny !== undefined ? `Refused: ${res.deny}` : `Handed ${files.length} file(s) to ${to}`,
      at: Date.now(),
    }
    await update($, linksAtom, prev => [link, ...prev].slice(0, 30))
    const text =
      res.deny !== undefined
        ? `Handoff refused: ${res.deny}`
        : `Handed off to ${to} (agent ${res.agentId}). It runs in the background; its result arrives when it finishes.`
    return { result: text, text }
  }).catch((_, __, next) => {
    // The agent that called the tool is told plainly, so it can carry on by itself.
    const text = `Handoff did not start (${clip(String(next.error?.message ?? next.error?.kind ?? 'unknown reason'), 120)}). Nothing was handed over.`
    return { result: text, text, isError: true }
  })

  // A reload drops the agent types this mod registered; put them back once
  // per load, at the first turn after it.
  on('turn.start', async ($, e, next) => {
    if (!hasRegisteredAgents) {
      hasRegisteredAgents = true
      await registerAgents($).catch(() => {})
    }
    return next(e)
  })

  // The router: picks a cheaper model for simple subagent work.
  on('agent.spawn', async ($, e, next) => {
    const isPinnable = !e.fork && !e.resume && !e.isTeammate
    const isQuick = e.description.startsWith('Quick: ')
    // An Agent call described "Pipeline: …" (or naming the planner type)
    // becomes a tracked plan → build pipeline: it gets the planner's role,
    // model and a plan path, and its finish starts the builder.
    const isPipe =
      isPinnable &&
      (e.subagentType === 'agent-hub:planner' || /^pipeline:/i.test(e.description)) &&
      !e.prompt.includes(PLAN_PATH_MARK)
    let decision: Decision = {}

    if (isPipe) {
      decision = { route: { tier: 'pinned', model: PLANNER_SPAWN.model, how: 'pinned', reason: 'pipeline planner' } }
    } else if (isPinnable && e.model === undefined && !SKIP_TYPES.has(e.subagentType)) {
      decision = await decide($, e.prompt, e.parentModel, isQuick)
    } else if (isPinnable && e.model !== undefined && (await read($, routerOnAtom))) {
      decision = { route: { tier: 'pinned', model: e.model, how: 'pinned', reason: 'model chosen by the caller' } }
    } else if (isPinnable && SKIP_TYPES.has(e.subagentType) && (await read($, routerOnAtom))) {
      decision = { route: { tier: 'skipped', model: '', how: 'skipped', reason: `${e.subagentType} sets its own model` } }
    }

    // Predict the run's spend from earlier runs on the model it will use.
    const runModel = decision.model ?? (isPipe ? PLANNER_SPAWN.model : e.model) ?? e.parentModel
    const estimate = predictSpawn(e.prompt, runModel, (await read($, tokensAtom))?.agents ?? {})
    if (decision.route) decision.route = { ...decision.route, estimate }
    const reduce = await read($, reduceAtom)
    const briefTokens = estimateTokens(e.prompt)
    if (reduce.briefWarn && briefTokens > reduce.briefMaxTokens) {
      $.ui.toast(
        `Agent Hub: "${clip(e.description, 30)}" brief is ~${fmtTokens(briefTokens)} tokens (limit ${fmtTokens(reduce.briefMaxTokens)}); predicted run ~${fmtTokens(estimate.tokens)}, ${fmtUsd(estimate.usd)}`,
      )
    }

    let pipe: HubLink | undefined
    let input = decision.model ? { ...e, model: decision.model } : e
    if (isPipe) {
      const id = newId()
      const planFile = joinPath(sessionCwd, '.agent-hub', 'handoffs', id, 'plan.md')
      input = { ...e, ...plannerSpawn(e.prompt, planFile) }
      pipe = {
        id,
        kind: 'pipeline',
        task: e.prompt.slice(0, 4000),
        from: 'planner',
        to: 'builder',
        files: [planFile],
        stage: 'planning',
        planFile,
        note: 'Planner is writing the plan',
        at: Date.now(),
      }
    }

    const out = await next(input)

    try {
      if (pipe && out.deny === undefined && out.agentId) {
        const link: HubLink = { ...pipe, plannerId: out.agentId }
        await update($, linksAtom, prev => [link, ...prev].slice(0, 30))
      }
      if (decision.route) {
        await logRoute($, {
          ...decision.route,
          model: decision.route.model || out.model || '',
          at: Date.now(),
          description: e.description,
          parentModel: e.parentModel,
        })
      }
      if (out.deny === undefined && out.agentId) {
        const agent: HubLiveAgent = {
          id: out.agentId,
          description: input.description,
          type: input.subagentType,
          model: out.model,
          status: 'running',
          lastTool: '',
          tools: 0,
          startedAt: Date.now(),
        }
        await update($, liveAtom, prev => [...prev.filter(a => a.id !== agent.id), agent].slice(-40))
      }
    } catch {
      // bookkeeping only: the spawn itself already went through
    }

    return out
  }).catch(($, e, next) => next(e))

  // What each of this session's agents is doing right now.
  on('tool.call', async ($, e, next) => {
    const agentId = e.agentId
    if (agentId) {
      const input = e as unknown as Record<string, unknown>
      const arg = input.description ?? input.file_path ?? input.command ?? input.pattern ?? input.query ?? ''
      const name = String(e.tool).replace(/^mcp__.+?__/, '')
      const lastTool = clip(`${name}${arg ? ': ' + String(arg) : ''}`, 120)
      const key = toolKey(String(e.tool), e)
      const isService = serviceOf(key) !== undefined
      void update($, liveAtom, prev =>
        prev.map(a =>
          a.id === agentId
            ? {
                ...a,
                lastTool,
                lastToolKey: key,
                tools: a.tools + 1,
                toolNames: isService && !(a.toolNames ?? []).includes(key) ? [...(a.toolNames ?? []), key].slice(-30) : a.toolNames,
                status: 'running',
              }
            : a,
        ),
      ).catch(() => {})
    }
    const out = await next(e)
    try {
      const reduce = await read($, reduceAtom)
      const size = out.text?.length ?? 0
      if (reduce.outputCaps && size > reduce.outputMaxChars && out.deny === undefined && !out.isError) {
        const hint =
          e.tool === 'Read'
            ? 'pass offset and limit to read only the part you need'
            : e.tool === 'Bash' || e.tool === 'PowerShell'
              ? 'pipe through head, tail or grep, or write to a file and read a slice'
              : 'narrow the request'
        return {
          ...out,
          context: [...(out.context ?? []), `Agent Hub: that result was ~${fmtTokens(size / 4)} tokens. Next time ${hint}.`],
        }
      }
    } catch {
      // advice only
    }
    return out
  })

  // Claude Code's own threshold compaction can be skipped, and every
  // compaction of the main conversation gets the "keep" note.
  on('session.compact', async ($, e, next) => {
    if (e.agentId) return next(e)
    const reduce = await read($, reduceAtom)
    if (reduce.blockEngineCompact && e.trigger === 'auto') {
      return { skip: 'Agent Hub: automatic compaction is off (Tokens tab)' }
    }
    if (reduce.compactKeep && e.trigger !== 'plugin' && e.trigger !== 'precompute') {
      const extra = `Keep: ${reduce.compactKeep}`
      return next({ ...e, instructions: e.instructions ? `${e.instructions}
${extra}` : extra })
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const agentId = e.agentId
    if (agentId) {
      const isOk = e.reason === 'answer' && !e.isAborted
      await update($, liveAtom, prev =>
        prev.map(a => (a.id === agentId ? { ...a, status: isOk ? 'completed' : 'failed' } : a)),
      ).catch(() => {})
      await advanceLinks($, agentId, e.answer ?? '', isOk).catch(() => {})
      if (isOk && (await isLocalReady($, 'useDigests'))) {
        void digest($, `a:${agentId}`, e.answer ?? '', 'Summarise what this agent reported in one short plain sentence.').catch(() => {})
      }
    } else {
      void trackMainTurn($, e.usage).catch(() => {})
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) =>
    drawPane($, e, {
      scan: () => scan($),
      startPipeline: task => startPipeline($, task),
      quick: async task => {
        await quick($, task)
      },
      searchSkills: q => recommendSkills($, q, true),
      saveConfig: change => saveConfig($, change),
      saveReduce: change => saveReduce($, change),
      saveStyle: change => saveStyle($, change),
      saveLocal: async change => {
        await saveLocal($, change)
        const c = await read($, localAtom)
        if (c.useSummaries) void summarizeSessions($)
      },
      testLocal: () => testLocal($),
      scanTokens: () => scanTokens($),
      scanLibrary: () => scanLibrary($),
      saveLib: change => saveLib($, change),
      searchGithub: (q, t) => searchGithub($, q, t),
    }),
  )
}
