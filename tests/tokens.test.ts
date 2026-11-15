import { expect, test } from 'claude-code/testing'

import {
  blendSkillScores,
  isLocalJob,
  normalizeLocal,
  normalizeReduce,
  parseAmount,
  readTier,
} from '../hooks/local'
import {
  costOf,
  dailyTotals,
  findingsFor,
  foldLines,
  forecast,
  newFileState,
  predictSpawn,
  routingSaving,
  sumDays,
  tokensOfFamilies,
} from '../hooks/tokens'

const row = (id: string, model: string, input: number, output: number, cw = 0, cr = 0, ts = '2026-11-15T03:00:00Z') =>
  JSON.stringify({
    type: 'assistant',
    timestamp: ts,
    message: {
      id,
      model,
      usage: { input_tokens: input, output_tokens: output, cache_creation_input_tokens: cw, cache_read_input_tokens: cr },
      content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'C:\\a\\plan.md' } }],
    },
  })

test('sums usage once per response, and holds back a cut last line', () => {
  const text = [
    row('m1', 'claude-opus-5-5', 10, 100, 1000, 0),
    // the same response written again as a second content-block row
    row('m1', 'claude-opus-5-5', 10, 100, 1000, 0),
    row('m2', 'claude-sonnet-5-5', 5, 50, 0, 2000),
    '{"type":"assistant","message":{"id":"m3","usa',
  ].join('\n')
  const { state, rest } = foldLines(newFileState(), text)
  const by = sumDays(state.days, '0000')
  expect(by.opus).toEqual({ input: 10, output: 100, cacheWrite: 1000, cacheRead: 0 })
  expect(by.sonnet).toEqual({ input: 5, output: 50, cacheWrite: 0, cacheRead: 2000 })
  expect(tokensOfFamilies(by)).toBe(3165)
  expect(rest.startsWith('{"type":"assistant","message":{"id":"m3"')).toBe(true)
  expect(state.reads['C:\\a\\plan.md']).toBe(2)

  // the next read finishes the cut line and counts it
  const more = foldLines(state, rest + 'ge":{"input_tokens":1,"output_tokens":1}},"timestamp":"2026-11-15T04:00:00Z"}\n')
  expect(tokensOfFamilies(sumDays(more.state.days, '0000'))).toBe(3167)
})

test('cost and routing saving use the price table', () => {
  const u = { input: 1e6, output: 1e6, cacheWrite: 0, cacheRead: 0 }
  expect(costOf(u, 'opus')).toBe(24)
  expect(Math.round(costOf(u, 'haiku') * 100)).toBe(60)
  expect(Math.round(routingSaving(u, 'haiku', 'claude-opus-5-5') * 10)).toBe(234)
  // running on a dearer model never counts as a saving
  expect(routingSaving(u, 'opus', 'haiku')).toBe(0)
  expect(costOf(u, 'local')).toBe(0)
})

test('forecast blends today with the last 7 days', () => {
  const days: Record<string, Record<string, { input: number; output: number; cacheWrite: number; cacheRead: number }>> = {}
  for (let d = 8; d <= 14; d++) days[`2026-11-${d}`] = { opus: { input: 0, output: 1e6, cacheWrite: 0, cacheRead: 0 } }
  days['2026-11-15'] = { opus: { input: 0, output: 5e5, cacheWrite: 0, cacheRead: 0 } }
  const f = forecast(dailyTotals(days), '2026-11-15', 0.5, { tokens: 0, usd: 10 })
  expect(f.todayUsd).toBe(10)
  // half the day gone, on pace for $20, the 7-day average is $20 too
  expect(Math.round(f.endOfDayUsd)).toBe(20)
  expect(Math.round(f.next30Usd)).toBe(600)
  expect(Math.round((f.budgetShare ?? 0) * 10)).toBe(20)
})

test('spawn prediction uses the median earlier run on that model', () => {
  const run = (out: number) => ({ usage: { input: 100, output: out, cacheWrite: 0, cacheRead: 0 }, model: 'claude-haiku-5-5' })
  const est = predictSpawn('find the login button', 'haiku', { a: run(1000), b: run(3000), c: run(9000) })
  expect(est.tokens).toBe(3100)
  expect(est.basis).toContain('3 earlier runs')
  expect(predictSpawn('x', 'opus', {}).basis).toContain('rough default')
})

test('waste finder flags a broken cache and a huge context', () => {
  const f = findingsFor(
    {
      id: 'x',
      title: 'Big session',
      project: 'p',
      model: 'claude-opus-5-5',
      isSubagent: false,
      isActive: true,
      lastAt: 0,
      tokens30: 1,
      cost30: 1,
      cacheReads: 100_000,
      cacheWrites: 900_000,
      bigOutputs: 0,
      reads: {},
      lastContext: 300_000,
    },
    150_000,
  )
  expect(f.map(x => x.kind)).toEqual(['cache', 'context'])
  expect(f[0]!.saving).toBeGreaterThan(0)
})

test('local settings fall back to safe defaults', () => {
  const c = normalizeLocal({ isOn: true, baseUrl: 'https://evil.example.com', provider: 'openai', useClassifier: 'yes' })
  expect(c.isOn).toBe(true)
  expect(c.baseUrl).toBe('http://localhost:1234/v1')
  expect(c.useClassifier).toBe(true)
  expect(normalizeLocal(undefined).isOn).toBe(false)
  expect(normalizeReduce({ compactAt: -5, wasteFinder: false }).compactAt).toBe(150_000)
  expect(normalizeReduce({ wasteFinder: false }).wasteFinder).toBe(false)
  expect(parseAmount('150k')).toBe(150_000)
  expect(parseAmount('$5')).toBe(5)
  expect(parseAmount('lots')).toBe(undefined)
  expect(readTier('Simple.')).toBe('simple')
  expect(readTier('no idea')).toBe(undefined)
})

test('only text-only jobs go to the local tier', () => {
  expect(isLocalJob('rewrite this paragraph to sound friendlier: we are closed monday')).toBe(true)
  expect(isLocalJob('summarise C:\\notes\\plan.md')).toBe(false)
  expect(isLocalJob('fix the failing test')).toBe(false)
})

test('embedding scores lift skills the words missed', () => {
  const out = blendSkillScores(
    [
      { name: 'cold-email', score: 9 },
      { name: 'emails', score: 3 },
    ],
    [
      { name: 'redesign', score: 0.9 },
      { name: 'cold-email', score: 0.8 },
      { name: 'emails', score: 0.3 },
    ],
  )
  expect(out[0]!.name).toBe('cold-email')
  expect(out.find(o => o.name === 'redesign')!.byMeaning).toBe(true)
  expect(out.find(o => o.name === 'cold-email')!.byMeaning).toBe(false)
})
