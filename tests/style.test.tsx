import { expect, mock, test } from 'claude-code/testing'

import { baseStyleText, kindOf, normalizeStyle, splitCallouts } from '../hooks/style'

test('splits GitHub callouts and insight blocks, never inside code', () => {
  const text = [
    'Intro line.',
    '> [!WARNING] Careful',
    '> This deletes the cache.',
    '> Twice.',
    'Middle.',
    '`✶ Insight ─────────────────────────────────────`',
    '- point one',
    '`─────────────────────────────────────────────────`',
    '```md',
    '> [!NOTE]',
    '> inside a fence',
    '```',
  ].join('\n')
  const parts = splitCallouts(text)
  expect(parts.map(p => p.kind)).toEqual(['markdown', 'callout', 'markdown', 'callout', 'markdown'])
  const warn = parts[1] as { tone: string; title: string; text: string }
  expect(warn.tone).toBe('warning')
  expect(warn.title).toBe('Careful')
  expect(warn.text).toBe('This deletes the cache.\nTwice.')
  expect((parts[3] as { tone: string; text: string }).tone).toBe('insight')
  expect((parts[3] as { text: string }).text).toBe('- point one')
  expect((parts[4] as { text: string }).text).toContain('inside a fence')
  // an unknown tag and an unclosed insight stay plain
  expect(splitCallouts('> [!BANANA]\n> x').every(p => p.kind === 'markdown')).toBe(true)
  expect(splitCallouts('`✶ Insight ─────`\nno end').every(p => p.kind === 'markdown')).toBe(true)
})

test('tells kinds of prompt apart', () => {
  expect(kindOf('the build is broken after the update')).toBe('debug')
  expect(kindOf('explain how the router picks a model')).toBe('explain')
  expect(kindOf('review the diff before I ship')).toBe('review')
  expect(kindOf('add a dark mode toggle')).toBe('build')
  expect(kindOf('is ollama running?')).toBe('question')
  expect(kindOf('/tokens')).toBe(undefined)
  expect(kindOf('ok')).toBe(undefined)
})

test('style settings fall back to defaults', () => {
  const c = normalizeStyle({ base: 'shouty', hints: { question: 'Be brief.' }, drawCallouts: 'yes' })
  expect(c.base).toBe('default')
  expect(c.drawCallouts).toBe(true)
  expect(c.hints.question).toBe('Be brief.')
  expect(c.hints.build).toContain('what changed')
  expect(baseStyleText(c)).toBe('')
  expect(baseStyleText(normalizeStyle({ base: 'custom', customText: '  Talk like a pirate. ' }))).toBe('Talk like a pirate.')
  expect(baseStyleText(normalizeStyle({ base: 'concise' }))).toContain('short')
})

function engine(on: any, stored?: Record<string, unknown>) {
  mock.store(on, stored)
  const clock = mock.clock(on)
  on('command.register', (_: any, e: any) => ({ value: { command: e.name } }))
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__agent-hub__${e.name}` } }))
  on('agent.register', (_: any, e: any) => ({ value: { agent: `agent-hub:${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({
    value: { exitCode: 0, stdout: '{}', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: any, e: any) => ({ text: e.text, context: e.context ?? [] }))
  on('prompt.compose', () => ({ sections: [{ id: 'core', text: 'You are Claude Code.', scope: 'shared' }] }))
  return clock
}

const STYLE = (over: object) => ({ styleConfig: { drawCallouts: true, base: 'default', customText: '', isAdaptive: true, ...over } })

test('the adaptive style adds a hint beside fitting prompts only', async ($, on) => {
  const clock = engine(on, STYLE({}))
  await $.session.start({ cwd: 'C:\\proj', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const fix: any = await $.prompt.submit({ text: 'the login page is broken since yesterday' } as any)
  expect(fix.context.join(' ')).toContain('lead with the cause')
  const none: any = await $.prompt.submit({ text: 'thanks, that works' } as any)
  expect(none.context.join(' ')).not.toContain('Reply style')
})

test('the base style goes into the system prompt as its own section', async ($, on) => {
  const clock = engine(on, STYLE({ base: 'concise', isAdaptive: false }))
  await $.session.start({ cwd: 'C:\\proj', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const out: any = await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] } as any)
  expect(out.sections.map((s: any) => s.id)).toEqual(['core', 'agent-hub-style'])
  expect(out.sections[1].scope).toBe('session')
})

test('replies with callouts draw them as panels', async ($, on) => {
  const clock = engine(on, STYLE({ isAdaptive: false }))
  await $.session.start({ cwd: 'C:\\proj', surface: 'terminal', isInteractive: true })
  await clock.settle()
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({
      plugin: 'agent-hub',
      surface,
      component: 'AssistantMessage',
      props: { text: 'Done.\n\n> [!TIP] Shortcut\n> Press 8 for the Style tab.', isFirstOfReply: true },
    } as any)
    expect((await ui.find({ type: 'Text', text: /Shortcut/ }))?.text).toContain('✦')
    await ui.unmount()
  }
})
