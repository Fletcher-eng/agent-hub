import { expect, test } from 'claude-code/testing'

import { cleanScan, scriptFailure, scriptJson } from '../hooks/state'

test('a script that could not run is explained in plain words', () => {
  expect(scriptFailure({ stdout: '', stderr: 'TypeError [ERR_UNKNOWN_FILE_EXTENSION]: Unknown file extension ".ts" for /x/hooks/tokens.ts', exitCode: 1 })).toContain(
    'Node.js 22.18 or newer',
  )
  expect(scriptFailure({ stdout: '', stderr: "'node' is not recognized as an internal or external command", exitCode: 1 })).toBe('Node.js was not found on PATH')
  expect(scriptFailure({ stdout: '', stderr: 'spawn node ENOENT' })).toBe('Node.js was not found on PATH')
  expect(scriptFailure({ stdout: '', stderr: 'file:///x/scan.mjs:3\n  boom()\n  ^\nReferenceError: boom is not defined\n    at x', exitCode: 1 })).toBe(
    'ReferenceError: boom is not defined',
  )
  expect(scriptFailure({ stdout: '', stderr: '', exitCode: 137 })).toBe('the script stopped with exit code 137')
  expect(scriptFailure({})).toBe('the script printed nothing')
})

test('script output is read as JSON or refused with the reason', () => {
  expect(scriptJson({ stdout: ' {"a":1}\n', stderr: '', exitCode: 0 })).toEqual({ a: 1 })
  let message = ''
  try {
    scriptJson({ stdout: '{"a":', stderr: '', exitCode: 0 })
  } catch (err) {
    message = (err as Error).message
  }
  expect(message).toBe('the script printed nothing')
  message = ''
  try {
    scriptJson({ stdout: '', stderr: 'Error: disk on fire', exitCode: 1 })
  } catch (err) {
    message = (err as Error).message
  }
  expect(message).toBe('Error: disk on fire')
})

test('a scan with odd or missing fields still gives sessions the pane can draw', () => {
  const scan = cleanScan(
    {
      scannedAt: 'yesterday',
      sessions: [
        null,
        'nonsense',
        { title: 'no id, so left out' },
        { id: 's1', title: 7, cwd: null, status: 'exploding', source: 'carrier pigeon', subagents: 'none', tools: [1, 'mcp__github__x'], lastAt: 'soon' },
        { id: 's2', title: 'Fine', status: 'active', source: 'desktop', isArchived: true, subagents: [null, { id: 'a1', status: 'working', tools: null }, { status: 'weird' }] },
      ],
      btw: [null, { question: 'why?', at: 5, project: 9 }, { answer: 'no question' }],
    },
    1000,
  )
  expect(scan.scannedAt).toBe(1000)
  expect(scan.total).toBe(2)
  expect(scan.sessions.map(s => s.id)).toEqual(['s1', 's2'])
  const s1 = scan.sessions[0]!
  expect(s1.title).toBe('Untitled')
  expect(s1.cwd).toBe('')
  expect(s1.status).toBe('idle')
  expect(s1.source).toBe('terminal')
  expect(s1.subagents).toEqual([])
  expect(s1.tools).toEqual(['mcp__github__x'])
  expect(s1.lastAt).toBe(0)
  const s2 = scan.sessions[1]!
  expect(s2.isArchived).toBe(true)
  expect(s2.subagents.map(a => a.status)).toEqual(['working', 'stopped'])
  expect(s2.subagents[0]!.tools).toEqual([])
  expect(s2.subagents[1]!.type).toBe('agent')
  expect(scan.btw).toEqual([{ question: 'why?', at: 5, project: '', sessionId: '', sessionTitle: '' }])
  expect(scan.error).toBeUndefined()
})

test('a scan with no list is an error, and a fresh install is simply empty', () => {
  for (const bad of [null, 5, 'text', [], {}, { sessions: 'many' }]) {
    let message = ''
    try {
      cleanScan(bad)
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toBe('the scan printed no list')
  }
  let message = ''
  try {
    cleanScan({ error: 'EACCES: permission denied' })
  } catch (err) {
    message = (err as Error).message
  }
  expect(message).toBe('EACCES: permission denied')
  const fresh = cleanScan({ scannedAt: 5, total: 0, sessions: [], btw: [] })
  expect(fresh.sessions).toEqual([])
  expect(fresh.total).toBe(0)
  expect(cleanScan({ sessions: [], error: 'partly read' }).error).toBe('partly read')
})
