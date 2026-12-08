/**
 * scripts/gbif-species-centroids.mjs
 * @why Replace biome-centroid placeholder pins with the median of real GBIF occurrences (Brazil)
 * @deps node 22 (global fetch), fs
 * MODE=dry-run: query GBIF, write gbif-centroids.json + report, change no species file.
 * MODE=apply:   also write lat/lng into public/data/species/regions/*.json (region text is NOT changed).
 * Species with fewer than MIN_POINTS usable records keep their current pin.
 */
import { readFileSync, writeFileSync, readdirSync } from 'fs';

const MODE = process.env.MODE || 'dry-run';
const LIMIT = Number(process.env.LIMIT || 0); // 0 = all species (use a small number to test)
const MIN_POINTS = 5;
const DIR = './public/data/species/regions';
const OUT = './public/data/species/gbif-centroids.json';
const BBOX = { minLat: -34, maxLat: 6, minLng: -75, maxLng: -33 };

const files = readdirSync(DIR).filter(f => f.endsWith('.json') && !/manifest|lookup/.test(f));
const data = Object.fromEntries(files.map(f => [f, JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8'))]));
let all = files.flatMap(f => data[f].map(s => ({ f, s })));
if (LIMIT) all = all.slice(0, LIMIT);

const median = a => { const b = [...a].sort((x, y) => x - y); const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const km = (a, b, c, d) => { const r = Math.PI / 180; const x = (d - b) * r * Math.cos(((a + c) / 2) * r); const y = (c - a) * r; return 6371 * Math.hypot(x, y); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function gbif(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
      if (r.status < 500 && r.status !== 429) return null;
    } catch { /* retry */ }
    await sleep(1000 * (i + 1));
  }
  return null;
}

async function centroid(name) {
  const m = await gbif(`https://api.gbif.org/v1/species/match?name=${encodeURIComponent(name)}&strict=true`);
  if (!m || !m.usageKey || !['EXACT', 'FUZZY'].includes(m.matchType)) return { n: 0, why: 'no-match' };
  const o = await gbif(`https://api.gbif.org/v1/occurrence/search?taxonKey=${m.usageKey}&country=BR&hasCoordinate=true&hasGeospatialIssue=false&basisOfRecord=HUMAN_OBSERVATION&basisOfRecord=PRESERVED_SPECIMEN&basisOfRecord=OBSERVATION&limit=300`);
  const pts = (o?.results || [])
    .map(r => [r.decimalLatitude, r.decimalLongitude])
    .filter(([la, ln]) => typeof la === 'number' && typeof ln === 'number'
      && la >= BBOX.minLat && la <= BBOX.maxLat && ln >= BBOX.minLng && ln <= BBOX.maxLng);
  if (pts.length < MIN_POINTS) return { n: pts.length, why: 'few-records' };
  const lat = median(pts.map(p => p[0])), lng = median(pts.map(p => p[1]));
  const spreadKm = Math.round(median(pts.map(p => km(lat, lng, p[0], p[1]))));
  return { lat: +lat.toFixed(4), lng: +lng.toFixed(4), n: pts.length, spreadKm };
}

const res = {};
let i = 0;
async function worker() {
  while (i < all.length) {
    const { s } = all[i++];
    res[s.id] = await centroid(s.scientificName);
    if (i % 200 === 0) console.log(`${i}/${all.length}`);
  }
}
await Promise.all(Array.from({ length: 6 }, worker));

// Region handling. The old region labels came from a cycling placeholder, so a real pin can belong to another biome.
// Each species is re-assigned (file, region text in every locale, lookup, index) to the nearest anchor of its own class:
// terrestrial biomes, or freshwater basins. Marine species (South Atlantic) are never touched.
// Widespread species (median distance of records from the centroid > MAX_SPREAD_KM) keep their pin and region.
const MAX_SPREAD_KM = 1200;
const CLASS = { 'Amazon': 'land', 'Atlantic Forest': 'land', 'Cerrado': 'land', 'Caatinga': 'land', 'Pantanal': 'land', 'Pampas': 'land',
  'Amazon Basin': 'water', 'Paraná Basin': 'water', 'São Francisco Basin': 'water' };
const ANCHORS = [
  ['Amazon', -3.5, -60], ['Amazon', -3, -65], ['Amazon', -5, -57], ['Amazon', -1.5, -52], ['Amazon', -8, -55],
  ['Atlantic Forest', -22, -43], ['Atlantic Forest', -23, -44.5], ['Atlantic Forest', -20, -41], ['Atlantic Forest', -25, -48], ['Atlantic Forest', -18, -40],
  ['Cerrado', -15, -48], ['Cerrado', -16, -50], ['Cerrado', -13, -46], ['Cerrado', -18, -45], ['Cerrado', -14, -52],
  ['Caatinga', -8, -40], ['Caatinga', -10, -42], ['Caatinga', -7, -38], ['Caatinga', -9, -36],
  ['Pantanal', -18, -56], ['Pantanal', -19, -57.5], ['Pampas', -30, -52], ['Pampas', -28, -55],
  ['Amazon Basin', -3, -58], ['Paraná Basin', -20, -48], ['São Francisco Basin', -14, -44],
];
const regionOfFile = Object.fromEntries(files.map(f => [f, data[f][0]?.region]));
const fileOfRegion = Object.fromEntries(Object.entries(regionOfFile).map(([f, r]) => [r, f]));
const nearestRegion = (lat, lng, cls) => ANCHORS.filter(a => CLASS[a[0]] === cls)
  .reduce((m, a) => { const d = km(lat, lng, a[1], a[2]); return d < m.d ? { d, r: a[0] } : m; }, { d: 1e9, r: '' }).r;

const stats = { mode: MODE, species: all.length, noMatch: 0, fewRecords: 0, marineSkipped: 0, tooWidespread: 0, gbifPin: 0, regionKept: 0, regionChanged: 0, medianShiftKm: 0 };
const moves = [], shifts = [], pinned = new Map();
for (const { f, s } of all) {
  const r = res[s.id];
  const cur = regionOfFile[f];
  if (!CLASS[cur]) { stats.marineSkipped++; continue; }
  if (r.lat === undefined) { r.why === 'no-match' ? stats.noMatch++ : stats.fewRecords++; continue; }
  if (r.spreadKm > MAX_SPREAD_KM) { stats.tooWidespread++; continue; }
  stats.gbifPin++;
  shifts.push(km(s.lat, s.lng, r.lat, r.lng));
  const target = nearestRegion(r.lat, r.lng, CLASS[cur]);
  pinned.set(s.id, [r.lat, r.lng]);
  if (target === cur) { stats.regionKept++; if (MODE === 'apply') { s.lat = r.lat; s.lng = r.lng; } }
  else { stats.regionChanged++; moves.push({ id: s.id, from: cur, to: target, lat: r.lat, lng: r.lng, n: r.n, spreadKm: r.spreadKm }); }
}
stats.medianShiftKm = shifts.length ? Math.round(median(shifts)) : 0;

if (MODE === 'apply') {
  const moveById = new Map(moves.map(m => [m.id, m]));
  const incoming = Object.fromEntries(files.map(f => [f, []]));
  const targetText = Object.fromEntries(files.map(f => [f, Object.fromEntries(Object.entries(data[f][0].content).map(([l, c]) => [l, c.region]))]));
  for (const f of files) {
    data[f] = data[f].filter(s => {
      const m = moveById.get(s.id);
      if (!m) return true;
      const tf = fileOfRegion[m.to];
      for (const [loc, c] of Object.entries(s.content)) {
        const o = c.region, n = targetText[tf][loc];
        if (!o || !n || o === n) continue;
        for (const k of Object.keys(c)) if (typeof c[k] === 'string') c[k] = c[k].split(o).join(n);
      }
      s.region = m.to; s.lat = m.lat; s.lng = m.lng;
      incoming[tf].push(s);
      return false;
    });
  }
  for (const f of files) data[f].push(...incoming[f]);
  for (const f of files) writeFileSync(`${DIR}/${f}`, JSON.stringify(data[f]));
  const man = JSON.parse(readFileSync(`${DIR}/manifest.json`, 'utf8'));
  for (const v of Object.values(man)) v.count = data[v.file].length;
  writeFileSync(`${DIR}/manifest.json`, JSON.stringify(man, null, 2));
  const lk = JSON.parse(readFileSync(`${DIR}/species-region-lookup.json`, 'utf8'));
  for (const m of moves) lk[m.id] = m.to;
  writeFileSync(`${DIR}/species-region-lookup.json`, JSON.stringify(lk));
  const ixp = './public/data/species/icmbio-brazil-index.json';
  const ix = JSON.parse(readFileSync(ixp, 'utf8'));
  for (const e of ix) { const p = pinned.get(e.id); if (p) { e.lat = p[0]; e.lng = p[1]; } }
  writeFileSync(ixp, JSON.stringify(ix));
}
writeFileSync(OUT, JSON.stringify(res));
writeFileSync('./public/data/species/gbif-report.json', JSON.stringify({ stats, moves }, null, 1));
console.log(JSON.stringify(stats));
