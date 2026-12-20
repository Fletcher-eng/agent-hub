import { expect, test } from 'claude-code/testing'

import { activeDayFraction } from '../hooks/tokens'
import {
  claudeDir,
  clipText,
  desktopSessionsDir,
  firstString,
  isRealPrompt,
  lastActivity,
  parseLines,
  positiveInt,
  projectLabel,
  textOf,
  toolsUsed,
} from '../hooks/transcript'
import { serviceOf } from '../hooks/services'

const assistant = (content: unknown, model = 'claude-sonnet-5-5') => ({ type: 'assistant', message: { model, content } })

test('broken, cut and non-object lines are skipped without losing the rest', () => {
  const text = [
    '{"type":"user","n":1}',
    'null',
    '42',
    '[1,2]',
    '"a string"',
    '{ broken json',
    '',
    '   ',
    '\u0000\ufffd not json at all',
    '{"type":"assistant","n":2}',
    '{"type":"assistant","message":{"id":"cut',
  ].join('\n')
  expect(parseLines(text).map(r => r.n)).toEqual([1, 2])
  expect(parseLines('')).toEqual([])
  expect(parseLines(undefined as unknown as string)).toEqual([])
  // Windows line endings leave a stray \r that JSON.parse accepts as whitespace.
  expect(parseLines('{"a":1}\r\n{"a":2}\r\n').length).toBe(2)
})

test('odd message shapes read as empty instead of throwing', () => {
  expect(textOf(null)).toBe('')
  expect(textOf(7)).toBe('')
  expect(textOf([null, 5, { type: 'text' }, { type: 'text', text: 'hi' }, { type: 'text', text: 'there' }])).toBe('hi there')
  expect(clipText({} as unknown as string)).toBe('')
  expect(clipText('<system-reminder>x</system-reminder>  two\n lines')).toBe('x two lines')
  expect(clipText('abcdef', 4)).toBe('abc…')
  expect(firstString(undefined, 5, { a: 1 }, '', 'title')).toBe('title')
  expect(firstString(null)).toBe('')
  expect(isRealPrompt({ type: 'user', message: { content: 'build it' } })).toBe(true)
  expect(isRealPrompt({ type: 'user', message: null })).toBe(false)
  expect(isRealPrompt({ type: 'user', isMeta: true, message: { content: 'x' } })).toBe(false)
  expect(isRealPrompt({ type: 'user', message: { content: [{ type: 'tool_result', content: null }, null] } })).toBe(false)
  expect(isRealPrompt({ type: 'user', message: { content: '<command-name>/hub</command-name>' } })).toBe(false)
})

test('the last activity and the services used come from the tail, whatever else is in it', () => {
  const rows = [
    assistant([{ type: 'tool_use', name: 'mcp__github__create_issue', input: null }]),
    { type: 'assistant', message: null },
    { type: 'assistant', message: { content: 'not a list' } },
    assistant([{ type: 'text', text: 'on it' }, null, { type: 'tool_use', name: 'Bash', input: { command: '  gh pr list --state open' } }]),
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } },
  ]
  const act = lastActivity(rows)
  expect(act.kind).toBe('tool')
  expect(act.text).toBe('Bash: gh pr list --state open')
  // The command's first word, split on spaces: this is what names GitHub on a card.
  expect(act.tool).toBe('Bash:gh')
  expect(serviceOf(act.tool ?? '')?.label).toBe('GitHub')
  expect(act.model).toBe('claude-sonnet-5-5')
  expect(toolsUsed(rows)).toEqual(['Bash:gh', 'mcp__github__create_issue'])
  expect(toolsUsed([assistant([{ type: 'tool_use', name: 'Bash', input: { command: 'ls -la' } }, { type: 'tool_use', name: 'Read', input: {} }])])).toEqual([])
  expect(lastActivity([])).toEqual({ kind: 'none', text: '' })
  expect(lastActivity([assistant([{ type: 'text', text: 'All done.' }])]).kind).toBe('text')
  expect(lastActivity([assistant([{ type: 'tool_use' }])]).text).toBe('tool')
})

test('folders are found on Windows, macOS and Linux', () => {
  expect(desktopSessionsDir('win32', 'C:\\Users\\me', { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' })).toBe(
    'C:\\Users\\me\\AppData\\Roaming\\Claude\\claude-code-sessions',
  )
  expect(desktopSessionsDir('win32', 'C:\\Users\\me\\', {})).toBe('C:\\Users\\me\\AppData\\Roaming\\Claude\\claude-code-sessions')
  expect(desktopSessionsDir('darwin', '/Users/me')).toBe('/Users/me/Library/Application Support/Claude/claude-code-sessions')
  expect(desktopSessionsDir('linux', '/home/me')).toBe('/home/me/.config/Claude/claude-code-sessions')
  expect(desktopSessionsDir('linux', '/home/me', { XDG_CONFIG_HOME: '/cfg' })).toBe('/cfg/Claude/claude-code-sessions')
  expect(claudeDir('/home/me')).toBe('/home/me/.claude')
  expect(claudeDir('C:\\Users\\me', {}, '\\')).toBe('C:\\Users\\me\\.claude')
  expect(claudeDir('/home/me', { CLAUDE_CONFIG_DIR: ' /elsewhere ' })).toBe('/elsewhere')
  expect(claudeDir('/home/me', { CLAUDE_CONFIG_DIR: '  ' })).toBe('/home/me/.claude')
})

test('project folders read the same on every system', () => {
  expect(projectLabel('C--Users-me-My-App')).toBe('My App')
  expect(projectLabel('-Users-me-My-App')).toBe('My App')
  expect(projectLabel('-home-me-My-App')).toBe('My App')
  expect(projectLabel('-root-work')).toBe('work')
  expect(projectLabel('-home-me')).toBe('home')
  expect(projectLabel('C--Users-me')).toBe('home')
  expect(projectLabel('')).toBe('home')
  expect(projectLabel('-srv-builds-api')).toBe('srv builds api')
})

test('command-line numbers fall back when they are not positive numbers', () => {
  expect(positiveInt('40', 9)).toBe(40)
  expect(positiveInt(undefined, 9)).toBe(9)
  expect(positiveInt('abc', 9)).toBe(9)
  expect(positiveInt('-3', 9)).toBe(9)
  expect(positiveInt('0', 9)).toBe(9)
  expect(positiveInt('12.7', 9)).toBe(12)
})

test('the day is measured across working hours, not the clock', () => {
  const at = (h: number, m = 0) => new Date(2026, 10, 15, h, m)
  // Default window, 8:00 to 23:00.
  expect(activeDayFraction(at(3))).toBe(0)
  expect(activeDayFraction(at(8))).toBe(0)
  expect(activeDayFraction(at(15, 30))).toBe(0.5)
  expect(activeDayFraction(at(23))).toBe(1)
  expect(activeDayFraction(at(23, 59))).toBe(1)
  // A night owl: 20:00 to 4:00 gives the calendar day two four-hour stretches.
  const owl = { start: 20, end: 4 }
  expect(activeDayFraction(at(1), owl)).toBe(0.125)
  expect(activeDayFraction(at(10), owl)).toBe(0.5)
  expect(activeDayFraction(at(22), owl)).toBe(0.75)
  // No window at all falls back to the clock.
  expect(activeDayFraction(at(12), { start: 0, end: 0 })).toBe(0.5)
  expect(activeDayFraction(at(12), { start: 0, end: 24 })).toBe(0.5)
  expect(activeDayFraction(at(12), { start: Number.NaN, end: 24 })).toBe(0.5)
})
