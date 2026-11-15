import { expect, mock, test } from 'claude-code/testing'

const today = (() => {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
})()

const TOKENS = {
  scannedAt: Date.now(),
  days: { [today]: { opus: { input: 1000, output: 100_000, cacheWrite: 50_000, cacheRead: 2_000_000 } } },
  files: [
    {
      id: 'f1',
      title: 'Agent dashboard with routing',
      project: 'Tutorial',
      model: 'claude-opus-5-5',
      isSubagent: false,
      isActive: true,
      lastAt: Date.now(),
      tokens30: 2_151_000,
      cost30: 2.9,
      cacheReads: 2_000_000,
      cacheWrites: 50_000,
      bigOutputs: 0,
      reads: {},
      lastContext: 90_000,
    },
  ],
  agents: {},
  findings: [
    { kind: 'output', title: '12 oversized tool results', where: 'Website builder', detail: 'Ask for a line range.', saving: 1.5 },
  ],
  unusedSkills: ['old-skill', 'other-skill'],
  skillCount: 10,
}

const PANE = {
  plugin: 'agent-hub',
  component: 'Pane',
  requestId: 'agent-hub',
  props: { title: 'Agent Hub', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 80 }, view: {} },
} as const

function engine(on: any, localUp: boolean) {
  mock.store(on)
  const clock = mock.clock(on)
  on('command.register', (_: any, e: any) => ({ value: { command: e.name } }))
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__agent-hub__${e.name}` } }))
  on('agent.register', (_: any, e: any) => ({ value: { agent: `agent-hub:${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('agent.list', () => ({ value: [] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 0, window: 1e6 }, rateLimits: [] } }))
  on('process.run', (_: any, e: any) => {
    const argv = String(e.argv ?? JSON.stringify(e))
    const out = argv.includes('tokens.mjs')
      ? TOKENS
      : argv.includes('local-ai.mjs')
        ? localUp
          ? { isOk: true, ms: 40, models: ['gemma4:e4b', 'nomic-embed-text:latest'] }
          : { isOk: false, error: 'fetch failed' }
        : argv.includes('skills.mjs')
          ? { count: 0, bySource: {}, matches: [] }
          : { scannedAt: Date.now(), sessions: [], btw: [] }
    return { value: { exitCode: 0, stdout: JSON.stringify(out), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('model.classify', () => ({ value: 'simple' }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  return clock
}

test('the Tokens tab shows spend, the forecast and ways to cut it', async ($, on) => {
  const clock = engine(on, false)
  await $.session.start({ cwd: 'C:\\proj', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /tokens today/ }))?.text).toContain('2.2M')
  await ui.press({ key: 'tab-tokens' })
  expect(await ui.find({ type: 'Text', text: /Today, at this pace/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /12 oversized tool results/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /2 of 10 skills unused/ })).toBeTruthy()
  await ui.unmount()
})

test('the local model card falls back quietly when the server is down', async ($, on) => {
  const clock = engine(on, false)
  await $.session.start({ cwd: 'C:\\proj', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-router' })
  await ui.press({ key: 'local-toggle' })
  await clock.settle()
  expect((await ui.find({ type: 'Text', text: /falls back/ }))?.text).toContain('fetch failed')
  await ui.unmount()
})

test('a working local server fills in its models', async ($, on) => {
  const clock = engine(on, true)
  await $.session.start({ cwd: 'C:\\proj', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-router' })
  await ui.press({ key: 'local-toggle' })
  await clock.settle()
  expect((await ui.find({ type: 'Text', text: /Using a model on this computer/ }))?.text).toContain('gemma4:e4b')
  await ui.unmount()
})
