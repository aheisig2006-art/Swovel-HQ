import type { Role } from './types'

/** Who can open a file. Each level includes everyone after it. */
export const AUDIENCES = ['everyone', 'closers', 'managers', 'manager'] as const
export type Audience = (typeof AUDIENCES)[number]
export const AUDIENCE_LABEL: Record<Audience, string> = { everyone: 'All employees', closers: 'Closers and managers', managers: 'Both managers', manager: 'Cafe Manager only' }
const READERS: Record<Audience, Role[]> = { everyone: ['employee', 'closer', 'supervisor', 'manager'], closers: ['closer', 'supervisor', 'manager'], managers: ['supervisor', 'manager'], manager: ['manager'] }
/** Stored on each file, because the security rules and the list query both check it. */
export const readersOf = (audience: Audience, active: boolean): Role[] => (active ? READERS[audience] : ['manager'])

export type Block =
  | { type: 'heading' | 'text'; text: string }
  | { type: 'bullets'; items: string[] }
  | { type: 'steps'; items: { n: number; text: string }[] }
  | { type: 'table'; head: string[]; rows: string[][] }

/** Plain typing rules: "# " heading, "- " bullet, "1. " step, "a | b" table row (first row is the header). */
export function parseBody(body: string): Block[] {
  const out: Block[] = []
  let gap = true
  for (const raw of body.split('\n')) {
    const line = raw.trim()
    if (!line) { gap = true; continue }
    const last = gap ? undefined : out.at(-1)
    const step = /^(\d{1,3})[.)]\s+(.*)$/.exec(line)
    if (/^#+\s/.test(line)) out.push({ type: 'heading', text: line.replace(/^#+\s+/, '') })
    else if (/^[-•*]\s/.test(line)) { const text = line.slice(1).trim(); if (last?.type === 'bullets') last.items.push(text); else out.push({ type: 'bullets', items: [text] }) }
    else if (step) { const item = { n: +step[1], text: step[2] }; if (last?.type === 'steps') last.items.push(item); else out.push({ type: 'steps', items: [item] }) }
    else if (line.includes('|')) { const cells = line.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()); if (last?.type === 'table') last.rows.push(cells); else out.push({ type: 'table', head: cells, rows: [] }) }
    else if (last?.type === 'text') last.text += `\n${line}`
    else out.push({ type: 'text', text: line })
    gap = false
  }
  return out
}
/** Every word must appear somewhere. Returns the first line that explains the match, or null for no match. */
export function searchFile(f: { title: string; section: string; body: string }, q: string): string | null {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const all = `${f.title}\n${f.section}\n${f.body}`.toLowerCase()
  if (!words.every((w) => all.includes(w))) return null
  const lines = f.body.split('\n').filter((l) => l.trim())
  const hit = lines.find((l) => words.every((w) => l.toLowerCase().includes(w))) ?? lines.find((l) => words.some((w) => l.toLowerCase().includes(w)))
  return (hit ?? '').replace(/^(#+|[-•*])\s+/, '').replace(/\*\*/g, '').replace(/\s*\|\s*/g, ' · ').slice(0, 140)
}
