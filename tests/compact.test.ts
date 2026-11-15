import { expect, mock, test } from 'claude-code/testing'

function engine(on: any, reduce: object) {
  mock.store(on, { reduceConfig: reduce })
  const clock = mock.clock(on)
  on('command.register', (_: any, e: any) => ({ value: { command: e.name } }))
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__agent-hub__${e.name}` } }))
  on('agent.register', (_: any, e: any) => ({ value: { agent: `agent-hub:${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '{}', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  const seen: any[] = []
  on('session.compact', (_: any, e: any) => {
    seen.push(e)
    return { messages: e.messages }
  })
  return { clock, seen }
}

test('the engine threshold compaction can be turned off, /compact still works', async ($, on) => {
  const { clock, seen } = engine(on, { blockEngineCompact: true, compactKeep: 'the plan' })
  await $.session.start({ cwd: 'C:\proj', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const auto: any = await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'hi', toolUses: [] }] } as any)
  expect(auto.skip).toContain('Agent Hub')
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'hi', toolUses: [] }] } as any)
  expect(seen.at(-1).instructions).toContain('Keep: the plan')
})
