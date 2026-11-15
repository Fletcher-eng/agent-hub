export type HubSubagent = {
  id: string
  type: string
  description: string
  model: string
  lastAt: number
  status: 'working' | 'stopped' | 'done'
  doing: string
  /** The raw name of the tool behind `doing`, for its service symbol. */
  doingTool?: string
  /** MCP tools and service CLIs it used lately, newest first. */
  tools?: string[]
}

export type HubSession = {
  id: string
  source: 'desktop' | 'terminal' | 'sdk'
  title: string
  cwd: string
  branch: string
  model: string
  lastAt: number
  sizeMb: number
  status: 'active' | 'recent' | 'idle'
  isArchived: boolean
  lastPrompt: string
  doing: string
  doingTool?: string
  tools?: string[]
  subagents: HubSubagent[]
}

/** A /btw side question: from prompt history, or caught live with its answer. */
export type HubBtw = {
  question: string
  answer?: string
  at: number
  project: string
  sessionId: string
  sessionTitle: string
  isLive?: boolean
}

export type HubScan = {
  scannedAt: number
  total?: number
  sessions: HubSession[]
  btw?: HubBtw[]
  error?: string
}

export type HubSkillMatch = {
  name: string
  folder: string
  description: string
  source: 'installed' | 'project' | 'plugin' | 'archived'
  score: number
  why: string[]
  byMeaning?: boolean
}

/** Skill recommendations for one task: the latest prompt or a search. */
export type HubSkills = {
  count: number
  bySource: Record<string, number>
  query: string
  matches: HubSkillMatch[]
  at: number
  isSearch: boolean
  error?: string
}

/** A model alias, or `session` to keep the session's own model. */
export type HubModelChoice = 'haiku' | 'sonnet' | 'opus' | 'fable' | 'session'

/** The person's routing settings, kept across sessions in the store. */
export type HubRouteConfig = {
  models: Record<HubTier, HubModelChoice>
  neverUp: boolean
  useClassifier: boolean
  rules: { word: string; tier: HubTier }[]
}

/** An agent of this session, as the mod saw it start and work. */
export type HubLiveAgent = {
  id: string
  description: string
  type: string
  model: string
  status: string
  lastTool: string
  lastToolKey?: string
  tools: number
  /** MCP tools and service CLIs it called, first seen first. */
  toolNames?: string[]
  startedAt: number
}

/** One agent-to-agent connection: a pipeline or a handoff tool call. */
export type HubLink = {
  id: string
  kind: 'pipeline' | 'handoff'
  task: string
  from: string
  to: string
  files: string[]
  stage: 'planning' | 'building' | 'running' | 'done' | 'failed'
  plannerId?: string
  builderId?: string
  planFile?: string
  note: string
  at: number
}

export type HubTier = 'simple' | 'standard' | 'complex'

/** One routing decision on a subagent spawn or a /quick task. */
export type HubRoute = {
  at: number
  description: string
  tier: HubTier | 'pinned' | 'skipped'
  model: string
  parentModel: string
  how: 'rule' | 'classifier' | 'local' | 'pinned' | 'skipped' | 'quick'
  reason: string
  /** Predicted spend before the run, from earlier runs on that model. */
  estimate?: { tokens: number; usd: number; basis: string }
}


/** Tokens split the way the API bills them. */
export type HubUsage = { input: number; output: number; cacheWrite: number; cacheRead: number }

/** One transcript (a session or a subagent) as the token scan saw it. */
export type HubTokenFile = {
  id: string
  title: string
  project: string
  model: string
  isSubagent: boolean
  isActive: boolean
  lastAt: number
  tokens30: number
  cost30: number
  cacheReads: number
  cacheWrites: number
  bigOutputs: number
  reads: Record<string, number>
  lastContext: number
}

export type HubTokenFinding = {
  kind: 'cache' | 'output' | 'rereads' | 'context' | 'skills' | 'routing'
  title: string
  where: string
  detail: string
  /** Estimated US dollars saved by the fix. */
  saving: number
  command?: string
}

/** The token scan: daily totals by model family, top files, findings. */
export type HubTokens = {
  scannedAt: number
  days: Record<string, Record<string, HubUsage>>
  files: HubTokenFile[]
  agents: Record<string, { usage: HubUsage; model: string }>
  findings: HubTokenFinding[]
  unusedSkills: string[]
  skillCount: number
  error?: string
}

/** Token-reduction switches and limits, kept across sessions. */
export type HubReduceConfig = {
  wasteFinder: boolean
  compactNudge: boolean
  compactAt: number
  briefWarn: boolean
  briefMaxTokens: number
  outputCaps: boolean
  outputMaxChars: number
  truncateOutputs: boolean
  localOffload: boolean
  budgetTokens: number
  budgetUsd: number
  /** The mod compacts the main conversation once its context passes autoCompactAt. */
  autoCompact: boolean
  autoCompactAt: number
  /** Skip Claude Code's own automatic compaction (its threshold), not /compact. */
  blockEngineCompact: boolean
  /** What every compaction should keep, passed as /compact instructions. */
  compactKeep: string
}

/** Optional local model settings. Off unless turned on. */
export type HubLocalConfig = {
  isOn: boolean
  provider: 'ollama' | 'openai'
  baseUrl: string
  model: string
  embedModel: string
  useClassifier: boolean
  useEmbeddings: boolean
  useSummaries: boolean
  useDigests: boolean
  useLocalTier: boolean
}

export type HubLocalStatus = {
  isOk: boolean
  ms: number
  models: string[]
  at: number
  error?: string
}

/** Local one-line summaries, keyed by session or agent id. */
export type HubDigests = Record<string, { text: string; at: number }>

/** Kinds of request the adaptive style tells apart. */
export type HubStyleKind = 'question' | 'build' | 'debug' | 'explain' | 'review'

/** How replies are drawn and written, kept across sessions. */
export type HubStyleConfig = {
  /** Draw `> [!NOTE]` and "✶ Insight" blocks as coloured callouts. */
  drawCallouts: boolean
  /** The base style added to the system prompt for new conversations. */
  base: 'default' | 'concise' | 'explanatory' | 'teaching' | 'custom'
  customText: string
  /** Add a one-line style hint fitted to each prompt. */
  isAdaptive: boolean
  hints: Record<HubStyleKind, string>
}

export type HubTab = 'sessions' | 'agents' | 'links' | 'router' | 'skills' | 'btw' | 'tokens' | 'style' | 'library'

/** What a Library entry is. `link` is one the person added by hand. */
export type HubLibKind = 'plugin' | 'mod' | 'skill' | 'connector' | 'marketplace' | 'link'

/** One thing that extends Claude Code, with where it lives. */
export type HubLibItem = {
  id: string
  kind: HubLibKind
  name: string
  description: string
  /** Marketplace, folder or setting it came from. */
  source: string
  isOn?: boolean
  /** `owner/repo` on GitHub, when known. */
  repo?: string
  /** The page to open: the GitHub folder, else a homepage or registry page. */
  url?: string
  homepage?: string
  /** The line that installs or restores it. */
  install?: string
  folder?: string
  path?: string
}

export type HubLibrary = { at: number; items: HubLibItem[]; error?: string }

/** One repository a GitHub search found. */
export type HubGhResult = {
  repo: string
  description: string
  stars: number
  url: string
  updatedAt: string
  topics: string[]
}

export type HubGhSearch = {
  query: string
  topic: string
  at: number
  results: HubGhResult[]
  isLoading: boolean
  error?: string
}

/** Everything on the Library tab the person can change, kept across sessions. */
export type HubLibConfig = {
  kinds: Record<Exclude<HubLibKind, 'link'>, boolean>
  /** Show only entries that have a GitHub repository. */
  githubOnly: boolean
  /** Include archived skills. */
  showArchived: boolean
  pinned: string[]
  hidden: string[]
  /** Links added by hand: any URL, or `owner/repo` for GitHub. */
  links: { name: string; url: string }[]
  /** GitHub topics offered for search, first one picked by default. */
  topics: string[]
  /** How many entries each group shows before "more". */
  perGroup: number
  /** Tabs taken off the tab bar. */
  hiddenTabs: HubTab[]
  /** Extra words added to every GitHub search, e.g. "claude". */
  searchSuffix: string
}

declare module 'claude-code' {
  interface PluginState {
    'agent-hub': {
      scan: Shaped<HubScan | null>
      live: Shaped<HubLiveAgent[]>
      links: Shaped<HubLink[]>
      routes: Shaped<HubRoute[]>
      skills: Shaped<HubSkills | null>
      btwLive: Shaped<HubBtw[]>
      routeConfig: Shaped<HubRouteConfig>
      tokens: Shaped<HubTokens | null>
      reduceConfig: Shaped<HubReduceConfig>
      localConfig: Shaped<HubLocalConfig>
      localStatus: Shaped<HubLocalStatus | null>
      digests: Shaped<HubDigests>
      liveUsage: Shaped<HubUsage & { model: string; mod: number; usd: number; context: number }>
      styleConfig: Shaped<HubStyleConfig>
      lastStyleKind: HubStyleKind | ''
      tab: HubTab
      routerOn: boolean
      isScanning: boolean
      showIdle: boolean
      library: Shaped<HubLibrary | null>
      ghSearch: Shaped<HubGhSearch | null>
      libConfig: Shaped<HubLibConfig>
      libFilter: string
      libExpanded: string[]
    }
  }
}
