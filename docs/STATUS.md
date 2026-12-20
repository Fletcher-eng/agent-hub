# Agent Hub status

What the README promises, and how far each promise has been checked. Updated for version 0.3.0.

## How to read this

Each line carries one of four marks.

| Mark | Meaning |
| :- | :- |
| Working | The code is there and was exercised in this pass, by a test that ran or by running the script against real files. |
| Built, engine check pending | The code is there, it type checks, and a test for it exists in `tests/`, but that test needs the Claude Code engine and could not run where this pass was done. |
| Partly built | Something the README says is missing or thinner than described. |
| Not checkable here | Needs a real Claude Code session, the desktop app, or an outside service. |

### What "checked" meant in this pass

The pass was done on Linux with Node.js 22.23.5 and Claude Code 2.1.353, in a place where mods are switched off by policy. That shaped what could be run.

- `claude plugin validate .` ran and passes, with one advisory about a missing icon.
- `claude plugin test .` could not run. It stops with "hooks modules are turned off here". So the 15 tests that drive the engine (they take `$` and `on`) have not been run since the changes in this pass. They ran before only on the owner's machine.
- The 34 tests that need no engine were run with a small stand in for `claude-code/testing` kept outside the repo. All 34 pass. Before this pass there were 21 of them and all 21 passed.
- The type check ran against the declarations Anthropic publishes on GitHub (`mods/types/claude-code.d.ts`), with the compiler options that file recommends. It reports 0 errors before and after. The GitHub copy may describe a slightly different Claude Code version from the one you run.
- Every scanner script was run against a made up home folder holding broken JSON lines, lines that are `null` or a number, cut lines, binary junk, an empty transcript, a folder named like a transcript, a 145 MB transcript, damaged settings and plugin records, and MCP servers with secrets in every place a secret can sit. No script crashed, none printed a secret, and the big file took 73 ms to scan for sessions and 424 ms for tokens (81 ms once cached).
- Every tab of the pane, and the widget, was drawn as text from that scanner output with a stand in for the engine's drawing calls, at 72 and 34 columns and with an empty home. Nothing threw and no `undefined` or `NaN` reached the text. This shows the drawing code copes with odd data. It does not show how Claude Code paints it.
- Adding this folder as a marketplace and installing `agent-hub@agent-hub` from it worked, in a throwaway config folder.

## The checklist

### Getting it running

| Promise | Status | Notes |
| :- | :- | :- |
| Install from a marketplace | Working | `marketplace.json` validates and a local add plus install succeeded. Installing from the GitHub address needs this branch merged and pushed first. |
| Load from a folder with `--plugin-dir` | Not checkable here | Unchanged from before. |
| `/hub` opens the pane, keys 1 to 9 switch tabs | Built, engine check pending | |
| Starts as a compact widget on the desktop app | Built, engine check pending | Drawn here as text. The look in the desktop app needs the desktop app. |
| Follows the light and dark themes | Not checkable here | Colours are theme keys throughout, never fixed values. |

### Header

| Promise | Status | Notes |
| :- | :- | :- |
| Sessions running, agents working, handoffs in flight, jobs routed cheaper, tokens today | Built, engine check pending | All five drew correctly from fixture data. |
| Service symbols on each card | Working | Fixed in this pass: commands run through Bash were split on the letter "s", so `gh`, Obsidian and Firebase CLI use never showed. Now tested. |

### Nine tabs

| Tab | Status | Notes |
| :- | :- | :- |
| 1 Sessions | Working for the scan, engine check pending for the tab | Reads only the start and end of each transcript. The 30 second refresh is a timer in the engine. |
| 1 Sessions, desktop app titles and archive state | Partly built | Before this pass only the Windows folder was read. macOS and Linux folders are now read too, but those two paths come from how Electron apps usually store data and were not confirmed against a real install. |
| 2 Agents | Built, engine check pending | |
| 3 Links, `/pipeline` and the `handoff` tool | Built, engine check pending | The prompt building is tested. Spawning real agents is not checkable here. |
| 4 Router, tiers, rules, "never stronger", Haiku check, `/quick` | Working for the rules, engine check pending for the rest | The Haiku check has no time limit of its own in the mod. It relies on Claude Code's own request handling. See open points. |
| 5 Skills, per prompt matches, search, `/find-skills`, archive restore line | Working for the ranking script, engine check pending for the tab | |
| 6 Btw | Built, engine check pending | |
| 7 Tokens, spend, by model, biggest spenders, findings, guard rails, `/tokens` | Working for the maths and the scan, engine check pending for the tab | |
| 7 Tokens, forecast | Working | Finished in this pass. The share of the day behind us was a placeholder marked for the owner, based on the clock. It now counts across working hours, 8 to 23 by default, set by `WORK_HOURS` in `hooks/tokens.ts`. The owner may want different hours. |
| 7 Tokens, prediction before each subagent | Working for the maths | |
| 7 Tokens, "about a third of a second after the first scan" | Working | 81 ms on the fixture. Real histories will differ. |
| 8 Style, callout panels, base style, adaptive hints | Working for the text handling, engine check pending for the drawing | |
| 9 Library, plugins, mods, skills, connectors, marketplaces, pins, hides, own links | Working for the scan and the view logic, engine check pending for the tab | Run against real install records made by `claude plugin install`. |
| 9 Library never shows env values, headers, arguments or URL paths | Working | Tightened in this pass. An argument that followed an unknown option could be shown as the package name. Now only the first plain argument of a known package runner is read, and only when nothing but value free options come before it. Tested with secrets in fourteen positions. |
| 9 Find on GitHub and `/library <words>` | Not checkable here | Needs the `gh` CLI signed in. The argument building and result parsing are tested. |

### Local model

| Promise | Status | Notes |
| :- | :- | :- |
| Off until turned on, localhost only, falls back quietly | Working | A non local address is refused, a dead server answers "fetch failed" and the mod carries on. In this pass redirects were also refused, so a local server cannot pass a request on to another address. |
| Sorting, meaning based skill matches, summaries, text only `/quick` | Not checkable here | Needs Ollama or LM Studio running. |

### Robustness

| Promise | Status | Notes |
| :- | :- | :- |
| Transcript content is never sent anywhere | Working | Every process and network call in the mod was read. The only outbound paths are the Haiku check (a subagent brief, through Claude Code itself), GitHub search (the words typed), and a local model on localhost. The README now says so. |
| Missing folders, huge files, malformed lines | Working | See the fixture run above. A fresh install now shows an empty list where it used to show "no projects folder" in red. |
| Windows, macOS and Linux paths | Working for the logic | Path building and project names are tested for all three. Only Linux was actually run. |
| `CLAUDE_CONFIG_DIR` is honoured | Working | Added in this pass. |
| Hooks cannot block or slow Claude Code if the hub errors | Working by design, engine check pending | The mods docs say a hook that throws or runs out of time is skipped and Claude Code carries on. No hook in this mod refuses anything on failure. Scans run in the background and are never awaited by a prompt, a tool call or a turn. In this pass the session start hook was made to survive unreadable settings and refused registrations, and commands and the handoff tool now answer with the reason when they fail. |
| A scanner that cannot run says why | Working | New in this pass: an old Node.js or a missing Node.js is named in the pane. |

## Open points for the owner

1. Run `claude plugin test .` on your own machine. It is the one check this pass could not do, and `hooks/register.tsx` changed.
2. Open the pane in the terminal and in the desktop app and look at each tab once.
3. Add an icon before submitting to Anthropic's directory: a square PNG at `.claude-plugin/icon.png`, 512 to 2048 px a side, under 2 MB. The validator notes the first one submitted may be kept for good, so pick it with care.
4. Decide whether `WORK_HOURS` (8 to 23) suits you.
5. Confirm where the desktop app keeps `claude-code-sessions` on macOS and Linux.
6. The marketplace is named `agent-hub`, the same as the plugin. The docs advise a marketplace name other authors are unlikely to pick, because a person can only register one marketplace per name. Renaming it later changes the install line.
7. `plugin.json` sets no `engines` range. The docs warn that the field makes Claude Code 2.0.15 to 2.1.75 reject the manifest, and the lowest version that runs this mod is not known to me, so it was left out.
8. `network.hosts` lists `localhost`, `127.0.0.1` and `api.github.com`. The validator accepts them. The docs do not say whether a loopback address belongs in that list, and GitHub is reached through the `gh` CLI, not by the mod itself, so treat the list as a statement of intent.
9. The Haiku check in the Router can hold a subagent's start for as long as that one model request takes. A time limit could be added, but it would need a test in the real engine.
10. The version is now 0.3.0. Claude Code keeps people on the version in `plugin.json` until it changes, so bump it with every release. `claude plugin tag` makes the matching git tag.
