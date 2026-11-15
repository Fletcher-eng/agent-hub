// The text one agent hands to the next. Pure, so the tests can check it.

/** Joins path parts with the separator the base path already uses. */
export function joinPath(base: string, ...parts: string[]): string {
  const sep = base.includes('\\') || (/^[A-Za-z]:/.test(base) && !base.includes('/')) ? '\\' : '/'
  return [base.replace(/[\\/]+$/, ''), ...parts].join(sep)
}

/** The `FILE: <path>` lines a planner ends its answer with. */
export function filesFrom(answer: string): string[] {
  return [...answer.matchAll(/^\s*FILE:\s*(.+?)\s*$/gm)]
    .map(m => m[1])
    .filter((f): f is string => Boolean(f))
    .slice(0, 30)
}

/** Marks a planner prompt that already carries its plan path. */
export const PLAN_PATH_MARK = 'Write the plan to this exact path:'

export function plannerPrompt(task: string, planFile: string): string {
  return `Task:\n${task}\n\n${PLAN_PATH_MARK} ${planFile}`
}

/** What the builder is told: the task, then every handed-over file, plan first. */
export function builderPrompt(task: string, planFile: string, answer: string): { prompt: string; files: string[] } {
  const files = [...new Set([planFile, ...filesFrom(answer)])].filter(f => f !== '')
  const prompt =
    `Task:\n${task}\n\nThe planning agent handed you these files. Read the plan first:\n` +
    files.map(f => `- ${f}`).join('\n')

  return { prompt, files }
}

export function handoffPrompt(brief: string, files: readonly string[]): string {
  return files.length ? `${brief}\n\nFiles handed to you:\n${files.map(f => `- ${f}`).join('\n')}` : brief
}
