// Naming an MCP connector from the command that starts it, without ever
// showing a secret. Plain TypeScript with no imports, so scripts/library.mjs
// can import it under Node's type stripping and the tests can check it.

export type ConnectorPackage = { label?: string; url?: string; repo?: string }

const githubRepoOf = (arg: string): string | undefined => {
  const m = arg.match(/^(?:git\+)?(?:https:\/\/|git@)github\.com[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?].*)?$/i)
  return m ? `${m[1]}/${m[2]}` : undefined
}

// Words a package runner takes before the package name.
const RUNNER_WORDS = new Set(['exec', 'dlx', 'x', 'run', 'tool', 'create'])
// Options known to take no value, so the argument after them can be the package.
const BARE_FLAGS = new Set(['-y', '--yes', '-q', '--quiet', '--silent', '--offline', '--prefer-offline', '--no-install', '--'])

const baseName = (command: string) =>
  (command.split(/[\\/]/).pop() ?? '')
    .replace(/\.(cmd|exe|bat)$/i, '')
    .toLowerCase()

/**
 * The package a stdio server runs, with a link to its registry page.
 *
 * Arguments are where keys hide, so very little is read from them. A GitHub
 * address is kept as `owner/repo` alone. Otherwise only the first plain
 * argument of a known package runner is read as a name, and only when
 * nothing but value-free options come before it: the argument after any
 * other option may be a key, so then the command alone is shown.
 */
export function packageOf(command: unknown, argList: unknown): ConnectorPackage {
  const cmd = baseName(typeof command === 'string' ? command : '')
  const args = Array.isArray(argList) ? argList.filter((a): a is string => typeof a === 'string') : []
  const gh = args.map(githubRepoOf).find(Boolean)
  if (gh) return { repo: gh, url: `https://github.com/${gh}` }
  const isNode = cmd === 'npx' || cmd === 'bunx' || cmd === 'pnpm' || cmd === 'npm' || cmd === 'yarn'
  const isPython = cmd === 'uvx' || cmd === 'pipx' || cmd === 'uv'
  if (!isNode && !isPython) return { label: cmd }
  let pkg: string | undefined
  for (const a of args) {
    if (BARE_FLAGS.has(a) || RUNNER_WORDS.has(a)) continue
    if (!a.startsWith('-')) pkg = a
    break
  }
  if (!pkg || !/^(@[\w.-]+\/)?[\w.-]+(@[\w.^~-]+)?$/.test(pkg)) return { label: cmd }
  const bare = pkg.replace(/(.)@[\w.^~-]+$/, '$1')
  return isNode
    ? { label: bare, url: `https://www.npmjs.com/package/${bare}` }
    : { label: bare, url: `https://pypi.org/project/${bare}/` }
}
