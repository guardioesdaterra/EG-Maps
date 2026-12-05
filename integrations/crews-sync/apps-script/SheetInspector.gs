/**
 * SheetInspector.gs
 * Lists every tab of the master spreadsheet, the real data range of each tab,
 * every cell (display value, raw value, formula, note, hyperlinks, rich text runs).
 * Read-only. Nothing is sent anywhere. Paste next to CrewsSync.gs in the same project.
 *
 * Entry points (run from the Apps Script editor or the "EG Crews" menu):
 *   inspectAll()          -> writes a summary to the log and returns the inventory object
 *   dumpSheetCells(name)  -> returns every non-empty cell of one tab (rich)
 *   writeInventoryTab()   -> writes a compact inventory to a tab called _inventory
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('EG Crews')
    .addItem('Inspect all tabs (log)', 'inspectAll')
    .addItem('Write inventory tab', 'writeInventoryTab')
    .addItem('Sync: dry run', 'syncDryRun')
    .addItem('Sync: apply (needs approval)', 'syncApply')
    .addToUi();
}

/** Tabs that are machine tabs and never contain crews. */
var INSPECTOR_SKIP_TABS_ = ['_inventory', '_sync_log'];

function inspectAll() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var out = { spreadsheetId: ss.getId(), name: ss.getName(), tabs: [] };
  ss.getSheets().forEach(function (sh) {
    if (INSPECTOR_SKIP_TABS_.indexOf(sh.getName()) >= 0) return;
    out.tabs.push(describeSheet_(sh));
  });
  Logger.log(JSON.stringify(out.tabs.map(function (t) {
    return { tab: t.name, hidden: t.hidden, rows: t.dataRows, cols: t.dataCols, header: t.headerRow, links: t.linkCells, formulas: t.formulaCells };
  }), null, 1));
  return out;
}

function describeSheet_(sh) {
  var range = sh.getDataRange(); // dynamic: last row/col that holds anything
  var lastRow = range.getLastRow();
  var lastCol = range.getLastColumn();
  var info = {
    name: sh.getName(), sheetId: sh.getSheetId(), hidden: sh.isSheetHidden(),
    maxRows: sh.getMaxRows(), maxCols: sh.getMaxColumns(),
    dataRows: lastRow, dataCols: lastCol, frozenRows: sh.getFrozenRows(),
    a1: lastRow && lastCol ? range.getA1Notation() : '', headerRow: 0, headers: [],
    linkCells: 0, formulaCells: 0, noteCells: 0, mergedRanges: sh.getDataRange().getMergedRanges().length,
    hiddenRows: 0, hiddenCols: 0, filter: !!sh.getFilter()
  };
  if (!lastRow || !lastCol) return info;
  var values = range.getDisplayValues();
  info.headerRow = detectHeaderRow_(values);
  info.headers = values[Math.max(info.headerRow - 1, 0)].map(function (h) { return String(h).trim(); });
  var rich = range.getRichTextValues();
  var formulas = range.getFormulas();
  var notes = range.getNotes();
  for (var r = 0; r < lastRow; r++) {
    for (var c = 0; c < lastCol; c++) {
      if (formulas[r][c]) info.formulaCells++;
      if (notes[r][c]) info.noteCells++;
      if (richLinks_(rich[r][c]).length) info.linkCells++;
    }
  }
  for (var rr = 1; rr <= lastRow; rr++) if (sh.isRowHiddenByUser(rr) || sh.isRowHiddenByFilter(rr)) info.hiddenRows++;
  for (var cc = 1; cc <= lastCol; cc++) if (sh.isColumnHiddenByUser(cc)) info.hiddenCols++;
  return info;
}

/** Header row = first row (within the first 15) that has >= 3 non-empty text cells and most cells are non numeric. */
function detectHeaderRow_(values) {
  var limit = Math.min(values.length, 15);
  for (var r = 0; r < limit; r++) {
    var filled = 0, texty = 0;
    for (var c = 0; c < values[r].length; c++) {
      var v = String(values[r][c]).trim();
      if (!v) continue;
      filled++;
      if (isNaN(Number(v.replace(',', '.')))) texty++;
    }
    if (filled >= 3 && texty >= filled * 0.8) return r + 1;
  }
  return 1;
}

function richLinks_(rtv) {
  var links = [];
  if (!rtv) return links;
  var whole = rtv.getLinkUrl();
  if (whole) links.push({ text: rtv.getText(), url: whole });
  rtv.getRuns().forEach(function (run) {
    var u = run.getLinkUrl();
    if (u && u !== whole) links.push({ text: run.getText(), url: u });
  });
  return links;
}

/** Every non-empty cell of one tab with all its metadata. Can be large: call per tab. */
function dumpSheetCells(sheetName) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sh) throw new Error('No tab named ' + sheetName);
  var range = sh.getDataRange();
  var display = range.getDisplayValues();
  var raw = range.getValues();
  var formulas = range.getFormulas();
  var notes = range.getNotes();
  var rich = range.getRichTextValues();
  var cells = [];
  for (var r = 0; r < display.length; r++) {
    for (var c = 0; c < display[r].length; c++) {
      var links = richLinks_(rich[r][c]);
      if (display[r][c] === '' && !formulas[r][c] && !notes[r][c] && !links.length) continue;
      cells.push({
        a1: sh.getRange(r + 1, c + 1).getA1Notation(), row: r + 1, col: c + 1,
        display: display[r][c], raw: raw[r][c] instanceof Date ? raw[r][c].toISOString() : raw[r][c],
        formula: formulas[r][c] || null, note: notes[r][c] || null, links: links
      });
    }
  }
  return { tab: sheetName, range: range.getA1Notation(), cells: cells };
}

function writeInventoryTab() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var inv = inspectAll();
  var sh = ss.getSheetByName('_inventory') || ss.insertSheet('_inventory');
  sh.clear();
  var head = ['tab', 'sheetId', 'hidden', 'data A1', 'rows', 'cols', 'header row', 'frozen', 'links', 'formulas', 'notes', 'merged', 'hidden rows', 'hidden cols', 'headers'];
  var rows = inv.tabs.map(function (t) {
    return [t.name, t.sheetId, t.hidden, t.a1, t.dataRows, t.dataCols, t.headerRow, t.frozenRows, t.linkCells, t.formulaCells, t.noteCells, t.mergedRanges, t.hiddenRows, t.hiddenCols, t.headers.join(' | ')];
  });
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
  if (rows.length) sh.getRange(2, 1, rows.length, head.length).setValues(rows);
  return inv;
}
