// Agent Hub's bridge to an optional local model server (Ollama, or any
// OpenAI-compatible server such as LM Studio). Only localhost addresses are
// accepted, so nothing here ever leaves this computer.
//
// Usage (the request JSON comes on stdin, one JSON answer goes to stdout):
//   node local-ai.mjs status  {provider, baseUrl}
//   node local-ai.mjs chat    {provider, baseUrl, model, prompt, maxTokens?}
//   node local-ai.mjs embed   {provider, baseUrl, model, texts: string[]}
//   node local-ai.mjs skills  {provider, baseUrl, model, query, skills: [{name, text, mtime}]}
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const TIMEOUT_MS = Number(process.env.AGENT_HUB_LOCAL_TIMEOUT ?? 3000)
const LONG_TIMEOUT_MS = 60_000

function localBase(raw) {
  const u = new URL(raw)
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('only http addresses are allowed')
  if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(u.hostname)) {
    throw new Error(`only localhost servers are allowed, not ${u.hostname}`)
  }
  // Node resolves "localhost" to IPv6 first on Windows; Ollama listens on IPv4.
  if (u.hostname === 'localhost') u.hostname = '127.0.0.1'
  return u.toString().replace(/\/$/, '')
}

async function call(url, body, ms) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  try {
    const res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      // A local server may not pass the request on to another address.
      redirect: 'error',
      signal: ctl.signal,
    })
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

async function status({ provider, baseUrl }) {
  const base = localBase(baseUrl)
  const t0 = Date.now()
  const j = provider === 'openai' ? await call(`${base}/models`, null, TIMEOUT_MS) : await call(`${base}/api/tags`, null, TIMEOUT_MS)
  const models = provider === 'openai' ? (j.data ?? []).map(m => m.id) : (j.models ?? []).map(m => m.name)
  return { isOk: true, ms: Date.now() - t0, models }
}

async function chat({ provider, baseUrl, model, prompt, maxTokens = 200, timeoutMs }) {
  const base = localBase(baseUrl)
  const ms = timeoutMs ?? LONG_TIMEOUT_MS
  if (provider === 'openai') {
    const j = await call(
      `${base}/chat/completions`,
      { model, messages: [{ role: 'user', content: prompt }], max_tokens: maxTokens, temperature: 0.2 },
      ms,
    )
    return { text: j.choices?.[0]?.message?.content ?? '', usage: j.usage ?? null }
  }
  const j = await call(
    `${base}/api/chat`,
    { model, messages: [{ role: 'user', content: prompt }], stream: false, think: false, options: { num_predict: maxTokens, temperature: 0.2 } },
    ms,
  )
  return { text: j.message?.content ?? '', usage: { input: j.prompt_eval_count ?? 0, output: j.eval_count ?? 0 } }
}

async function embed({ provider, baseUrl, model, texts }) {
  const base = localBase(baseUrl)
  if (provider === 'openai') {
    const j = await call(`${base}/embeddings`, { model, input: texts }, LONG_TIMEOUT_MS)
    return { vectors: (j.data ?? []).map(d => d.embedding) }
  }
  const j = await call(`${base}/api/embed`, { model, input: texts }, LONG_TIMEOUT_MS)
  return { vectors: j.embeddings ?? [] }
}

export const cosine = (a, b) => {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

/** Ranks skills by meaning. Skill vectors are cached by name + mtime. */
export async function skills({ provider, baseUrl, model, query, skills: list }) {
  const cacheFile = path.join(os.tmpdir(), `agent-hub-skill-vectors-${model.replace(/[^\w.-]/g, '_')}.json`)
  let cache = {}
  try {
    cache = JSON.parse(await fs.readFile(cacheFile, 'utf8'))
  } catch {}
  const missing = list.filter(s => cache[s.name]?.mtime !== s.mtime)
  const put = (s, v) => {
    if (v) cache[s.name] = { mtime: s.mtime, v }
  }
  for (let i = 0; i < missing.length; i += 16) {
    const batch = missing.slice(i, i + 16)
    // nomic-embed-text wants task prefixes; other models ignore them.
    const texts = batch.map(s => `search_document: ${s.text}`.slice(0, 1200))
    try {
      const { vectors } = await embed({ provider, baseUrl, model, texts })
      batch.forEach((s, k) => put(s, vectors[k]))
    } catch {
      // one bad text fails the batch: embed one at a time and skip failures
      for (let k = 0; k < batch.length; k++) {
        try {
          put(batch[k], (await embed({ provider, baseUrl, model, texts: [texts[k]] })).vectors[0])
        } catch {}
      }
    }
  }
  if (missing.length) await fs.writeFile(cacheFile, JSON.stringify(cache)).catch(() => {})
  const { vectors } = await embed({ provider, baseUrl, model, texts: [`search_query: ${query}`] })
  const q = vectors[0] ?? []
  const scores = list.map(s => ({ name: s.name, score: cache[s.name] ? cosine(q, cache[s.name].v) : 0 }))
  scores.sort((a, b) => b.score - a.score)
  return { scores: scores.slice(0, 40), embedded: missing.length }
}

const ACTIONS = { status, chat, embed, skills }

async function main() {
  const action = process.argv[2]
  let input = ''
  for await (const chunk of process.stdin) input += chunk
  const req = input.trim() ? JSON.parse(input) : {}
  const fn = ACTIONS[action]
  if (!fn) throw new Error(`unknown action ${action}`)
  process.stdout.write(JSON.stringify(await fn(req)))
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) main().catch(err => {
  const msg = err?.name === 'AbortError' ? 'timed out' : String(err?.cause?.code ?? err?.message ?? err)
  process.stdout.write(JSON.stringify({ isOk: false, error: msg }))
})
