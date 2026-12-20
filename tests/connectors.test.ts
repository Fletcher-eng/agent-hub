import { expect, test } from 'claude-code/testing'

import { packageOf } from '../hooks/connectors'

test('a connector is named after its package', () => {
  expect(packageOf('npx', ['-y', '@scope/server-pkg@1.2.3'])).toEqual({ label: '@scope/server-pkg', url: 'https://www.npmjs.com/package/@scope/server-pkg' })
  expect(packageOf('C:\\Program Files\\nodejs\\npx.cmd', ['some-mcp'])).toEqual({ label: 'some-mcp', url: 'https://www.npmjs.com/package/some-mcp' })
  expect(packageOf('pnpm', ['dlx', 'some-mcp'])).toEqual({ label: 'some-mcp', url: 'https://www.npmjs.com/package/some-mcp' })
  expect(packageOf('/usr/local/bin/uvx', ['mcp-server-git'])).toEqual({ label: 'mcp-server-git', url: 'https://pypi.org/project/mcp-server-git/' })
  expect(packageOf('uv', ['tool', 'run', 'mcp-server-git'])).toEqual({ label: 'mcp-server-git', url: 'https://pypi.org/project/mcp-server-git/' })
  expect(packageOf('npx', ['-y', 'git+https://github.com/owner/repo.git#main'])).toEqual({ repo: 'owner/repo', url: 'https://github.com/owner/repo' })
  expect(packageOf('node', ['server.js'])).toEqual({ label: 'node' })
})

test('nothing that could be a key is ever read out of the arguments', () => {
  const secret = 'sk_live_SECRET123'
  const cases: [unknown, unknown][] = [
    // after the package
    ['npx', ['-y', 'pkg', '--token', secret]],
    ['npx', ['pkg', secret]],
    // after an option this mod does not know: it may take a value
    ['npx', ['--token', secret, 'pkg']],
    ['npx', ['--token', secret]],
    ['npx', [`--token=${secret}`, 'pkg']],
    ['uvx', ['--from', secret, 'tool-name']],
    // a plain program with the key as its only argument
    ['my-server', [secret]],
    ['node', ['server.js', '--api-key', secret]],
    // a GitHub address carrying a token
    ['npx', [`https://${secret}@github.com/owner/repo.git`]],
    ['npx', [`https://github.com/owner/repo.git?token=${secret}`]],
    // odd shapes
    ['npx', secret],
    ['npx', [{ key: secret }, 5, null]],
    [{ command: secret }, []],
    [undefined, undefined],
  ]
  for (const [command, args] of cases) {
    expect(JSON.stringify(packageOf(command, args)).includes('SECRET')).toBe(false)
  }
  expect(packageOf('npx', ['--token', secret, 'pkg'])).toEqual({ label: 'npx' })
  expect(packageOf('npx', [`https://github.com/owner/repo.git?token=${secret}`])).toEqual({ repo: 'owner/repo', url: 'https://github.com/owner/repo' })
})
