/**
 * ExportAll.gs - read-only full export of the spreadsheet. No dialogs, no UI.
 *
 * USE:
 *  1. Extensions > Apps Script: paste this file (works alone), save.
 *  2. Pick exportAllData in the function dropdown and press Run. Accept permissions once
 *     (spreadsheet + Drive). The menu "EG Crews > Export all data" runs the same function.
 *  3. Open View > Logs (Execution log). The last lines give the Drive file name, id and URL.
 *     Open that URL, download the JSON and send it.
 *
 * Read-only: nothing is sent to Supabase or anywhere else. It creates one JSON file in
 * the Drive root of the account running it. The sheet is never changed.
 *
 * Verbose: every step is logged with Logger.log and console.log (tab, rows, columns,
 * counts, timings, file size, file id, URL). Errors are logged with the full stack.
 * The same log lines are also stored inside the JSON under "log".
 */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('EG Crews')
    .addItem('Export all data', 'exportAllData')
    .addSeparator()
    .addItem('Inspect all tabs (log)', 'inspectAll')
    .addItem('Sync: dry run', 'syncDryRun')
    .addToUi();
}

var EXPORT_LOG_ = [];
function xlog_(msg) {
  var line = Utilities.formatDate(new Date(), 'UTC', 'HH:mm:ss.SSS') + ' ' + msg;
  EXPORT_LOG_.push(line);
  Logger.log(line);
  console.log(line);
}

function exportAllData() {
  EXPORT_LOG_ = [];
  var t0 = Date.now();
  try {
    xlog_('START exportAllData (read-only, nothing is sent anywhere)');
    var ss = SpreadsheetApp.getActive();
    xlog_('Spreadsheet: "' + ss.getName() + '" id=' + ss.getId() + ' tz=' + ss.getSpreadsheetTimeZone());
    xlog_('URL: ' + ss.getUrl());
    var sheets = ss.getSheets();
    xlog_('Tabs found: ' + sheets.length);
    var out = {
      exported_at: new Date().toISOString(),
      spreadsheet: { name: ss.getName(), id: ss.getId(), url: ss.getUrl(), timezone: ss.getSpreadsheetTimeZone() },
      sheets: []
    };
    sheets.forEach(function (sh, idx) {
      var t = Date.now();
      xlog_('[' + (idx + 1) + '/' + sheets.length + '] tab "' + sh.getName() + '" reading...');
      try {
        var info = exportSheet_(sh);
        out.sheets.push(info);
        var st = stats_(info);
        xlog_('[' + (idx + 1) + '/' + sheets.length + '] tab "' + info.name + '" done in ' + (Date.now() - t) + 'ms: rows=' + info.rows +
          ' cols=' + info.cols + ' hidden_tab=' + info.hidden + ' frozen=' + info.frozen_rows + 'r/' + info.frozen_cols + 'c' +
          ' non_empty=' + st.non_empty_cells + ' links=' + st.with_links + ' notes=' + st.with_notes +
          ' formulas=' + st.with_formulas + ' merged=' + info.merged.length +
          ' hidden_rows=' + info.hidden_rows.length + ' hidden_cols=' + info.hidden_cols.length);
      } catch (e) {
        xlog_('ERROR in tab "' + sh.getName() + '": ' + e + '\n' + (e && e.stack));
        out.sheets.push({ name: sh.getName(), error: String(e), stack: e && e.stack });
      }
    });
    out.summary = out.sheets.map(function (s) { return s.error ? { tab: s.name, error: s.error } : Object.assign({ tab: s.name, rows: s.rows, cols: s.cols }, stats_(s)); });
    var totals = out.summary.reduce(function (a, s) {
      a.cells += s.non_empty_cells || 0; a.links += s.with_links || 0; a.notes += s.with_notes || 0; a.formulas += s.with_formulas || 0; return a;
    }, { cells: 0, links: 0, notes: 0, formulas: 0 });
    xlog_('TOTALS: tabs=' + out.sheets.length + ' non_empty_cells=' + totals.cells + ' links=' + totals.links + ' notes=' + totals.notes + ' formulas=' + totals.formulas);
    xlog_('Serializing JSON...');
    out.log = EXPORT_LOG_;
    var json = JSON.stringify(out, null, 1);
    var stamp = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyyMMdd_HHmm');
    var name = 'export_' + stamp + '.json';
    xlog_('JSON size: ' + json.length + ' chars (' + Math.round(json.length / 1024) + ' KB). Saving to Drive root as ' + name);
    var file = DriveApp.createFile(name, json, 'application/json');
    xlog_('FILE name=' + file.getName() + ' id=' + file.getId() + ' size=' + file.getSize() + ' bytes');
    xlog_('FILE URL: ' + file.getUrl());
    xlog_('DOWNLOAD URL: https://drive.google.com/uc?export=download&id=' + file.getId());
    xlog_('DONE in ' + (Date.now() - t0) + 'ms');
    return file.getUrl();
  } catch (e) {
    xlog_('FATAL after ' + (Date.now() - t0) + 'ms: ' + e + '\n' + (e && e.stack));
    throw e;
  }
}

function stats_(s) {
  return { non_empty_cells: s.cells.length,
    with_links: s.cells.filter(function (c) { return c.links && c.links.length; }).length,
    with_notes: s.cells.filter(function (c) { return c.note; }).length,
    with_formulas: s.cells.filter(function (c) { return c.formula; }).length };
}

function exportSheet_(sh) {
  var rows = sh.getLastRow(), cols = sh.getLastColumn();
  var info = { name: sh.getName(), sheet_id: sh.getSheetId(), hidden: sh.isSheetHidden(),
    rows: rows, cols: cols, frozen_rows: sh.getFrozenRows(), frozen_cols: sh.getFrozenColumns(),
    merged: [], hidden_rows: [], hidden_cols: [], cells: [] };
  if (!rows || !cols) return info;
  var rng = sh.getRange(1, 1, rows, cols);
  var vals = rng.getValues(), disp = rng.getDisplayValues(), forms = rng.getFormulas(),
      notes = rng.getNotes(), fmts = rng.getNumberFormats(), rich = rng.getRichTextValues();
  info.merged = rng.getMergedRanges().map(function (m) { return m.getA1Notation(); });
  for (var r = 1; r <= rows; r++) if (sh.isRowHiddenByUser(r) || sh.isRowHiddenByFilter(r)) info.hidden_rows.push(r);
  for (var c = 1; c <= cols; c++) if (sh.isColumnHiddenByUser(c)) info.hidden_cols.push(c);
  for (var i = 0; i < rows; i++) {
    for (var j = 0; j < cols; j++) {
      var v = vals[i][j], d = disp[i][j], f = forms[i][j], n = notes[i][j];
      var links = linksOf_(rich[i][j]);
      if ((v === '' || v === null) && !d && !f && !n && !links.length) continue;
      var cell = { a1: colName_(j + 1) + (i + 1), row: i + 1, col: j + 1,
        value: (v instanceof Date) ? v.toISOString() : v, display: d };
      if (v instanceof Date) cell.type = 'date';
      if (f) cell.formula = f;
      if (n) cell.note = n;
      if (links.length) cell.links = links;
      if (fmts[i][j] && fmts[i][j] !== 'General') cell.format = fmts[i][j];
      info.cells.push(cell);
    }
  }
  return info;
}

function linksOf_(rtv) {
  var out = [];
  if (!rtv) return out;
  var whole = rtv.getLinkUrl();
  if (whole) out.push({ text: rtv.getText(), url: whole });
  rtv.getRuns().forEach(function (run) {
    var u = run.getLinkUrl();
    if (u && u !== whole) out.push({ text: run.getText(), url: u });
  });
  return out;
}

function colName_(n) {
  var s = '';
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
