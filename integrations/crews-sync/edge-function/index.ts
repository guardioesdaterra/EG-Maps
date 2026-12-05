// crews-sync: ONE edge function for the crews data. Called by the Apps Script (CrewsSync.gs).
//
// Auth: the request must carry header x-sync-secret equal to the function secret CREWS_SYNC_SECRET.
// The anon key only gets the request through the Supabase gateway. The service role key is
// read from the function environment and never leaves it.
//
// Methods (POST {method, params}):
//   ping            health check, returns counts
//   reconcile       read-only diff between sheet rows and the database (the "0 duplicated, 0 missing" report)
//   upsert          insert new crews and update matched ones. Writes only with params.apply === true. Never deletes.
//   pull            returns db_id, coordinates, geo_source for the given sheet_uids (sheet write-back)
//   geocode_probe   resolve places for crews without coordinates. Writes only with params.write === true.
//   set_fields      edit allow-listed columns of one crew by id (manual correction)
//
// Deploy through CI only (supabase functions deploy crews-sync). Nothing here runs at import time.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SB_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SB_SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const SYNC_SECRET = Deno.env.get('CREWS_SYNC_SECRET') ?? ''

const TABLE = 'eg_intern_crews'
const PRIVATE_TABLE = 'eg_crew_private'
const LOG_TABLE = 'eg_crews_sync_log'

// Columns the sheet is allowed to set on the public crews row.
const SHEET_OWNED = ['crew_name', 'country', 'region', 'state_province', 'city', 'town', 'status'] as const
// Columns a manual set_fields call may edit.
const EDITABLE = [...SHEET_OWNED, 'latitude', 'longitude', 'geo_source', 'geo_confidence'] as const
const PRIVATE_FIELDS = ['phone', 'email', 'members'] as const
const PROTECTED_GEO = ['sheet', 'manual']

type Json = Record<string, unknown>
interface SheetCrew {
  crew_name: string; country?: string | null; region?: string | null; state_province?: string | null
  city?: string | null; town?: string | null; status?: string | null
  latitude?: number | null; longitude?: number | null
  source_sheet?: string; source_row?: number; sheet_uid?: string | null
  private?: Record<string, string>; links?: string[]
}
interface DbCrew extends Json { id: string; crew_name: string; country: string | null; sheet_uid: string | null }

const sb = createClient(SB_URL, SB_SERVICE, { auth: { persistSession: false } })

function norm(s: unknown): string {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^eg /, '').replace(/[^a-z0-9]+/g, ' ').trim()
}
// Spelling variants seen in the real master sheet and in the first DB import, one canonical country each.
const COUNTRY_FIX: Record<string, string> = {
  cameroun: 'cameroon', mauricius: 'mauritius', usa: 'usa', 'usa turtle island': 'usa', 'united states': 'usa', us: 'usa',
  'dr congo': 'dr congo', 'congo dr': 'dr congo', 'democratic republic of congo': 'dr congo', 'democratic republic of the congo': 'dr congo',
  'central africa republic': 'central african republic', 'central africa r': 'central african republic',
  'cote d ivoire': 'ivory coast', 'ivory coast': 'ivory coast', turkiye: 'turkey',
}
function ncountry(s: unknown): string {
  const n = norm(String(s ?? '').replace(/\s+R\.?$/i, ''))
  return COUNTRY_FIX[n] ?? n
}
const keyOf = (name: unknown, country: unknown) => `${norm(name)}|${ncountry(country)}`

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function allDbCrews(): Promise<DbCrew[]> {
  const out: DbCrew[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(TABLE).select('*').order('id').range(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...(data as DbCrew[]))
    if (!data || data.length < 1000) break
  }
  return out
}

interface Match { crew: SheetCrew; db?: DbCrew; how?: string; candidates?: DbCrew[] }

/** Match order: sheet_uid, then name+country (country empty on one side is a wildcard), then name only if unique. */
function matchAll(crews: SheetCrew[], db: DbCrew[]) {
  const byUid = new Map(db.filter((d) => d.sheet_uid).map((d) => [d.sheet_uid as string, d]))
  const byName = new Map<string, DbCrew[]>()
  for (const d of db) { const k = norm(d.crew_name); byName.set(k, [...(byName.get(k) ?? []), d]) }
  const used = new Set<string>()
  const matches: Match[] = []
  for (const c of crews) {
    let m: Match = { crew: c }
    const byU = c.sheet_uid ? byUid.get(c.sheet_uid) : undefined
    if (byU) m = { crew: c, db: byU, how: 'sheet_uid' }
    else {
      const sameName = (byName.get(norm(c.crew_name)) ?? []).filter((d) => !d.sheet_uid || !crews.some((x) => x.sheet_uid === d.sheet_uid))
      const withCountry = sameName.filter((d) => ncountry(d.country) === ncountry(c.country) && ncountry(c.country) !== '')
      const pool = withCountry.length ? withCountry : sameName.filter((d) => !ncountry(d.country) || !ncountry(c.country))
      const free = pool.filter((d) => !used.has(d.id))
      if (free.length === 1) m = { crew: c, db: free[0], how: withCountry.length ? 'name+country' : 'name' }
      else if (free.length > 1) {
        // same sheet and same row number is the legacy mirror key
        const legacy = free.filter((d) => d.source_sheet === c.source_sheet && d.source_row === c.source_row)
        if (legacy.length === 1) m = { crew: c, db: legacy[0], how: 'legacy_row' }
        else m = { crew: c, candidates: free }
      }
    }
    if (m.db) used.add(m.db.id)
    matches.push(m)
  }
  return { matches, used }
}

/** ALL CAPS text with no place data ("EGYPT R.", "GAMBIA"): a country label someone typed a lead next to. */
function isCountryLabel(name: unknown): boolean {
  const t = String(name ?? '').trim()
  return /[A-Z]/.test(t) && t === t.toUpperCase()
}

/** Rows that are really section headers or totals (for example "USA", "Total"), imported as crews by the first mirror. Reported only, never deleted. */
function nonCrewRows(db: DbCrew[]): DbCrew[] {
  const countries = new Set(db.map((d) => ncountry(d.country)).filter(Boolean))
  return db.filter((d) => {
    const n = norm(d.crew_name)
    const noPlace = !d.country && !d.city && !d.state_province && !d.town
    return noPlace && (['total', 'totals', 'totales', 'grand total'].includes(n) || countries.has(ncountry(d.crew_name)) || isCountryLabel(d.crew_name))
  })
}

function report(crews: SheetCrew[], dbAll: DbCrew[]) {
  const nonCrew = nonCrewRows(dbAll)
  const nonCrewIds = new Set(nonCrew.map((d) => d.id))
  const db = dbAll.filter((d) => !nonCrewIds.has(d.id))
  const { matches, used } = matchAll(crews, db)
  const toInsert = matches.filter((m) => !m.db && !m.candidates).map((m) => m.crew)
  const ambiguous = matches.filter((m) => m.candidates).map((m) => ({
    crew: m.crew.crew_name, country: m.crew.country ?? null, tab: m.crew.source_sheet, row: m.crew.source_row,
    db_candidates: m.candidates!.map((d) => ({ id: d.id, country: d.country, city: d.city, source_sheet: d.source_sheet, source_row: d.source_row })),
  }))
  const dbUnmatched = db.filter((d) => !used.has(d.id)).map((d) => ({ id: d.id, crew_name: d.crew_name, country: d.country, source_sheet: d.source_sheet, source_row: d.source_row }))
  const sheetKeys = new Map<string, SheetCrew[]>()
  for (const c of crews) { const k = keyOf(c.crew_name, c.country); sheetKeys.set(k, [...(sheetKeys.get(k) ?? []), c]) }
  const sheetDup = [...sheetKeys.entries()].filter(([, v]) => v.length > 1).map(([k, v]) => ({ key: k, rows: v.map((c) => `${c.source_sheet}!${c.source_row}`) }))
  const dbKeys = new Map<string, DbCrew[]>()
  for (const d of db) { const k = keyOf(d.crew_name, d.country); dbKeys.set(k, [...(dbKeys.get(k) ?? []), d]) }
  const dbDup = [...dbKeys.entries()].filter(([, v]) => v.length > 1).map(([k, v]) => ({ key: k, ids: v.map((d) => d.id) }))
  const matched = matches.filter((m) => m.db)
  const summary = {
    sheet_rows: crews.length, db_rows: db.length, matched: matched.length,
    matched_by: matched.reduce((a: Record<string, number>, m) => { a[m.how!] = (a[m.how!] ?? 0) + 1; return a }, {}),
    to_insert: toInsert.length, ambiguous: ambiguous.length, db_without_sheet_row: dbUnmatched.length,
    sheet_duplicates: sheetDup.length, db_duplicates: dbDup.length, db_non_crew_rows: nonCrew.length,
    // "0 duplicated, 0 missing" holds only when all of these are zero
    zero_dup_zero_missing: ambiguous.length === 0 && dbUnmatched.length === 0 && sheetDup.length === 0 && toInsert.length === 0,
  }
  return { matches, summary, toInsert, ambiguous, dbUnmatched, sheetDup, dbDup, nonCrew }
}

function publicPatch(c: SheetCrew, db?: DbCrew): Json {
  const patch: Json = {}
  for (const f of SHEET_OWNED) {
    const v = c[f]
    if (v !== undefined && v !== null && v !== '' && v !== (db ? db[f] : undefined)) patch[f] = v
  }
  if (c.latitude != null && c.longitude != null && (!db || db.latitude !== c.latitude || db.longitude !== c.longitude)) {
    patch.latitude = c.latitude; patch.longitude = c.longitude; patch.geo_source = 'sheet'
  }
  if (c.sheet_uid && (!db || db.sheet_uid !== c.sheet_uid)) patch.sheet_uid = c.sheet_uid
  if (c.source_sheet) { patch.source_sheet = c.source_sheet; patch.source_row = c.source_row }
  patch.name_norm = norm(c.crew_name); patch.country_norm = ncountry(c.country ?? db?.country)
  return patch
}

async function upsert(params: Json) {
  const crews = (params.crews ?? []) as SheetCrew[]
  const apply = params.apply === true
  const db = await allDbCrews()
  const r = report(crews, db)
  const plan = { inserts: 0, updates: 0, unchanged: 0, private_rows: 0, skipped_ambiguous: r.ambiguous.length }
  const privateRows: Json[] = []
  const written: Record<string, Json> = {}
  for (const m of r.matches) {
    if (m.candidates) continue
    const c = m.crew
    if (m.db) {
      const patch = publicPatch(c, m.db)
      const meaningful = Object.keys(patch).filter((k) => !['name_norm', 'country_norm', 'source_sheet', 'source_row'].includes(k))
      if (meaningful.length === 0) plan.unchanged++
      else {
        plan.updates++
        if (apply) { const { error } = await sb.from(TABLE).update(patch).eq('id', m.db.id); if (error) throw new Error(`update ${m.db.id}: ${error.message}`) }
      }
      if (c.sheet_uid) written[c.sheet_uid] = { id: m.db.id }
      if (c.private && Object.keys(c.private).length) privateRows.push({ crew_id: m.db.id, ...pick(c.private, PRIVATE_FIELDS) })
    } else {
      plan.inserts++
      if (apply) {
        const row = { ...publicPatch(c), status: c.status ?? 'active', exposure: 'internal' }
        const { data, error } = await sb.from(TABLE).insert(row).select('id').single()
        if (error) throw new Error(`insert ${c.crew_name}: ${error.message}`)
        if (c.private && Object.keys(c.private).length) privateRows.push({ crew_id: (data as Json).id, ...pick(c.private, PRIVATE_FIELDS) })
      }
    }
  }
  plan.private_rows = privateRows.length
  if (apply && privateRows.length) {
    const { error } = await sb.from(PRIVATE_TABLE).upsert(privateRows, { onConflict: 'crew_id' })
    if (error) throw new Error(`private upsert: ${error.message}`)
  }
  const summary = { applied: apply, ...plan, report: r.summary }
  if (apply) await sb.from(LOG_TABLE).insert({ method: 'upsert', summary })
  return { summary, ambiguous: r.ambiguous, db_without_sheet_row: r.dbUnmatched }
}

function pick(o: Record<string, string>, keys: readonly string[]): Json {
  const out: Json = {}
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k]
  return out
}

async function pull(params: Json) {
  const uids = (params.sheet_uids ?? []) as string[]
  const rows: Record<string, Json> = {}
  for (let i = 0; i < uids.length; i += 200) {
    const { data, error } = await sb.from(TABLE).select('id,sheet_uid,latitude,longitude,geo_source,status').in('sheet_uid', uids.slice(i, i + 200))
    if (error) throw new Error(error.message)
    for (const d of data as Json[]) rows[d.sheet_uid as string] = { id: d.id, latitude: d.latitude, longitude: d.longitude, geo_source: d.geo_source, sync_status: 'ok' }
  }
  return { rows }
}

async function geocodeProbe(params: Json) {
  const crews = ((params.crews ?? []) as SheetCrew[]).slice(0, 40)
  const write = params.write === true
  const results: Json[] = []
  for (const c of crews) {
    const q = [c.city ?? c.town, c.state_province, c.country].filter(Boolean).join(', ')
    if (!q) { results.push({ crew: c.crew_name, status: 'no place data' }); continue }
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=3&q=${encodeURIComponent(q)}`
    const res = await fetch(url, { headers: { 'User-Agent': 'eg-maps-crews-sync/1.0 (earthguardians.org)' } })
    const hits = res.ok ? await res.json() as Json[] : []
    const best = hits[0]
    const confidence = best ? Math.min(1, Number(best.importance ?? 0.3) + (hits.length === 1 ? 0.2 : 0)) : 0
    const entry: Json = { crew: c.crew_name, query: q, latitude: best ? Number(best.lat) : null, longitude: best ? Number(best.lon) : null, confidence, candidates: hits.length }
    if (write && best && confidence >= 0.4 && c.sheet_uid) {
      const { data: cur } = await sb.from(TABLE).select('id,geo_source').eq('sheet_uid', c.sheet_uid).maybeSingle()
      if (cur && !PROTECTED_GEO.includes(String((cur as Json).geo_source ?? ''))) {
        await sb.from(TABLE).update({ latitude: Number(best.lat), longitude: Number(best.lon), geo_source: 'nominatim', geo_confidence: confidence }).eq('id', (cur as Json).id)
        entry.written = true
      }
    }
    results.push(entry)
    await new Promise((r) => setTimeout(r, 1100)) // Nominatim policy: at most 1 request per second
  }
  return { summary: { probed: results.length, resolved: results.filter((r) => r.latitude != null).length, written: write }, results }
}

async function setFields(params: Json) {
  const id = String(params.id ?? '')
  const fields = (params.fields ?? {}) as Json
  const bad = Object.keys(fields).filter((k) => !(EDITABLE as readonly string[]).includes(k))
  if (!id || bad.length) throw new Error(`id required; columns not editable: ${bad.join(', ')}`)
  if ('latitude' in fields || 'longitude' in fields) fields.geo_source = fields.geo_source ?? 'manual'
  const { data, error } = await sb.from(TABLE).update(fields).eq('id', id).select('id').maybeSingle()
  if (error) throw new Error(error.message)
  await sb.from(LOG_TABLE).insert({ method: 'set_fields', summary: { id, columns: Object.keys(fields) } })
  return { updated: !!data }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  if (!SYNC_SECRET || !safeEqual(req.headers.get('x-sync-secret') ?? '', SYNC_SECRET)) return json({ error: 'unauthorized' }, 401)
  let body: { method?: string; params?: Json }
  try { body = await req.json() } catch { return json({ error: 'invalid json' }, 400) }
  const params = body.params ?? {}
  try {
    switch (body.method) {
      case 'ping': { const db = await allDbCrews(); return json({ ok: true, db_rows: db.length }) }
      case 'reconcile': { const r = report((params.crews ?? []) as SheetCrew[], await allDbCrews()); return json({ summary: r.summary, to_insert: r.toInsert.map((c) => ({ crew: c.crew_name, country: c.country, tab: c.source_sheet, row: c.source_row })), ambiguous: r.ambiguous, db_without_sheet_row: r.dbUnmatched, sheet_duplicates: r.sheetDup, db_duplicates: r.dbDup, db_non_crew_rows: r.nonCrew.map((d) => ({ id: d.id, crew_name: d.crew_name, source_sheet: d.source_sheet, source_row: d.source_row })) }) }
      case 'upsert': return json(await upsert(params))
      case 'pull': return json(await pull(params))
      case 'geocode_probe': return json(await geocodeProbe(params))
      case 'set_fields': return json(await setFields(params))
      default: return json({ error: `unknown method ${body.method}` }, 400)
    }
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }
})
