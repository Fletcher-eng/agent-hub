import { expect, mock, test } from 'claude-code/testing'

import { builderPrompt, filesFrom, joinPath } from '../hooks/links'
import { serviceOf, servicesOf } from '../hooks/services'
import { DEFAULT_CONFIG, normalizeConfig, parseRule, pickModel, ruleTier } from '../hooks/router'

const SCAN = {
  scannedAt: Date.now(),
  total: 3,
  sessions: [
    {
      id: 's1',
      source: 'desktop',
      title: 'Agent dashboard with routing',
      cwd: 'C:\\Users\\me\\Tutorial',
      branch: 'main',
      model: 'claude-opus-5-5',
      lastAt: Date.now(),
      sizeMb: 1,
      status: 'active',
      isArchived: false,
      lastPrompt: 'build a dashboard',
      doing: 'Bash: Run the scanner',
      doingTool: 'Bash:node',
      tools: ['mcp__github__create_issue', 'Bash:obsidian'],
      subagents: [
        { id: 'x1', type: 'general-purpose', description: 'Review task 1', model: 'sonnet', lastAt: Date.now(), status: 'working', doing: 'Read: plan.md' },
      ],
    },
    {
      id: 's2',
      source: 'terminal',
      title: 'Conflict of War map pipeline',
      cwd: 'C:\\Users\\me\\ConflictOfWar',
      branch: '',
      model: 'claude-sonnet-5-5',
      lastAt: Date.now() - 2 * 86400_000,
      sizeMb: 4,
      status: 'idle',
      isArchived: false,
      lastPrompt: '',
      doing: 'Done.',
      subagents: [],
    },
  ],
  btw: [
    { question: 'what does the router skip?', at: Date.now() - 60_000, project: 'C:\Users\me\Tutorial', sessionId: 's1', sessionTitle: 'Agent dashboard with routing' },
  ],
}

const SKILLS = {
  count: 4,
  bySource: { installed: 2, project: 0, plugin: 1, archived: 1 },
  query: 'scroll animation',
  matches: [
    { name: 'gsap-framer-scroll-animation', folder: 'gsap-framer-scroll-animation', description: 'Scroll animations with GSAP', source: 'installed', score: 9, why: ['scroll', 'animation'] },
    { name: 'old-anim', folder: 'old-anim', description: 'An archived animation skill', source: 'archived', score: 3, why: ['animation'] },
  ],
}

const PANE = {
  plugin: 'agent-hub',
  component: 'Pane',
  requestId: 'agent-hub',
  props: {
    title: 'Agent Hub',
    isFocused: false,
    bodyColumns: 70,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

// Stands in for the engine beneath the plugin.
function engine(on: any, spawned: any[], stored?: Record<string, unknown>) {
  mock.store(on, stored)
  const clock = mock.clock(on)
  on('command.register', (_: any, e: any) => ({ value: { command: e.name } }))
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__agent-hub__${e.name}` } }))
  on('agent.register', (_: any, e: any) => ({ value: { agent: `agent-hub:${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.notify', () => ({ value: { isSent: true, channel: 'test' } }))
  on('agent.list', () => ({ value: [] }))
  on('fs.exists', () => ({ value: true }))
  on('process.run', (_: any, e: any) => ({
    value: {
      exitCode: 0,
      stdout: JSON.stringify(String(e.argv ?? e.command ?? e.args ?? JSON.stringify(e)).includes('skills.mjs') ? SKILLS : SCAN),
      stderr: '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  }))
  on('model.classify', () => ({ value: 'standard' }))
  on('agent.spawn', (_: any, e: any) => {
    spawned.push(e)
    return { model: e.model ?? e.parentModel, agentId: `agent-${spawned.length}` }
  })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  on('prompt.submit', (_: any, e: any) => ({ text: e.text, context: [] }))
  return clock
}

test('rules sort task wording into tiers', async () => {
  expect(ruleTier('Find every file that imports the router')?.tier).toBe('simple')
  expect(ruleTier('Summarize README.md in three lines')?.tier).toBe('simple')
  expect(ruleTier('Implement the settings page and write tests for it')?.tier).toBe('standard')
  expect(ruleTier('Do a security review of the auth flow')?.tier).toBe('complex')
  expect(ruleTier('Handle the thing we talked about')).toBe(undefined)
})

test('routing never picks a stronger model than the parent', async () => {
  expect(pickModel('simple', 'claude-opus-5-5')).toBe('haiku')
  expect(pickModel('standard', 'claude-opus-5-5')).toBe('sonnet')
  expect(pickModel('standard', 'claude-haiku-5-5')).toBe(undefined)
  expect(pickModel('complex', 'claude-opus-5-5')).toBe(undefined)
})

test('a simple subagent spawn is moved to Haiku, a pinned one is left alone', async ($, on) => {
  const spawned: any[] = []
  engine(on, spawned)
  await $.session.start({ cwd: 'C:\\proj', surface: 'desktop', isInteractive: true })

  await $.agent.spawn({ description: 'look up', prompt: 'Find every file that imports the router' } as any)
  await $.agent.spawn({ description: 'build', prompt: 'Implement the settings page', model: 'opus' } as any)

  const routed = spawned.filter(s => s.description === 'look up')
  const pinned = spawned.filter(s => s.description === 'build')
  expect(routed[0]?.model).toBe('haiku')
  expect(pinned[0]?.model).toBe('opus')
})

test('the pane lists sessions and agents on every surface', async ($, on) => {
  const spawned: any[] = []
  const clock = engine(on, spawned)
  await $.session.start({ cwd: 'C:\\proj', surface: 'desktop', isInteractive: true })
  await clock.settle()

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Agent dashboard with routing/ }))?.text).toContain('Agent dashboard')
    expect((await ui.find({ type: 'Text', text: /◉ 1 agent: / }))?.text).toContain('Review task 1')

    expect((await ui.find({ type: 'Text', text: /via/ }))?.text).toContain('GitHub')
    await ui.press({ key: 'tab-router' })
    expect((await ui.find({ type: 'Text', text: /Subagents that name no model are/ }))?.text).toContain('routed')

    await ui.press({ key: 'tab-sessions' })
    await ui.unmount()
  }
})

test('a pipeline hands the plan file from planner to builder', async ($, on) => {
  const spawned: any[] = []
  const clock = engine(on, spawned)
  await $.session.start({ cwd: 'C:\\proj', surface: 'desktop', isInteractive: true })
  await clock.settle()

  await $.command.run({ command: 'pipeline', args: 'Add a dark mode toggle' } as any)
  const planner = spawned.find(s => s.description.startsWith('Plan: '))
  expect(planner?.prompt).toContain('C:\\proj\\.agent-hub\\handoffs\\')
  expect(planner?.prompt).toContain('plan.md')

  // The link shows on the Links tab. (The planner's finish is checked live:
  // only the real engine hands back the agent id the next step keys on.)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab-links' })
  expect((await ui.find({ type: 'Text', text: /^planning$/ }))?.text).toBe('planning')
  expect((await ui.find({ type: 'Text', text: /Planner is writing/ }))?.text).toContain('Planner is writing')
  await ui.unmount()
})

test('the builder is handed the plan first, then every file the planner listed', async () => {
  const plan = joinPath('C:\\proj', '.agent-hub', 'handoffs', 'ab12', 'plan.md')
  expect(plan).toBe('C:\\proj\\.agent-hub\\handoffs\\ab12\\plan.md')
  expect(joinPath('/home/me/proj/', 'x')).toBe('/home/me/proj/x')

  const { prompt, files } = builderPrompt(
    'Add a dark mode toggle',
    plan,
    `Plan written.\nFILE: ${plan}\nFILE: C:\\proj\\src\\theme.ts\nnot a file line`,
  )
  expect(files).toEqual([plan, 'C:\\proj\\src\\theme.ts'])
  expect(prompt).toContain('Read the plan first')
  expect(prompt.indexOf('plan.md')).toBeLessThan(prompt.indexOf('theme.ts'))
  expect(filesFrom('nothing here')).toEqual([])
})

test('the handoff tool can start a whole pipeline', async ($, on) => {
  const spawned: any[] = []
  const clock = engine(on, spawned)
  await $.session.start({ cwd: 'C:\\proj', surface: 'desktop', isInteractive: true })
  await clock.settle()

  const out: any = await $.tool.call({
    tool: 'mcp__agent-hub__handoff',
    to: 'pipeline',
    brief: 'Add a dark mode toggle',
    files: ['C:\\proj\\notes.md'],
  } as any)
  expect(String(out?.text ?? out?.result)).toContain('Pipeline')
  const planner = spawned.find(s => s.description.startsWith('Plan: '))
  expect(planner?.prompt).toContain('C:\\proj\\notes.md')
})

test('custom rules and tier models change where a task goes', async () => {
  expect(parseRule('roblox = complex')).toEqual({ word: 'roblox', tier: 'complex' })
  expect(parseRule('Docs: simple')).toEqual({ word: 'docs', tier: 'simple' })
  expect(parseRule('nonsense')).toBe(undefined)

  const rules = [{ word: 'roblox', tier: 'complex' as const }]
  expect(ruleTier('Find the Roblox lag source', rules)?.tier).toBe('complex')
  expect(ruleTier('Find the Roblox lag source', rules)?.isCustom).toBe(true)

  const cfg = normalizeConfig({ models: { simple: 'sonnet', standard: 'bogus' }, neverUp: false })
  expect(cfg.models.simple).toBe('sonnet')
  expect(cfg.models.standard).toBe(DEFAULT_CONFIG.models.standard)
  expect(pickModel('simple', 'claude-opus-5-5', cfg)).toBe('sonnet')
  expect(pickModel('complex', 'claude-sonnet-5-5', { ...cfg, models: { ...cfg.models, complex: 'opus' } })).toBe('opus')
  expect(pickModel('complex', 'claude-sonnet-5-5', { ...cfg, neverUp: true, models: { ...cfg.models, complex: 'opus' } })).toBe(undefined)
})

test('a saved routing config is used for the next spawn', async ($, on) => {
  const spawned: any[] = []
  const clock = engine(on, spawned, { routeConfig: { ...DEFAULT_CONFIG, rules: [{ word: 'changelog', tier: 'simple' }] } })
  await $.session.start({ cwd: 'C:\proj', surface: 'desktop', isInteractive: true })
  await clock.settle()

  await $.agent.spawn({ description: 'notes', prompt: 'Write the changelog entry for this release' } as any)
  expect(spawned.find(s => s.description === 'notes')?.model).toBe('haiku')
})

test('the Skills and Btw tabs show recommendations and side questions', async ($, on) => {
  const spawned: any[] = []
  const clock = engine(on, spawned)
  await $.session.start({ cwd: 'C:\proj', surface: 'desktop', isInteractive: true })
  await clock.settle()

  await $.prompt.submit({ text: 'add a scroll animation to the hero' } as any)
  await clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-skills' })
  expect((await ui.find({ type: 'Text', text: /gsap-framer-scroll-animation/ }))?.text).toContain('/gsap')
  expect((await ui.find({ type: 'Text', text: /Restore: mv/ }))?.text).toContain('old-anim')

  await ui.press({ key: 'tab-btw' })
  expect((await ui.find({ type: 'Text', text: /what does the router skip/ }))?.text).toContain('router skip')
  await ui.unmount()
})

test('tool names map to service symbols, the app plumbing to none', async () => {
  expect(serviceOf('mcp__github__create_issue')?.label).toBe('GitHub')
  expect(serviceOf('Bash:gh')?.label).toBe('GitHub')
  expect(serviceOf('Bash:obsidian')?.label).toBe('Obsidian')
  expect(serviceOf('mcp__Roblox_Studio__execute_luau')?.label).toBe('Roblox Studio')
  expect(serviceOf('mcp__claude_ai_Higgsfield__jobs_wait')?.label).toBe('Higgsfield')
  expect(serviceOf('mcp__cfdebd71-e52f-4ffa-b634-1b1e4a49d9ce__search_threads')?.label).toBe('Gmail')
  expect(serviceOf('mcp__7d0a0488-0cf3-4265-abee-8ff634417d1b__notion-search')?.label).toBe('Notion')
  expect(serviceOf('mcp__ccd_turn__wrap_up')).toBe(undefined)
  expect(serviceOf('Read')).toBe(undefined)
  expect(serviceOf('Bash:ls')).toBe(undefined)
  expect(serviceOf('mcp__some-new-server__do_it')?.glyph).toBe('⬡')
  expect(servicesOf(['mcp__github__a', 'Bash:gh', 'mcp__qmd__query']).map(s => s.label)).toEqual(['GitHub', 'Notes search'])
})
