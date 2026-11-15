import { expect, mock, test } from 'claude-code/testing'

import {
  DEFAULT_LIB_CONFIG,
  connectorsInUse,
  githubRepo,
  githubSearchArgs,
  installHint,
  normalizeLibConfig,
  parseGithub,
  parseLink,
  viewLibrary,
} from '../hooks/library'
import type { HubLibItem } from '../types'

const ITEMS: HubLibItem[] = [
  {
    id: 'plugin:apollo-skills@claude-plugins-official',
    kind: 'plugin',
    name: 'apollo-skills',
    description: 'Agent skills for Apollo GraphQL',
    source: 'claude-plugins-official',
    isOn: true,
    repo: 'apollographql/skills',
    url: 'https://github.com/apollographql/skills',
    install: '/plugin install apollo-skills@claude-plugins-official',
  },
  { id: 'mod:agent-hub', kind: 'mod', name: 'agent-hub', description: 'Dashboard pane', source: 'dev folder', isOn: true },
  { id: 'skill:installed:gstack', kind: 'skill', name: 'gstack', description: 'Browser QA', source: 'installed', repo: 'garrytan/gstack', url: 'https://github.com/garrytan/gstack' },
  { id: 'skill:archived:old', kind: 'skill', name: 'old', description: 'Parked', source: 'archived' },
  { id: 'connector:user:qmd', kind: 'connector', name: 'qmd', description: 'stdio · qmd', source: 'user' },
  { id: 'marketplace:claude-video', kind: 'marketplace', name: 'claude-video', description: '', source: 'git', repo: 'bradautomates/claude-video', url: 'https://github.com/bradautomates/claude-video' },
]

const GH = [
  { fullName: 'acme/claude-skill-pack', description: 'Skills for Claude', stargazersCount: 1520, url: 'https://github.com/acme/claude-skill-pack', updatedAt: new Date().toISOString() },
  { fullName: 'acme/mcp-server-notes', description: 'An MCP server for notes', stargazersCount: 40, url: 'https://github.com/acme/mcp-server-notes', updatedAt: '' },
]

test('links typed by hand are read as name = url, a URL, or owner/repo', () => {
  expect(parseLink('Docs = https://code.claude.com/docs')).toEqual({ name: 'Docs', url: 'https://code.claude.com/docs' })
  expect(parseLink('anthropics/skills')).toEqual({ name: 'anthropics/skills', url: 'https://github.com/anthropics/skills' })
  expect(parseLink('javascript:alert(1)')).toBeUndefined()
  expect(parseLink('')).toBeUndefined()
  expect(githubRepo('git@github.com:garrytan/gstack.git')).toBe('garrytan/gstack')
})

test('the view applies kinds, GitHub-only, archived, pins, hides and the filter', () => {
  const base = viewLibrary(ITEMS, DEFAULT_LIB_CONFIG, '')
  expect(base.groups.map(g => g.kind)).toEqual(['plugin', 'mod', 'connector', 'marketplace', 'skill'])
  // archived skills are left out by default
  expect(base.groups.find(g => g.kind === 'skill')?.total).toBe(1)

  const cfg = normalizeLibConfig({ ...DEFAULT_LIB_CONFIG, githubOnly: true, pinned: ['mod:agent-hub'], hidden: ['marketplace:claude-video'] })
  const v = viewLibrary(ITEMS, cfg, '')
  expect(v.hiddenCount).toBe(1)
  expect(v.groups.flatMap(g => g.items).every(i => i.repo)).toBe(true)
  expect(viewLibrary(ITEMS, normalizeLibConfig({ pinned: ['mod:agent-hub'] }), '').pinned.map(i => i.name)).toEqual(['agent-hub'])

  expect(viewLibrary(ITEMS, DEFAULT_LIB_CONFIG, 'apollo').shownCount).toBe(1)
  expect(viewLibrary(ITEMS, normalizeLibConfig({ kinds: { skill: false } }), '').groups.some(g => g.kind === 'skill')).toBe(false)
})

test('a stored config falls back to safe values', () => {
  const c = normalizeLibConfig({ perGroup: 7, topics: [], hiddenTabs: ['tokens', 'library', 'nope'], links: [{ name: 1 }] })
  expect(c.perGroup).toBe(DEFAULT_LIB_CONFIG.perGroup)
  expect(c.topics).toEqual(DEFAULT_LIB_CONFIG.topics)
  expect(c.hiddenTabs).toEqual(['tokens'])
  expect(c.links).toEqual([])
})

test('GitHub search passes only plain words and a topic to gh', () => {
  const args = githubSearchArgs('browser qa; rm -rf /', 'claude-skills', 'claude')
  expect(args.slice(0, 3)).toEqual(['gh', 'search', 'repos'])
  expect(args.join(' ')).not.toContain(';')
  expect(args).toContain('--topic')
  expect(args).toContain('claude')
  const results = parseGithub(JSON.stringify(GH), 'claude-skills')
  expect(results[0]?.repo).toBe('acme/claude-skill-pack')
  expect(installHint(results[0]!)).toContain('git clone https://github.com/acme/claude-skill-pack')
  expect(installHint(results[1]!)).toContain('MCP server')
})

test('connectors seen in use are added unless already listed', () => {
  const found = connectorsInUse(['mcp__claude_ai_Notion__notion-search', 'mcp__qmd__query'], ITEMS)
  expect(found.map(f => f.name)).toEqual(['Notion'])
  expect(found[0]?.url).toBe('https://www.notion.so')
})

// ------------------------------------------------------------ the tab

const PANE = {
  plugin: 'agent-hub',
  component: 'Pane',
  requestId: 'agent-hub',
  props: { title: 'Agent Hub', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 200 }, view: {} },
} as const

function engine(on: any, calls: string[][]) {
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
    const argv: string[] = Array.isArray(e.argv) ? e.argv : []
    calls.push(argv)
    const line = argv.join(' ')
    const out = line.includes('library.mjs')
      ? { at: Date.now(), items: ITEMS }
      : argv[0] === 'gh'
        ? GH
        : line.includes('skills.mjs')
          ? { count: 0, bySource: {}, matches: [] }
          : line.includes('tokens.mjs')
            ? null
            : { scannedAt: Date.now(), sessions: [], btw: [] }
    return { value: { exitCode: 0, stdout: JSON.stringify(out), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('model.classify', () => ({ value: 'simple' }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  return clock
}

test('the Library tab links everything, pins, adds links and searches GitHub', async ($, on) => {
  const calls: string[][] = []
  const clock = engine(on, calls)
  await $.session.start({ cwd: 'C:\\proj', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-library' })

  expect(await ui.find({ type: 'Text', text: /3 on GitHub/ })).toBeTruthy()
  expect(await ui.find({ text: /apollographql\/skills/ })).toBeTruthy()
  expect(await ui.find({ text: /plugin install apollo-skills/ })).toBeTruthy()

  // pin the mod: it moves to Pinned
  await ui.press({ key: 'pin-mod:agent-hub' })
  expect(await ui.find({ type: 'Text', text: /^Pinned/ })).toBeTruthy()

  // add a link by hand
  await ui.input({ key: 'lib-add-link', text: 'anthropics/skills' })
  expect(await ui.find({ text: /anthropics\/skills/ })).toBeTruthy()

  // filter narrows the list
  await ui.input({ key: 'lib-filter', text: 'gstack' })
  expect(await ui.find({ text: /apollographql\/skills/ })).toBeFalsy()
  expect(await ui.find({ text: /garrytan\/gstack/ })).toBeTruthy()
  await ui.press({ key: 'lib-clear' })

  // GitHub search runs gh with the words and the topic
  await ui.input({ key: 'lib-gh-search', text: 'browser qa' })
  await clock.settle()
  const gh = calls.find(c => c[0] === 'gh')
  expect(gh?.join(' ')).toContain('search repos browser qa --topic claude-code-plugin')
  expect(await ui.find({ text: /acme\/claude-skill-pack/ })).toBeTruthy()
  expect(await ui.find({ text: /Read a repo before installing/ })).toBeTruthy()

  // tabs can be taken off the bar
  await ui.press({ key: 'lib-tab-btw' })
  await ui.press({ key: 'tab-sessions' })
  expect(await ui.find({ key: 'tab-btw' })).toBeFalsy()
  await ui.unmount()
})

test('minimized to a widget, the pane shows only the counts', async ($, on) => {
  const clock = engine(on, [])
  await $.session.start({ cwd: 'C:\proj', surface: 'desktop', isInteractive: true })
  await clock.settle()
  const rail = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget', anchoredEdges: [] } } as any)
  expect(await rail.find({ type: 'Text', text: /Agent Hub/ })).toBeTruthy()
  expect(await rail.find({ type: 'Text', text: /live$/ })).toBeTruthy()
  expect(await rail.find({ key: 'tab-sessions' })).toBeFalsy()
  await rail.unmount()
  const full = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await full.find({ key: 'tab-sessions' })).toBeTruthy()
  await full.unmount()
})
