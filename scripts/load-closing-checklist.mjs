/**
 * Replaces the live closing checklist from a JSON file. Run in Google Cloud Shell:
 *   node scripts/load-closing-checklist.mjs list.json          shows what would change
 *   node scripts/load-closing-checklist.mjs list.json --write  saves it
 * File format: [["Category", [["Task", "Instructions", [days 0-6], [months 1-12], "red|yellow|green|blue"]]]]
 * Keep the file out of git. Past closings are not affected.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { applicationDefault, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'

const [file, flag] = process.argv.slice(2)
const groups = JSON.parse(readFileSync(file, 'utf8'))
initializeApp(process.env.FIRESTORE_EMULATOR_HOST ? { projectId: 'demo-swovel' } : { credential: applicationDefault(), projectId: 'swovel-hq' })
const ref = getFirestore().doc('closingTemplates/main')
const old = (await ref.get()).data()
const run = Date.now().toString(36)
const categories = groups.map(([name], c) => ({ id: `${run}-c${c + 1}`, name }))
const items = groups.flatMap(([, tasks], c) => tasks.map(([title, instructions = '', days = [], months = [], highlight = null], n) => ({ id: `${run}-${c + 1}-${n + 1}`, categoryId: categories[c].id, title, instructions, days, months, highlight: highlight || null, active: true })))
if (items.some((i) => !i.title || i.title.length > 200 || i.instructions.length > 1000)) throw new Error('A task is empty or too long.')

console.log(`Now: version ${old?.version ?? 0}, ${old?.items.length ?? 0} tasks, ${old?.demo ? 'sample' : 'real'} checklist`)
console.log(`New: ${categories.length} categories, ${items.length} tasks`)
if (flag === '--write') {
  if (old) writeFileSync(`checklist-before-${run}.log`, JSON.stringify(old))
  await ref.set({ name: 'Closing checklist', version: (old?.version ?? 0) + 1, categories, items, demo: false, updatedAt: FieldValue.serverTimestamp() })
  const saved = (await ref.get()).data()
  console.log(`Saved: version ${saved.version}, ${saved.items.length} tasks`)
}
