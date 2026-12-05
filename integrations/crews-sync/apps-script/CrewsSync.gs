/**
 * CrewsSync.gs
 * Two-way sync between the master crews spreadsheet (all tabs) and Supabase,
 * through ONE edge function: <SUPABASE_URL>/functions/v1/crews-sync
 *
 * SECRETS: never in the sheet, never in code. Set them once in the Apps Script editor:
 *   Project Settings > Script properties:
 *     SUPABASE_URL         https://<project>.supabase.co
 *     SUPABASE_ANON_KEY    the anon (public) key. Needed by the Supabase gateway only.
 *     CREWS_SYNC_SECRET    long random string, same value as the edge function secret
 *                          CREWS_SYNC_SECRET. This is what authorizes writes.
 *   The service role key is NOT used here. It lives only inside the edge function.
 *
 * Safety:
 *   - syncDryRun() writes nothing to the database. It returns a diff.
 *   - syncApply() writes only after you run it by hand, never on a trigger by default.
 *   - Nothing is ever deleted. Rows missing from the sheet are reported, not removed.
 *   - Sensitive columns (phone, email, members) travel in a separate "private" object.
 */

var CS_ = {
  FN_PATH: '/functions/v1/crews-sync',
  // machine columns appended at the right of every crew tab
  MACHINE: ['eg_uid', 'db_id', 'lat', 'lng', 'geo_source', 'sync_status', 'synced_at'],
  SKIP_TABS: ['_inventory', '_sync_log', 'README', 'Instructions'],
  // header text (lowercase, accents stripped) -> field. First match wins.
  ALIASES: {
    crew_name: ['crew name', 'crew', 'name', 'nome', 'equipe', 'nom'],
    country: ['country', 'pais', 'pays'],
    region: ['region', 'regiao'],
    state_province: ['state', 'province', 'state province', 'estado', 'etat'],
    city: ['city', 'cidade', 'ville'],
    town: ['town', 'village', 'locality', 'localidade'],
    status: ['status', 'estado do crew', 'active'],
    latitude: ['latitude', 'lat'],
    longitude: ['longitude', 'lng', 'lon', 'long'],
    // sensitive, sent in "private"
    phone: ['phone', 'phone number s', 'phone number', 'cell', 'cell phone', 'whatsapp', 'telefone', 'celular', 'mobile'],
    email: ['email', 'email s', 'e mail', 'contact email'],
    members: ['members', 'member list', 'membros', 'team members', 'link to crew members list'],
    lead: ['crew lead s', 'crew lead', 'crew leads', 'lead', 'leads', 'lider', 'lideres'],
    // links
    link: ['website', 'website blog', 'link', 'instagram', 'facebook', 'twitter', 'youtube', 'social', 'social media', 'url']
  },
  SENSITIVE: ['phone', 'email', 'members'],
  // spelling variants seen in the real master sheet -> one canonical country (key = norm_ of the text)
  COUNTRY_FIX: {
    'cameroun': 'Cameroon', 'cameroon': 'Cameroon', 'mauricius': 'Mauritius', 'mauritius': 'Mauritius',
    'usa': 'USA', 'usa turtle island': 'USA', 'united states': 'USA', 'us': 'USA',
    'dr congo': 'DR Congo', 'congo dr': 'DR Congo', 'democratic republic of congo': 'DR Congo', 'democratic republic of the congo': 'DR Congo',
    'central africa republic': 'Central African Republic', 'central africa r': 'Central African Republic', 'central african republic': 'Central African Republic',
    'cote d ivoire': "C\u00f4te d'Ivoire", 'ivory coast': "C\u00f4te d'Ivoire", 'turkiye': 'Turkey'
  }
};

function cfg_() {
  var p = PropertiesService.getScriptProperties();
  var c = { url: p.getProperty('SUPABASE_URL'), anon: p.getProperty('SUPABASE_ANON_KEY'), secret: p.getProperty('CREWS_SYNC_SECRET') };
  if (!c.url || !c.anon || !c.secret) throw new Error('Set SUPABASE_URL, SUPABASE_ANON_KEY and CREWS_SYNC_SECRET in Script properties.');
  c.url = c.url.replace(/\/$/, '');
  return c;
}

function call_(method, params) {
  var c = cfg_();
  var res = UrlFetchApp.fetch(c.url + CS_.FN_PATH, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: c.anon, Authorization: 'Bearer ' + c.anon, 'x-sync-secret': c.secret },
    payload: JSON.stringify({ method: method, params: params || {} })
  });
  var code = res.getResponseCode();
  var body = res.getContentText();
  if (code >= 300) throw new Error('crews-sync ' + method + ' failed ' + code + ': ' + body.slice(0, 300));
  return JSON.parse(body);
}

function norm_(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function fieldFor_(header) {
  var h = norm_(header);
  if (!h) return null;
  for (var f in CS_.ALIASES) if (CS_.ALIASES[f].indexOf(h) >= 0) return f;
  return null;
}

function fixCountry_(raw) {
  var t = String(raw == null ? '' : raw).trim().replace(/\s+R\.?$/i, '');
  if (!t) return null;
  var k = norm_(t);
  if (CS_.COUNTRY_FIX[k]) return CS_.COUNTRY_FIX[k];
  // ALL CAPS or all lower -> Title Case, keep mixed case as typed
  if (t === t.toUpperCase() || t === t.toLowerCase()) return t.toLowerCase().replace(/(^|[\s\-'])([a-z\u00e0-\u00ff])/g, function (m, p, c) { return p + c.toUpperCase(); });
  return t;
}

/**
 * Pure parser for ONE tab. Works on plain arrays so it can be tested offline.
 *  display: 2D array of display values.  links: function(row0, col0) -> array of urls (or null).
 * Row kinds: crew, section header (country label), status marker (ACTIVE/INACTIVE CREWS), total row,
 * ambiguous (a lead or contact but no crew name, or a country label with a lead on the same row), noise.
 */
function parseTab_(display, linksAt, name) {
  var headerRow = detectHeaderRow_(display);
  var headers = display[headerRow - 1] || [];
  var map = {}, machineCols = {}, linkCols = [];
  headers.forEach(function (h, i) {
    var t = String(h).trim();
    if (CS_.MACHINE.indexOf(t) >= 0) { machineCols[t] = i + 1; return; }
    var f = fieldFor_(t);
    if (f && map[f] === undefined) map[f] = i;
    if (f === 'link') linkCols.push(i);
  });
  var out = { headerRow: headerRow, headers: headers, map: map, machineCols: machineCols, crews: [], skipped: [], ambiguous: [] };
  if (map.crew_name === undefined) { out.noNameColumn = true; return out; }
  var ctx = '', status = 'active';
  var contactCols = ['lead', 'email', 'phone'].map(function (f) { return map[f]; }).filter(function (i) { return i !== undefined; });
  for (var r = headerRow; r < display.length; r++) {
    var row = display[r];
    var filled = [];
    row.forEach(function (v, i) { if (String(v).trim() !== '' && !isMachine_(headers[i])) filled.push(i); });
    if (!filled.length) continue;
    var nameCell = String(row[map.crew_name] || '').trim();
    var joined = filled.map(function (i) { return String(row[i]).trim(); }).join(' ');
    var mk = /^(in)?active crews?$/i.exec(joined);
    if (mk) { status = /^in/i.test(mk[0]) ? 'inactive' : 'active'; out.skipped.push({ tab: name, row: r + 1, reason: 'status marker', value: joined }); continue; }
    if (/^totals?(\s+crews?)?$/i.test(nameCell)) { out.skipped.push({ tab: name, row: r + 1, reason: 'total row', value: nameCell }); continue; }
    var hasContact = contactCols.some(function (i) { return String(row[i]).trim() !== ''; });
    if (!nameCell) {
      if (hasContact) out.ambiguous.push({ tab: name, row: r + 1, reason: 'row has a lead or contact but no crew name', country_context: ctx || null });
      else out.skipped.push({ tab: name, row: r + 1, reason: 'no crew name', value: joined.slice(0, 30) });
      continue;
    }
    // columns that carry real crew data (not the name, not links/urls)
    var dataCols = filled.filter(function (i) {
      return i !== map.crew_name && linkCols.indexOf(i) < 0 && !/^https?:\/\//i.test(String(row[i]).trim());
    });
    // Section header: only a name (and maybe links) on the row. Sets the country, is not a crew.
    if (!dataCols.length && nameCell.length < 40) {
      ctx = nameCell.replace(/\s+R\.?$/i, '');
      out.skipped.push({ tab: name, row: r + 1, reason: 'section header', value: nameCell });
      continue;
    }
    var geoFilled = ['country', 'state_province', 'city', 'town'].some(function (f) { return map[f] !== undefined && String(row[map[f]]).trim() !== ''; });
    // ALL CAPS name with no country/state/city on the row (EGYPT R. / GAMBIA / LESOTHO A. ...): a country label
    // that someone put a lead next to, not a crew name. Reported as ambiguous, never synced.
    if (!geoFilled && nameCell === nameCell.toUpperCase() && /[A-Z]/.test(nameCell)) {
      ctx = nameCell.replace(/\s+R\.?$/i, '');
      out.ambiguous.push({ tab: name, row: r + 1, reason: 'country label with a lead but no crew data', value: nameCell });
      continue;
    }
    var c = { source_sheet: name, source_row: r + 1, row_in_tab: r + 1, crew_name: nameCell.replace(/^EG\s+/i, ''), private: {}, links: [], status: status };
    ['country', 'region', 'state_province', 'city', 'town'].forEach(function (f) { if (map[f] !== undefined) c[f] = String(row[map[f]]).trim() || null; });
    if (map.status !== undefined && String(row[map.status]).trim()) c.status = String(row[map.status]).trim().toLowerCase();
    if (c.country) c.country_raw = c.country;
    if (!c.country && ctx) { c.country = ctx; c.country_from_header = true; c.country_raw = ctx; }
    c.country = fixCountry_(c.country);
    ['latitude', 'longitude'].forEach(function (f) {
      if (map[f] === undefined) return;
      var n = Number(String(row[map[f]]).replace(',', '.'));
      if (String(row[map[f]]).trim() !== '' && isFinite(n)) c[f] = n;
    });
    CS_.SENSITIVE.forEach(function (f) {
      if (map[f] === undefined) return;
      var v = String(row[map[f]]).trim();
      var l = linksAt(r, map[f]);
      if (f === 'members' && l && l.length) v = l[0]; // the display text is "Click here", the useful part is the url
      if (v) c.private[f] = v;
    });
    linkCols.forEach(function (i) {
      (linksAt(r, i) || []).forEach(function (u) { c.links.push(u); });
      var plain = String(row[i]).trim();
      if (/^https?:\/\//i.test(plain)) c.links.push(plain);
    });
    if (map.lead !== undefined) c._lead = String(row[map.lead]).trim();
    if (machineCols.eg_uid) c.sheet_uid = String(row[machineCols.eg_uid - 1] || '').trim() || null;
    out.crews.push(c);
  }
  return out;
}

/** Reads every crew tab. Returns { crews, tabs, skippedRows, ambiguous, duplicates }. */
function readAllTabs_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var crews = [], tabs = [], skipped = [], ambiguous = [];
  ss.getSheets().forEach(function (sh) {
    var name = sh.getName();
    if (CS_.SKIP_TABS.indexOf(name) >= 0) return;
    var range = sh.getDataRange();
    var lastRow = range.getLastRow(), lastCol = range.getLastColumn();
    if (lastRow < 2 || lastCol < 1) return;
    var display = range.getDisplayValues();
    var rich = range.getRichTextValues();
    var res = parseTab_(display, function (r, c) { return richLinks_(rich[r][c]).map(function (l) { return l.url; }); }, name);
    if (res.noNameColumn) { tabs.push({ tab: name, skipped: 'no crew name column', headers: res.headers }); return; }
    res.crews.forEach(function (c) { crews.push(c); });
    res.skipped.forEach(function (x) { skipped.push(x); });
    res.ambiguous.forEach(function (x) { ambiguous.push(x); });
    tabs.push({ tab: name, headerRow: res.headerRow, crewRows: res.crews.length, mapped: Object.keys(res.map), hasMachineCols: Object.keys(res.machineCols).length });
  });
  // The English and French Africa tabs repeat some crews. Same name + country + lead = one crew, first tab wins.
  var seen = {}, kept = [], duplicates = [];
  crews.forEach(function (c) {
    var k = norm_(c.crew_name) + '|' + norm_(c.country) + '|' + norm_(c._lead);
    if (seen[k]) { duplicates.push({ tab: c.source_sheet, row: c.source_row, copy_of: seen[k].source_sheet + ' row ' + seen[k].source_row, crew: c.crew_name }); return; }
    seen[k] = c; kept.push(c);
  });
  return { crews: kept, tabs: tabs, skippedRows: skipped, ambiguous: ambiguous, duplicates: duplicates };
}

function isMachine_(h) { return CS_.MACHINE.indexOf(String(h).trim()) >= 0; }

/** Adds the machine columns to every crew tab (idempotent) and gives every crew row an eg_uid. Writes only the sheet. */
function assignUids_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var assigned = 0;
  ss.getSheets().forEach(function (sh) {
    if (CS_.SKIP_TABS.indexOf(sh.getName()) >= 0) return;
    var range = sh.getDataRange();
    var lastRow = range.getLastRow();
    if (lastRow < 2) return;
    var display = range.getDisplayValues();
    var headerRow = detectHeaderRow_(display);
    var headers = display[headerRow - 1].map(function (h) { return String(h).trim(); });
    if (headers.map(fieldFor_).indexOf('crew_name') < 0) return;
    var lastCol = range.getLastColumn();
    CS_.MACHINE.forEach(function (m) {
      if (headers.indexOf(m) < 0) { lastCol++; sh.getRange(headerRow, lastCol).setValue(m).setFontColor('#888888'); headers.push(m); }
    });
    var uidCol = headers.indexOf('eg_uid') + 1;
    var nameCol = headers.map(fieldFor_).indexOf('crew_name') + 1;
    var vals = sh.getRange(headerRow + 1, 1, lastRow - headerRow, Math.max(uidCol, nameCol)).getValues();
    // only real crew rows get a uid (never section headers, TOTAL rows, status markers or ambiguous rows)
    var rich0 = range.getRichTextValues();
    var parsed = parseTab_(display, function (r, c) { return richLinks_(rich0[r][c]).map(function (l) { return l.url; }); }, sh.getName());
    var crewRow = {};
    parsed.crews.forEach(function (c) { crewRow[c.source_row] = true; });
    var out = [];
    vals.forEach(function (v, idx) {
      var hasName = !!crewRow[headerRow + 1 + idx];
      var uid = String(v[uidCol - 1] || '').trim();
      if (hasName && !uid) { uid = Utilities.getUuid(); assigned++; }
      out.push([uid]);
    });
    sh.getRange(headerRow + 1, uidCol, out.length, 1).setValues(out);
  });
  return assigned;
}

function payload_(read) {
  return read.crews.map(function (c) {
    var o = JSON.parse(JSON.stringify(c));
    delete o._lead; // only used to tell apart crews with the same name
    return o;
  });
}

/** Writes nothing to the database. Shows what would be inserted, updated, or is duplicated or missing. */
function syncDryRun() {
  var read = readAllTabs_();
  var diff = call_('reconcile', { crews: payload_(read) });
  logRun_('dry-run', read, diff);
  Logger.log(JSON.stringify(diff.summary, null, 1));
  return diff;
}

/**
 * Applies the sync. Run by hand only, and only after the dry run diff was approved.
 * 1) gives every row an eg_uid  2) pushes new and changed rows (no deletes)
 * 3) pulls db_id, coordinates, geo_source back into the machine columns.
 */
function syncApply() {
  var ui = SpreadsheetApp.getUi();
  var ok = ui.alert('Apply sync to Supabase?', 'Run the dry run first and have the diff approved. Nothing is deleted.', ui.ButtonSet.OK_CANCEL);
  if (ok !== ui.Button.OK) return;
  var assigned = assignUids_();
  var read = readAllTabs_();
  var res = call_('upsert', { crews: payload_(read), apply: true });
  var pulled = call_('pull', { sheet_uids: read.crews.map(function (c) { return c.sheet_uid; }).filter(Boolean) });
  writeBack_(pulled.rows || {});
  logRun_('apply (uids assigned: ' + assigned + ')', read, res);
  return res;
}

/** DB owns: db_id, geo_source, sync_status, and lat/lng when the sheet cell is empty or was filled by a previous sync. */
function writeBack_(rowsByUid) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var now = new Date().toISOString();
  ss.getSheets().forEach(function (sh) {
    if (CS_.SKIP_TABS.indexOf(sh.getName()) >= 0) return;
    var range = sh.getDataRange();
    var lastRow = range.getLastRow(), lastCol = range.getLastColumn();
    if (lastRow < 2) return;
    var headerRow = detectHeaderRow_(range.getDisplayValues());
    var headers = sh.getRange(headerRow, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
    var col = {};
    CS_.MACHINE.forEach(function (m) { col[m] = headers.indexOf(m) + 1; });
    if (!col.eg_uid) return;
    var n = lastRow - headerRow;
    var data = sh.getRange(headerRow + 1, 1, n, lastCol).getValues();
    CS_.MACHINE.slice(1).forEach(function () {});
    for (var i = 0; i < n; i++) {
      var uid = String(data[i][col.eg_uid - 1] || '').trim();
      var db = rowsByUid[uid];
      if (!db) continue;
      var rowNum = headerRow + 1 + i;
      if (col.db_id) sh.getRange(rowNum, col.db_id).setValue(db.id);
      if (col.geo_source) sh.getRange(rowNum, col.geo_source).setValue(db.geo_source || '');
      if (col.sync_status) sh.getRange(rowNum, col.sync_status).setValue(db.sync_status || 'ok');
      if (col.synced_at) sh.getRange(rowNum, col.synced_at).setValue(now);
      var latHuman = col.lat && data[i][col.lat - 1] !== '' && db.geo_source === 'sheet';
      if (db.latitude != null && col.lat && !latHuman) sh.getRange(rowNum, col.lat).setValue(db.latitude);
      if (db.longitude != null && col.lng && !latHuman) sh.getRange(rowNum, col.lng).setValue(db.longitude);
    }
  });
}

/** Resolve places for crews that have no coordinates. Returns candidates; writes to DB only with write=true. */
function probePlaces(write) {
  var read = readAllTabs_();
  var need = read.crews.filter(function (c) { return c.latitude == null || c.longitude == null; });
  var out = call_('geocode_probe', { crews: need.slice(0, 40), write: !!write });
  Logger.log(JSON.stringify(out.summary, null, 1));
  return out;
}

function logRun_(kind, read, result) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName('_sync_log') || ss.insertSheet('_sync_log');
  if (sh.getLastRow() === 0) sh.appendRow(['when', 'kind', 'tabs', 'crew rows', 'summary']);
  sh.appendRow([new Date().toISOString(), kind, read.tabs.length, read.crews.length, JSON.stringify(result.summary || result).slice(0, 4000)]);
}

/** Optional: turn on a nightly DRY RUN (never apply) so drift shows up in _sync_log. */
function installNightlyDryRun() {
  ScriptApp.newTrigger('syncDryRun').timeBased().everyDays(1).atHour(3).create();
}
