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
  return { lat: +median(pts.map(p => p[0])).toFixed(4), lng: +median(pts.map(p => p[1])).toFixed(4), n: pts.length };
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

let applied = 0, kept = 0;
for (const { s } of all) {
  const r = res[s.id];
  if (r.lat === undefined) { kept++; continue; }
  applied++;
  if (MODE === 'apply') { s.lat = r.lat; s.lng = r.lng; }
}
writeFileSync(OUT, JSON.stringify(res));
if (MODE === 'apply') for (const f of files) writeFileSync(`${DIR}/${f}`, JSON.stringify(data[f]));
console.log(JSON.stringify({ mode: MODE, species: all.length, withGbifCentroid: applied, keptCurrentPin: kept }));
