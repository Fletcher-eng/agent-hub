import type { RenderChildren, RenderElement } from 'claude-code'

import type { HubGhSearch, HubLibConfig, HubLibItem, HubLibrary, HubTab } from '../types'
import {
  ALL_TABS,
  DEFAULT_LIB_CONFIG,
  KIND_INFO,
  PER_GROUP_CHOICES,
  fmtStars,
  installHint,
  parseLink,
  viewLibrary,
} from './library'
import { ago, clip } from './state'

/** What the Library tab is drawn from, handed in by the pane. */
export type LibraryCtx = {
  // The surface's elements, from $.ui.resolve.
  el: { Box: any; Text: any; Button: any; Input: any; Select: any; Link: any }
  inner: number
  section: (title: string, count?: number | string, isFirst?: boolean) => RenderElement
  stack: (items: RenderElement[]) => RenderElement | null
  empty: (text: string) => RenderElement
  check: (key: string, on: boolean, label: string, press: () => unknown) => RenderElement
  library: HubLibrary | null
  items: HubLibItem[]
  config: HubLibConfig
  filter: string
  expanded: string[]
  gh: HubGhSearch | null
  act: {
    scan: () => unknown
    save: (change: (c: HubLibConfig) => HubLibConfig) => unknown
    setFilter: (text: string) => unknown
    toggleExpanded: (kind: string) => unknown
    searchGithub: (query: string, topic: string) => unknown
  }
}

const toggle = <T,>(list: readonly T[], v: T) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v])

export function libraryTab(ctx: LibraryCtx): RenderChildren {
  const { Box, Text, Button, Input, Select, Link } = ctx.el
  const { inner, config, act } = ctx
  const view = viewLibrary(ctx.items, config, ctx.filter)

  /** Where an entry lives, as a link: ⎇ owner/repo on GitHub, else ↗ host. */
  const where = (i: HubLibItem) => {
    if (!i.url && !i.repo) return null
    const href = i.url ?? `https://github.com/${i.repo}`
    let host = ''
    try {
      host = new URL(href).host
    } catch {}
    return (
      <Text wrap="truncate-end">
        <Text color={i.repo ? 'text' : 'suggestion'}>{i.repo ? '⎇ ' : '↗ '}</Text>
        <Link href={href}>{clip(i.repo ?? host, inner - 4)}</Link>
        {i.repo && i.url && !/^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(i.url) ? <Text dimColor> · folder</Text> : ''}
      </Text>
    )
  }

  const entry = (i: HubLibItem) => {
    const k = KIND_INFO[i.kind]
    const isPinned = config.pinned.includes(i.id)
    const right = i.kind === 'skill' && i.source === 'installed' ? '' : i.source
    return (
      <Box key={`lib-${i.id}`} flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between">
          <Text wrap="truncate-end">
            <Text color={k.color}>{k.glyph} </Text>
            <Text bold={i.isOn !== false}>{clip(i.kind === 'skill' && i.source !== 'archived' ? `/${i.name}` : i.name, inner - right.length - 3)}</Text>
            {i.isOn === false && i.kind !== 'skill' ? <Text dimColor> off</Text> : ''}
          </Text>
          <Text dimColor>{clip(right, 22)}</Text>
        </Box>
        <Box flexDirection="column" paddingLeft={2}>
          {i.description && (
            <Text dimColor wrap="truncate-end">
              {clip(i.description, inner)}
            </Text>
          )}
          {where(i)}
          {i.install && (
            <Text wrap="truncate-end">
              <Text dimColor>⎿ </Text>
              <Text dimColor>{clip(i.install, inner - 2)}</Text>
            </Text>
          )}
          <Box flexDirection="row" columnGap={2}>
            <Button key={`pin-${i.id}`} plain onPress={() => act.save(c => ({ ...c, pinned: toggle(c.pinned, i.id) }))}>
              {isPinned ? '★ Unpin' : '☆ Pin'}
            </Button>
            {i.kind === 'link' ? (
              <Button
                key={`rm-${i.id}`}
                plain
                onPress={() => act.save(c => ({ ...c, links: c.links.filter(l => `link:${l.url}` !== i.id) }))}
              >
                Remove
              </Button>
            ) : (
              <Button key={`hide-${i.id}`} plain onPress={() => act.save(c => ({ ...c, hidden: toggle(c.hidden, i.id) }))}>
                Hide
              </Button>
            )}
          </Box>
        </Box>
      </Box>
    )
  }

  const counts = (['plugin', 'mod', 'skill', 'connector', 'marketplace'] as const)
    .map(kind => {
      const n = ctx.items.filter(i => i.kind === kind && !(kind === 'skill' && i.source === 'archived' && !config.showArchived)).length
      return n ? `${n} ${(n === 1 ? KIND_INFO[kind].label : KIND_INFO[kind].plural).toLowerCase()}` : ''
    })
    .filter(Boolean)
  const onGithub = ctx.items.filter(i => i.repo).length

  const topic = ctx.gh?.topic ?? config.topics[0] ?? ''

  return (
    <Box flexDirection="column">
      {/* ---------------------------------------------- find and filter */}
      <Box flexDirection="row" justifyContent="space-between">
        <Text dimColor tabular>
          {ctx.library ? `${counts.join(' · ')} · ${onGithub} on GitHub` : 'Reading what is installed…'}
        </Text>
        <Button key="lib-refresh" plain onPress={() => act.scan()}>
          ↻ Refresh
        </Button>
      </Box>
      {ctx.library?.error && <Text color="error">{ctx.library.error}</Text>}
      <Input
        key="lib-filter"
        label="Filter "
        placeholder={ctx.filter || 'name, owner/repo, marketplace…'}
        submitLabel="filter"
        onSubmit={(q: string) => act.setFilter(q.trim())}
      />
      <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
        {(['plugin', 'mod', 'skill', 'connector', 'marketplace'] as const).map(kind =>
          ctx.check(`lib-kind-${kind}`, config.kinds[kind], KIND_INFO[kind].plural, () =>
            act.save(c => ({ ...c, kinds: { ...c.kinds, [kind]: !c.kinds[kind] } })),
          ),
        )}
        {ctx.check('lib-gh-only', config.githubOnly, 'On GitHub only', () => act.save(c => ({ ...c, githubOnly: !c.githubOnly })))}
        {ctx.filter ? (
          <Button key="lib-clear" plain onPress={() => act.setFilter('')}>
            ✕ Clear “{clip(ctx.filter, 20)}”
          </Button>
        ) : (
          ''
        )}
      </Box>

      {/* ---------------------------------------------- pinned */}
      {view.pinned.length > 0 && ctx.section('Pinned', view.pinned.length)}
      {ctx.stack(view.pinned.map(entry))}

      {/* ---------------------------------------------- groups */}
      {view.groups.map(g => {
        const isOpen = ctx.expanded.includes(g.kind)
        const shown = isOpen ? g.items : g.items.slice(0, config.perGroup)
        return (
          <Box key={`lib-group-${g.kind}`} flexDirection="column">
            {ctx.section(KIND_INFO[g.kind].plural, g.total)}
            {ctx.stack(shown.map(entry))}
            {g.total > config.perGroup && (
              <Box marginTop={1}>
                <Button key={`lib-more-${g.kind}`} plain onPress={() => act.toggleExpanded(g.kind)}>
                  {isOpen ? '▾ Show fewer' : `▸ Show all ${g.total}`}
                </Button>
              </Box>
            )}
          </Box>
        )
      })}
      {ctx.library && view.shownCount === 0 && (
        <Box marginTop={1}>{ctx.empty(ctx.filter ? `Nothing matches “${clip(ctx.filter, 30)}”.` : 'Nothing to show with these filters.')}</Box>
      )}

      {/* ---------------------------------------------- your links */}
      {ctx.section('Add a link')}
      <Input
        key="lib-add-link"
        label="Link "
        placeholder="name = https://…   or   owner/repo"
        submitLabel="add"
        onSubmit={(text: string) => {
          const l = parseLink(text)
          if (l) act.save(c => (c.links.some(x => x.url === l.url) ? c : { ...c, links: [...c.links, l] }))
        }}
      />
      <Text dimColor wrap="wrap">
        Any web address: a repo, a skill pack, docs, a connector's page. They show under Your links.
      </Text>

      {/* ---------------------------------------------- GitHub */}
      {ctx.section('Find on GitHub', ctx.gh?.results.length ? ctx.gh.results.length : undefined)}
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Select
          key="lib-gh-topic"
          options={[...config.topics.map(t => ({ value: t, label: `#${t}` })), { value: '', label: 'any topic' }]}
          value={topic}
          onSelect={(v: string) => act.searchGithub(ctx.gh?.query ?? '', String(v))}
        />
      </Box>
      <Input
        key="lib-gh-search"
        label="Search "
        placeholder={ctx.gh?.query || 'skills, plugins, mods, MCP servers…'}
        submitLabel="search"
        onSubmit={(q: string) => act.searchGithub(q.trim(), topic)}
      />
      {ctx.gh?.isLoading && <Text dimColor>Searching GitHub…</Text>}
      {ctx.gh?.error && (
        <Text color="warning" wrap="wrap">
          {ctx.gh.error}
        </Text>
      )}
      {ctx.gh && !ctx.gh.isLoading && !ctx.gh.error && ctx.gh.results.length === 0 && ctx.empty('No repositories found.')}
      {ctx.stack(
        (ctx.gh?.results ?? []).map(r => {
          const isSaved = config.links.some(l => l.url === r.url)
          return (
            <Box key={`gh-${r.repo}`} flexDirection="column">
              <Box flexDirection="row" justifyContent="space-between">
                <Text wrap="truncate-end">
                  <Text>⎇ </Text>
                  <Link href={r.url}>{clip(r.repo, inner - 14)}</Link>
                </Text>
                <Text dimColor tabular>
                  ★ {fmtStars(r.stars)}
                  {r.updatedAt ? ` · ${ago(Date.parse(r.updatedAt))}` : ''}
                </Text>
              </Box>
              <Box flexDirection="column" paddingLeft={2}>
                {r.description && (
                  <Text dimColor wrap="wrap">
                    {clip(r.description, inner * 2)}
                  </Text>
                )}
                <Text wrap="truncate-end">
                  <Text dimColor>⎿ </Text>
                  <Text dimColor>{clip(installHint(r), inner - 2)}</Text>
                </Text>
                <Button
                  key={`gh-save-${r.repo}`}
                  plain
                  onPress={() =>
                    act.save(c => (isSaved ? { ...c, links: c.links.filter(l => l.url !== r.url) } : { ...c, links: [...c.links, { name: r.repo, url: r.url }] }))
                  }
                >
                  {isSaved ? '★ Saved to Your links' : '☆ Save to Your links'}
                </Button>
              </Box>
            </Box>
          )
        }),
      )}
      {(ctx.gh?.results.length ?? 0) > 0 && (
        <Text color="warning" wrap="wrap">
          Read a repo before installing it: look for lifecycle hooks, code fetched from the web, and anything that reads keys or tokens.
        </Text>
      )}

      {/* ---------------------------------------------- customise */}
      {ctx.section('Customise')}
      <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
        {ctx.check('lib-archived', config.showArchived, 'Include archived skills', () => act.save(c => ({ ...c, showArchived: !c.showArchived })))}
      </Box>
      <Box flexDirection="row" justifyContent="space-between">
        <Text dimColor>Entries per group</Text>
        <Select
          key="lib-per-group"
          options={PER_GROUP_CHOICES.map(n => ({ value: String(n), label: String(n) }))}
          value={String(config.perGroup)}
          onSelect={(v: string) => act.save(c => ({ ...c, perGroup: Number(v) || c.perGroup }))}
        />
      </Box>
      <Input
        key="lib-topics"
        label="GitHub topics "
        placeholder={config.topics.join(', ')}
        submitLabel="save"
        onSubmit={(text: string) => {
          const topics = text
            .split(/[,\s]+/)
            .map(t => t.replace(/^#/, '').replace(/[^\w-]/g, ''))
            .filter(Boolean)
          if (topics.length) act.save(c => ({ ...c, topics }))
        }}
      />
      <Input
        key="lib-suffix"
        label="Add to every search "
        placeholder={config.searchSuffix || 'e.g. claude'}
        submitLabel="save"
        onSubmit={(text: string) => act.save(c => ({ ...c, searchSuffix: text.trim() }))}
      />
      <Box marginTop={1} flexDirection="column">
        <Text dimColor>Tabs shown</Text>
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          {ALL_TABS.filter(t => t.id !== 'library').map(t =>
            ctx.check(`lib-tab-${t.id}`, !config.hiddenTabs.includes(t.id), t.label, () =>
              act.save(c => ({ ...c, hiddenTabs: toggle(c.hiddenTabs, t.id as HubTab) })),
            ),
          )}
        </Box>
      </Box>
      <Box marginTop={1} flexDirection="row" flexWrap="wrap" columnGap={2}>
        {view.hiddenCount > 0 && (
          <Button key="lib-unhide" plain onPress={() => act.save(c => ({ ...c, hidden: [] }))}>
            Unhide {view.hiddenCount} hidden
          </Button>
        )}
        <Button key="lib-reset" plain onPress={() => act.save(c => ({ ...DEFAULT_LIB_CONFIG, links: c.links }))}>
          Reset Library settings (keeps your links)
        </Button>
      </Box>
      {ctx.library && (
        <Text dimColor tabular>
          Read {ago(ctx.library.at)} ago
        </Text>
      )}
    </Box>
  )
}
