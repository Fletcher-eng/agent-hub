# Agent Hub: mission control for Claude Code

If you run more than one Claude Code session at a time, you know the feeling. One terminal is refactoring, the desktop app is writing tests, three subagents are off doing something, and you have no idea which of them is stuck, which is finished, or how many tokens the whole lot burned this afternoon.

Agent Hub is a free, open-source mod (MIT) that puts all of that in one pane beside your chat. You can see every session and every agent on your computer, hand a plan from a planning agent straight to a building agent, and let easy jobs run on cheaper models without lifting a finger. It also keeps a tidy library of every skill, plugin and MCP connector you have installed, each with a link to its GitHub repo, and lets you search GitHub for new ones without leaving Claude Code.

I built it because I wanted Claude Code to feel like one workspace rather than a dozen separate windows. It follows Claude Code's own light and dark themes and draws its cards the way Claude Code draws its own, so it looks like it was always meant to be there.

## Get it running

Agent Hub needs Claude Code and Node.js on your PATH. Until the marketplace line is published, load it from the folder:

```bash
claude --plugin-dir /path/to/agent-hub
```

Then type `/hub`. The pane opens beside the chat, and the keys 1 to 9 jump between its tabs.

## What you get

The header always shows the live picture: sessions running, agents working, handoffs in flight, jobs routed cheaper and tokens spent today. Below it sit nine tabs. Each card also shows the services its agents touched, with a small symbol for each one (⎇ GitHub, ◆ Obsidian, ▣ Roblox Studio, ✉ Gmail, ▤ Notion, ◐ Figma, ◎ Chrome and more), so you can tell at a glance that a session is busy in your GitHub repo or your Notion workspace.

### Sessions (1)

Every Claude Code session on your computer, from the terminal and from the desktop app's Code tab, sorted into "active now", "earlier this hour" and "idle". Each card tells you what the session is doing right now and which of its subagents are still working. The scan reads only the start and end of each transcript, so even multi-gigabyte histories refresh in a moment, and it updates every 30 seconds. Chats on claude.ai live on Anthropic's servers, so they can't appear here.

### Agents (2)

This session's subagents with their type, model and last tool call, plus the subagents working in your other sessions and the ones that finished recently.

### Links (3): planner to builder

This is the part I'm proudest of. Type `/pipeline <task>` and a planning agent on Fable writes a proper plan file. The moment it finishes, Agent Hub hands that plan, along with every file the planner flagged, to a building agent on Sonnet. You get the careful thinking of a strong model and the fast, cheaper hands of another, with no copying and pasting in between. Agents can also pass files to each other directly through the `handoff` tool.

### Router (4): stop paying top price for easy work

Plenty of subagent jobs are simple: rename this, summarise that, find a file. The Router spots them and moves them to a cheaper model, and the tab shows every decision with the reason behind it. You stay in charge of all of it, and your choices are remembered:

- the model for each tier (simple, standard and complex), or "session's model" to leave a tier alone
- whether a tier may ever move to a model stronger than the session's own (off by default)
- whether a quick Haiku check judges the prompts the wording rules can't place
- your own rules, written as `word = simple | standard | complex`, which win over the built-in ones

`/quick <task>` runs a job on the cheapest model that can handle it.

### Skills (5)

Every prompt you send gets a short list of the skills that fit it, ranked from every skill on your computer, including ones inside plugins and ones you have archived. If the best match is archived, the card shows the exact command that brings it back. You can also search for any task, or type `/find-skills <task>`.

### Btw (6)

Your `/btw` side questions in one place. Claude Code doesn't save their answers, so older ones show the question alone, while the ones you ask in this session are caught along with Claude's answer.

### Tokens (7) and `/tokens`

An honest look at where your tokens go. Agent Hub adds up the usage in every transcript, counting each response once, and caches the totals so a refresh takes about a third of a second after the first scan.

- **Spend** for today, the last 7 days and the last 30 days, plus this session on its own.
- **A forecast** of where today will land at your current pace, with a 14-day chart.
- **A prediction before each subagent starts**, based on what similar runs cost on that model.
- **Biggest spenders** by model and by session, and how much the Router saved you.
- **Ways to cut it**, such as a cache that keeps breaking, huge tool results, files read over and over, an overgrown context, and skills you haven't used in a month (each one's description loads into every session).
- **Guard rails** you can turn on: a nudge to `/compact`, automatic compacting at a size you choose (with a note of what must survive it), warnings on long briefs, and daily token or dollar budgets that warn you at 80 % and 100 %.

Costs are estimates from the API list prices in `hooks/tokens.ts` (November 2026), which you can edit. A subscription is billed differently.

### Style (8)

Make Claude's replies easier on the eyes and closer to how you like to read.

- `> [!NOTE]`, `[!TIP]`, `[!WARNING]` and similar callouts, plus the "✶ Insight" blocks, are drawn as coloured panels instead of plain quotes. The saved reply is untouched.
- Pick a base writing style (Concise, Explanatory, Teaching or your own words). It takes effect from the next conversation, so your current one keeps its cache.
- Turn on adaptive hints and each prompt gets a one-line nudge that fits it, whether you're asking a question, fixing a bug or asking for a review. The hints are yours to edit.

### Library (9) and `/library`

Everything that extends your Claude Code, in one list, with a link to where it lives. It takes about half a second to build:

- **Plugins and mods**, linked to their GitHub repo, and straight to the right subfolder when a marketplace keeps several plugins in one repo.
- **Skills** from your own folder, the project, plugins and the archive (hidden until you switch it on), linked through their frontmatter or their git remote.
- **MCP connectors** with their name, host and package. Agent Hub never shows environment values, headers, arguments or URL paths, because that is where keys tend to hide.
- **Marketplaces**, each with the line that adds it.

Every entry has its install or restore line ready to copy, and you can pin your favourites to the top or hide the ones you never touch.

**Find on GitHub** searches by topic and sorts by stars, so new plugins, skills and MCP servers are a few keystrokes away. Each result shows how it's usually installed and can be saved to your list. It needs the GitHub CLI signed in (`gh auth login`). Please read a repo before you install it, since plugins and skills can run code on your computer. `/library <words>` runs the same search right from the prompt.

You can shape the Library to suit you, and it remembers your choices: which kinds to show, GitHub-only mode, how long each group is, links you add yourself (`name = https://…` or `owner/repo`), the topics you search, words added to every search, and which tabs appear on the bar. Reset puts it all back and keeps your own links.

## Optional: your own local model

If you run Ollama or LM Studio, Agent Hub can use it for small jobs and save you more Claude tokens. It's off until you turn it on in the Router tab, it only talks to addresses on your own computer, and everything falls back quietly if the local server is off or slow.

- It sorts unclear subagent tasks before the Haiku check.
- It matches skills by meaning, not just keywords.
- It writes one-line summaries of active sessions and finished agents.
- It takes text-only `/quick` jobs such as rewrites, summaries and name ideas. Anything that needs files or tools stays on Claude.

## Commands

`/hub`, `/pipeline <task>`, `/quick <task>`, `/find-skills <task>`, `/tokens` and `/library [search words]`.

## For contributors

The pane lives in `hooks/register.tsx`, with the logic for each tab in its own file under `hooks/` and the scanners in `scripts/`. Run the tests with `claude plugin test .` and check the mod with `claude plugin validate .`. Ideas, bug reports and pull requests are very welcome.

## License

MIT. See `LICENSE`.
