/**
 * ExportAll.gs - read-only full export of the spreadsheet.
 *
 * USE (3 steps):
 *  1. In the sheet: Extensions > Apps Script. Paste this file as ExportAll.gs
 *     (it works alone; SheetInspector.gs and CrewsSync.gs are optional). Save, reload the sheet.
 *  2. Menu "EG Crews" > "Export all data". Accept the permissions the first time
 *     (spreadsheet + Drive, to save the file).
 *  3. A dialog shows the Drive link and a Download button for export_*.json. Send that file.
 *
 * Read-only: nothing is sent to Supabase or anywhere else. It only creates one
 * JSON file in your own Google Drive root. Nothing in the sheet is changed.
 *
 * Per tab it records: size, frozen rows/cols, hidden rows/cols, merged ranges, and for
 * every non-empty cell: value, displayed text, formula, note, hyperlinks (cell link and
 * each rich-text run link), number format, and whether the row/column is hidden.
 */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('EG Crews')
    .addItem('Export all data', 'exportAllData')
    .addSeparator()
    .addItem('Inspect all tabs (log)', 'inspectAll')
    .addItem('Sync: dry run', 'syncDryRun')
    .addToUi();
}

function exportAllData() {
  var ss = SpreadsheetApp.getActive();
  var out = {
    exported_at: new Date().toISOString(),
    spreadsheet: { name: ss.getName(), id: ss.getId(), url: ss.getUrl(), timezone: ss.getSpreadsheetTimeZone() },
    sheets: []
  };
  ss.getSheets().forEach(function (sh) { out.sheets.push(exportSheet_(sh)); });
  out.summary = out.sheets.map(function (s) {
    return { tab: s.name, rows: s.rows, cols: s.cols, non_empty_cells: s.cells.length,
      with_links: s.cells.filter(function (c) { return c.links && c.links.length; }).length,
      with_notes: s.cells.filter(function (c) { return c.note; }).length,
      with_formulas: s.cells.filter(function (c) { return c.formula; }).length };
  });
  var stamp = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyyMMdd_HHmm');
  var file = DriveApp.createFile('export_' + stamp + '.json', JSON.stringify(out, null, 1), 'application/json');
  var id = file.getId();
  var html = '<div style="font-family:sans-serif;font-size:14px">' +
    '<p>Export done: <b>' + out.sheets.length + ' tabs</b>, ' +
    out.summary.reduce(function (a, s) { return a + s.non_empty_cells; }, 0) + ' non-empty cells.</p>' +
    '<p><a target="_blank" href="https://drive.google.com/uc?export=download&id=' + id + '">Download JSON</a><br>' +
    '<a target="_blank" href="' + file.getUrl() + '">Open in Drive</a></p>' +
    '<p style="color:#666">Read-only. Nothing was sent anywhere.</p></div>';
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(380).setHeight(190), 'Export all data');
  return file.getUrl();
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
