// Mirror the static map data into Supabase (one-off, approved by the owner).
// Modes: dry-run (default, read-only) | apply (snapshot -> write -> re-read verify).
// Never deletes. Never touches rows outside the plan. Snapshot holds only the
// columns this script can change (no emails/phones), so it is safe as an artifact.
import { readFileSync, writeFileSync } from 'node:fs'

const MODE = process.env.MODE || 'dry-run'
const URL_ = (process.env.SUPABASE_URL || '').replace(/\/$/, '') + '/rest/v1'
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!process.env.SUPABASE_URL || !KEY) throw new Error('missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }
const plan = JSON.parse(readFileSync('scripts/reference-data/db-mirror-plan.json', 'utf8'))

async function get(path) {
  const r = await fetch(`${URL_}/${path}`, { headers: H })
  if (!r.ok) throw new Error(`GET ${path} -> ${r.status} ${await r.text()}`)
  return r.json()
}
async function count(table) {
  const r = await fetch(`${URL_}/${table}?select=id`, { headers: { ...H, Prefer: 'count=exact', Range: '0-0' } })
  return Number((r.headers.get('content-range') || '').split('/')[1])
}
async function send(method, path, body) {
  const r = await fetch(`${URL_}/${path}`, { method, headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${await r.text()}`)
  return r.json()
}

const out = { mode: MODE, before: {}, after: {}, changes: {} }
out.before.eg_project_grants = await count('eg_project_grants')
out.before.eg_intern_crews = await count('eg_intern_crews')

// --- project rows
const proj = plan.project_insert
const existing7k = await get(`eg_project_grants?select=id,title,latitude,longitude&project_slug=eq.${proj.project_slug}`)
const quintal = await get(`eg_project_grants?select=id,title,latitude,longitude,updated_at&title=ilike.*${encodeURIComponent(plan.project_fix.title_like)}*`)
if (quintal.length !== 1) throw new Error(`expected exactly 1 Quintal row, got ${quintal.length}`)

// --- crew rows
const ids = plan.crew_updates.map((u) => u.id)
const crewBefore = []
for (let i = 0; i < ids.length; i += 50) {
  crewBefore.push(...(await get(`eg_intern_crews?select=id,crew_name,latitude,longitude,status&id=in.(${ids.slice(i, i + 50).join(',')})`)))
}
if (crewBefore.length !== ids.length) throw new Error(`crew rows found ${crewBefore.length} != planned ${ids.length}`)
const toChange = plan.crew_updates.filter((u) => {
  const b = crewBefore.find((x) => x.id === u.id)
  return b.latitude !== u.latitude || b.longitude !== u.longitude || b.status !== u.status
})
const insertNames = plan.crew_inserts.map((c) => c.crew_name)
const dupIns = await get(`eg_intern_crews?select=id,crew_name&crew_name=in.(${insertNames.map((n) => `"${n.replace(/"/g, '""')}"`).join(',')})`)

out.changes = {
  project_insert: existing7k.length ? 'already present, skipped' : 'insert 7K Project',
  quintal_before: quintal[0],
  quintal_after: { latitude: plan.project_fix.latitude, longitude: plan.project_fix.longitude },
  crew_rows_to_update: toChange.length,
  crew_rows_planned: plan.crew_updates.length,
  crew_status_flips_to_inactive: toChange.filter((u) => u.status === 'inactive').length,
  crew_inserts_planned: plan.crew_inserts.length,
  crew_inserts_name_already_in_db: dupIns.map((x) => x.crew_name),
  crew_ambiguous_not_touched: plan.crew_ambiguous,
}

const snapshot = {
  taken_at: new Date().toISOString(),
  quintal: quintal[0],
  crews: crewBefore.filter((b) => toChange.some((u) => u.id === b.id)),
  note: 'Restore: PATCH each row back to these values; delete inserted rows by source_sheet=EG-Maps mirror and project_slug=7k-project.',
}
writeFileSync('db-mirror-snapshot.json', JSON.stringify(snapshot, null, 1))

if (MODE === 'apply') {
  if (!existing7k.length) await send('POST', 'eg_project_grants', proj)
  await send('PATCH', `eg_project_grants?id=eq.${quintal[0].id}`, { latitude: plan.project_fix.latitude, longitude: plan.project_fix.longitude })
  for (const u of toChange) await send('PATCH', `eg_intern_crews?id=eq.${u.id}`, { latitude: u.latitude, longitude: u.longitude, status: u.status })
  const skip = new Set(dupIns.map((x) => x.crew_name))
  const inserted = []
  for (const c of plan.crew_inserts) {
    if (skip.has(c.crew_name)) continue
    inserted.push(...(await send('POST', 'eg_intern_crews', c)))
  }
  out.changes.crew_inserted = inserted.length
  // verify by re-reading
  const q = await get(`eg_project_grants?select=title,latitude,longitude&or=(project_slug.eq.${proj.project_slug},title.ilike.*Quintal*)`)
  out.verify_projects = q
  let bad = 0
  for (let i = 0; i < ids.length; i += 50) {
    const rows = await get(`eg_intern_crews?select=id,latitude,longitude,status&id=in.(${ids.slice(i, i + 50).join(',')})`)
    for (const r of rows) {
      const u = plan.crew_updates.find((x) => x.id === r.id)
      if (r.latitude !== u.latitude || r.longitude !== u.longitude || r.status !== u.status) bad++
    }
  }
  out.verify_crew_mismatches = bad
}
out.after.eg_project_grants = await count('eg_project_grants')
out.after.eg_intern_crews = await count('eg_intern_crews')
console.log(JSON.stringify(out, null, 1))
if (MODE === 'apply' && out.verify_crew_mismatches) process.exit(1)
