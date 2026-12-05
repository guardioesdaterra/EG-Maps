/**
 * ControlPanel.gs - visual panel (sidebar) for export and sync, with live progress.
 *
 * USE: paste ExportAll.gs, SheetInspector.gs, CrewsSync.gs and this file in the same Apps Script
 * project, save, reload the sheet. Menu "EG Crews" > "Open panel". Then:
 *   1. Export all data   (read-only: writes a JSON file to your Drive, link shown in the panel)
 *   2. Sync dry run      (read-only: asks the edge function what would change)
 *   3. Apply sync        (writes to Supabase; needs a dry run from the last 60 minutes; no deletes)
 * Steps 2 and 3 need the Script properties from CrewsSync.gs. Step 1 needs nothing else.
 * Every step is also logged with Logger.log and console.log (View > Logs).
 */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('EG Crews')
    .addItem('Open panel', 'openPanel')
    .addSeparator()
    .addItem('Export all data (no UI, log only)', 'exportAllData')
    .addItem('Inspect all tabs (log)', 'inspectAll')
    .addToUi();
}

function openPanel() {
  var html = HtmlService.createHtmlOutput(PANEL_HTML_()).setTitle('EG Crews panel').setWidth(430);
  SpreadsheetApp.getUi().showSidebar(html);
}

function PANEL_HTML_() {
  return [
  "<!DOCTYPE html><html><head><base target=\"_top\"><meta charset=\"utf-8\">",
  "<style>",
  "body{font:13px/1.4 Arial,sans-serif;margin:10px;color:#222}",
  "h3{margin:8px 0 4px}",
  "button{padding:7px 10px;margin:3px 3px 3px 0;border:1px solid #888;border-radius:4px;background:#f4f4f4;cursor:pointer}",
  "button.p{background:#1a73e8;color:#fff;border-color:#1a73e8}",
  "button.d{background:#d93025;color:#fff;border-color:#d93025}",
  "button:disabled{opacity:.4;cursor:default}",
  "#bar{height:12px;background:#e0e0e0;border-radius:6px;overflow:hidden;margin:6px 0}",
  "#fill{height:100%;width:0;background:#1a73e8;transition:width .2s}",
  "#step{font-weight:bold;margin:4px 0}",
  ".ct{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0}",
  ".ct div{background:#f1f3f4;border-radius:4px;padding:3px 7px}",
  ".ct b{font-size:15px}",
  "#log{height:210px;overflow:auto;background:#111;color:#cfc;font:11px/1.35 monospace;padding:6px;white-space:pre-wrap;border-radius:4px}",
  "#err{display:none;background:#fce8e6;color:#a50e0e;border:1px solid #d93025;padding:6px;border-radius:4px;margin:6px 0;white-space:pre-wrap}",
  "#res{margin:6px 0}",
  "table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:3px 5px;text-align:left}",
  ".ok{color:#137333;font-weight:bold}.bad{color:#a50e0e;font-weight:bold}",
  "</style></head><body>",
  "<h3>EG Crews panel</h3>",
  "<div>Order: 1 Export, 2 Dry run, 3 Apply. Export and dry run are read-only.</div>",
  "<div>",
  "<button id=\"b1\" class=\"p\" onclick=\"doExport()\">1. Export all data</button>",
  "<button id=\"b2\" onclick=\"doDry()\">2. Sync dry run</button>",
  "<button id=\"b3\" class=\"d\" onclick=\"doApply()\" disabled>3. Apply sync</button>",
  "</div>",
  "<div id=\"step\">Idle</div>",
  "<div id=\"bar\"><div id=\"fill\"></div></div>",
  "<div class=\"ct\" id=\"ct\"></div>",
  "<div id=\"err\"></div>",
  "<div id=\"res\"></div>",
  "<b>Live log</b>",
  "<div id=\"log\"></div>",
  "<script>",
  "var N={};var lastDryOk=false;",
  "function $(i){return document.getElementById(i)}",
  "function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;')}",
  "function log(t,c){var d=$('log');d.textContent+=t+'\\n';d.scrollTop=d.scrollHeight}",
  "function logs(a){(a||[]).forEach(function(l){log(l)})}",
  "function step(t,p){$('step').textContent=t;if(p!=null)$('fill').style.width=p+'%';log('== '+t)}",
  "function counters(o){N=Object.assign(N,o);$('ct').innerHTML=Object.keys(N).map(function(k){return '<div>'+esc(k)+' <b>'+esc(N[k])+'</b></div>'}).join('')}",
  "function fail(e){var m=(e&&e.message)?e.message:String(e);$('err').style.display='block';$('err').textContent='ERROR: '+m;log('ERROR: '+m);busy(false)}",
  "function busy(b){['b1','b2'].forEach(function(i){$(i).disabled=b});$('b3').disabled=b||!lastDryOk}",
  "function call(fn){var a=[].slice.call(arguments,1);return new Promise(function(ok,no){var r=google.script.run.withSuccessHandler(ok).withFailureHandler(no);r[fn].apply(r,a)})}",
  "function reset(){$('err').style.display='none';$('res').innerHTML='';N={};counters({});$('fill').style.width='0'}",
  "async function doExport(){",
  "  reset();busy(true);var t0=Date.now();",
  "  try{",
  "    step('Export: preparing',2);var s=await call('ui_exportStart');logs(s.log);",
  "    counters({tabs:s.tabs.length,cells:0,links:0,notes:0,formulas:0});",
  "    var c={cells:0,links:0,notes:0,formulas:0};",
  "    for(var i=0;i<s.tabs.length;i++){",
  "      step('Export: tab '+(i+1)+'/'+s.tabs.length+' \"'+s.tabs[i]+'\"',5+85*i/s.tabs.length);",
  "      var r=await call('ui_exportTab',s.folderId,i);logs(r.log);",
  "      if(r.error){log('tab failed, continuing: '+r.error);continue}",
  "      c.cells+=r.non_empty_cells;c.links+=r.with_links;c.notes+=r.with_notes;c.formulas+=r.with_formulas;",
  "      counters({tabs_done:(i+1)+'/'+s.tabs.length,cells:c.cells,links:c.links,notes:c.notes,formulas:c.formulas});",
  "    }",
  "    step('Export: building final file',92);var f=await call('ui_exportFinish',s.folderId,s.stamp);logs(f.log);",
  "    step('Export: done in '+Math.round((Date.now()-t0)/1000)+'s',100);",
  "    $('res').innerHTML='<div class=\"ok\">Export finished</div><div>File: '+esc(f.name)+' ('+f.sizeKb+' KB)</div>'+",
  "      '<div><button id=\"dl\" type=\"button\">Save JSON to my computer</button> <button id=\"cp\" type=\"button\">Copy JSON</button> <span id=\"dls\"></span></div>'+",
  "      '<div><a target=\"_blank\" href=\"'+f.url+'\">Open in Drive</a> | <a target=\"_blank\" href=\"'+f.folderUrl+'\">Folder</a> | <a target=\"_blank\" href=\"'+f.downloadUrl+'\">Drive download link</a></div>';",
  "    $('dl').onclick=function(){fetchAll(f.id,f.name,false)};$('cp').onclick=function(){fetchAll(f.id,f.name,true)};",
  "  }catch(e){fail(e);return}",
  "  busy(false);",
  "}",
  "async function fetchAll(id,name,copy){",
  "  var st=$('dls');try{var off=0,total=1,parts=[];while(off<total){var r=await call('ui_readChunk',id,off,300000);total=r.total;parts.push(r.text);off+=300000;st.textContent=Math.min(100,Math.round(off/total*100))+'%'}",
  "    var txt=parts.join('');",
  "    if(copy){var ta=document.createElement('textarea');ta.value=txt;document.body.appendChild(ta);ta.select();var ok=document.execCommand('copy');document.body.removeChild(ta);st.textContent=ok?'copied '+txt.length+' chars':'copy blocked, use Save';return}",
  "    var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([txt],{type:'application/json'}));a.download=name;document.body.appendChild(a);a.click();document.body.removeChild(a);st.textContent='saved '+txt.length+' chars (if nothing downloaded, use Copy JSON or Open in Drive)'}",
  "  catch(e){st.textContent='failed: '+(e&&e.message?e.message:e)}",
  "}",
  "function summaryTable(s,label){",
  "  var rows=[['Would create (in sheet, not in DB)',s.to_insert],['Matched',s.matched],['Ambiguous',s.ambiguous],['Missing from sheet (in DB only)',s.db_without_sheet_row],['Duplicates in sheet',s.sheet_duplicates],['Duplicates in DB',s.db_duplicates],['DB rows that are not crews (headers/totals)',s.db_non_crew_rows]];",
  "  var h='<b>'+label+'</b><table>'+rows.map(function(r){return '<tr><td>'+r[0]+'</td><td>'+(r[1]==null?'-':esc(r[1]))+'</td></tr>'}).join('')+'</table>';",
  "  h+=s.zero_dup_zero_missing?'<div class=\"ok\">0 duplicated, 0 missing, 0 to create</div>':'<div class=\"bad\">Not clean yet: review the lists in the log</div>';",
  "  return h;",
  "}",
  "async function doDry(){",
  "  reset();busy(true);lastDryOk=false;",
  "  try{",
  "    step('Dry run: reading all tabs',10);var d=await call('ui_syncDry');logs(d.log);",
  "    counters({tabs_read:d.tabs.length,crew_rows:d.crews,section_rows:d.skippedRows,ambiguous_rows:d.ambiguousRows,copies_dropped:d.copiesDropped});",
  "    step('Dry run: done',100);",
  "    $('res').innerHTML=summaryTable(d.summary,'Dry run result (nothing written)');",
  "    lastDryOk=true;",
  "  }catch(e){fail(e);return}",
  "  busy(false);",
  "}",
  "async function doApply(){",
  "  if(!confirm('Apply sync to Supabase? Nothing is deleted. Make sure the dry run result was approved.'))return;",
  "  reset();busy(true);",
  "  try{",
  "    step('Apply: writing',20);var a=await call('ui_syncApply');logs(a.log);",
  "    counters({created:a.inserts,updated:a.updates,unchanged:a.unchanged,skipped_ambiguous:a.skipped_ambiguous,uids_assigned:a.uids_assigned});",
  "    step('Apply: done',100);",
  "    $('res').innerHTML='<div class=\"ok\">Apply finished</div>'+summaryTable(a.after,'Check after apply');",
  "  }catch(e){fail(e);return}",
  "  busy(false);",
  "}",
  "</script></body></html>"
  ].join('\n');
}

// ---- export, one call per tab so the panel can show progress (and a long sheet does not hit the time limit)

function ui_exportStart() {
  EXPORT_LOG_ = [];
  var ss = SpreadsheetApp.getActive();
  var stamp = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyyMMdd_HHmm');
  var folder = DriveApp.createFolder('EG export ' + stamp);
  var names = ss.getSheets().map(function (s) { return s.getName(); });
  xlog_('Spreadsheet "' + ss.getName() + '" id=' + ss.getId() + ', tabs=' + names.length);
  xlog_('Drive folder created: ' + folder.getUrl());
  return { folderId: folder.getId(), stamp: stamp, tabs: names, log: EXPORT_LOG_ };
}

function ui_exportTab(folderId, i) {
  EXPORT_LOG_ = [];
  var sh = SpreadsheetApp.getActive().getSheets()[i];
  var t = Date.now();
  try {
    xlog_('tab ' + (i + 1) + ' "' + sh.getName() + '" reading...');
    var info = exportSheet_(sh);
    var st = stats_(info);
    DriveApp.getFolderById(folderId).createFile('part_' + ('0' + i).slice(-2) + '.json', JSON.stringify(info), 'application/json');
    xlog_('tab "' + info.name + '" done in ' + (Date.now() - t) + 'ms: rows=' + info.rows + ' cols=' + info.cols +
      ' non_empty=' + st.non_empty_cells + ' links=' + st.with_links + ' notes=' + st.with_notes + ' formulas=' + st.with_formulas +
      ' merged=' + info.merged.length + ' hidden_rows=' + info.hidden_rows.length + ' hidden_cols=' + info.hidden_cols.length);
    return Object.assign({ log: EXPORT_LOG_ }, st);
  } catch (e) {
    xlog_('ERROR tab "' + sh.getName() + '": ' + e + '\n' + (e && e.stack));
    return { error: String(e), log: EXPORT_LOG_ };
  }
}

function ui_exportFinish(folderId, stamp) {
  EXPORT_LOG_ = [];
  var ss = SpreadsheetApp.getActive();
  var folder = DriveApp.getFolderById(folderId);
  var parts = [], it = folder.getFiles();
  while (it.hasNext()) { var f = it.next(); if (/^part_\d+\.json$/.test(f.getName())) parts.push(f); }
  parts.sort(function (a, b) { return a.getName() < b.getName() ? -1 : 1; });
  var sheets = parts.map(function (f) { return JSON.parse(f.getBlob().getDataAsString()); });
  var out = { exported_at: new Date().toISOString(),
    spreadsheet: { name: ss.getName(), id: ss.getId(), url: ss.getUrl(), timezone: ss.getSpreadsheetTimeZone() },
    sheets: sheets, summary: sheets.map(function (s) { return Object.assign({ tab: s.name, rows: s.rows, cols: s.cols }, stats_(s)); }) };
  xlog_('merging ' + parts.length + ' tab files');
  var json = JSON.stringify(out, null, 1);
  var file = folder.createFile('export_' + stamp + '.json', json, 'application/json');
  xlog_('FILE name=' + file.getName() + ' id=' + file.getId() + ' size=' + file.getSize() + ' bytes');
  xlog_('FILE URL: ' + file.getUrl());
  xlog_('(the part_NN.json files in the folder are intermediate; you can ignore them)');
  return { id: file.getId(), name: file.getName(), sizeKb: Math.round(file.getSize() / 1024), url: file.getUrl(),
    downloadUrl: 'https://drive.google.com/uc?export=download&id=' + file.getId(), folderUrl: folder.getUrl(), log: EXPORT_LOG_ };
}

/** Reads a slice of an export file so the sidebar can build the download in the browser (no Drive download page involved). */
function ui_readChunk(fileId, offset, len) {
  var txt = DriveApp.getFileById(fileId).getBlob().getDataAsString();
  return { total: txt.length, text: txt.substr(offset, len) };
}

// ---- sync

function ui_syncDry() {
  EXPORT_LOG_ = [];
  var t = Date.now();
  xlog_('Dry run: reading all tabs');
  var read = readAllTabs_();
  read.tabs.forEach(function (x) { xlog_('tab "' + x.tab + '": ' + (x.skipped ? 'SKIPPED (' + x.skipped + ')' : 'header row ' + x.headerRow + ', crew rows ' + x.crewRows + ', mapped ' + x.mapped.join(','))); });
  xlog_('crew rows total=' + read.crews.length + ', skipped rows (section headers, totals, markers)=' + read.skippedRows.length + ', ambiguous rows=' + read.ambiguous.length + ', cross-tab copies dropped=' + read.duplicates.length);
  listIf_('sheet rows that are NOT synced (ambiguous: fix in the sheet)', read.ambiguous);
  listIf_('copies dropped (same name + country + lead as an earlier tab)', read.duplicates);
  xlog_('Calling edge function: reconcile (read-only)');
  var diff = call_('reconcile', { crews: payload_(read) });
  xlog_('summary: ' + JSON.stringify(diff.summary));
  listIf_('would create', diff.to_insert);
  listIf_('ambiguous', diff.ambiguous);
  listIf_('in DB but missing from sheet', diff.db_without_sheet_row);
  listIf_('duplicates in sheet', diff.sheet_duplicates);
  listIf_('duplicates in DB', diff.db_duplicates);
  logRun_('dry-run (panel)', read, diff);
  PropertiesService.getDocumentProperties().setProperty('LAST_DRY', JSON.stringify({ at: Date.now(), clean: !!diff.summary.zero_dup_zero_missing }));
  xlog_('Dry run done in ' + (Date.now() - t) + 'ms. Nothing was written.');
  return { tabs: read.tabs, crews: read.crews.length, skippedRows: read.skippedRows.length, ambiguousRows: read.ambiguous.length, copiesDropped: read.duplicates.length, summary: Object.assign({ matched: diff.summary.matched }, diff.summary), log: EXPORT_LOG_ };
}

function listIf_(label, arr) {
  if (!arr || !arr.length) return;
  xlog_(label + ' (' + arr.length + '):');
  arr.slice(0, 40).forEach(function (x) { xlog_('  ' + JSON.stringify(x).slice(0, 240)); });
  if (arr.length > 40) xlog_('  ... ' + (arr.length - 40) + ' more');
}

function ui_syncApply() {
  EXPORT_LOG_ = [];
  var last = JSON.parse(PropertiesService.getDocumentProperties().getProperty('LAST_DRY') || 'null');
  if (!last || Date.now() - last.at > 60 * 60 * 1000) throw new Error('Run the dry run first (it must be from the last 60 minutes).');
  xlog_('Apply: assigning eg_uid to rows that have none');
  var assigned = assignUids_();
  xlog_('uids assigned: ' + assigned);
  var read = readAllTabs_();
  xlog_('Calling edge function: upsert apply=true (no deletes), crews=' + read.crews.length);
  var res = call_('upsert', { crews: payload_(read), apply: true });
  xlog_('upsert summary: ' + JSON.stringify(res.summary));
  var pulled = call_('pull', { sheet_uids: read.crews.map(function (c) { return c.sheet_uid; }).filter(Boolean) });
  xlog_('pulled rows: ' + Object.keys(pulled.rows || {}).length + ', writing machine columns back to the sheet');
  writeBack_(pulled.rows || {});
  logRun_('apply (panel, uids assigned: ' + assigned + ')', read, res);
  var read2 = readAllTabs_();
  var after = call_('reconcile', { crews: payload_(read2) });
  xlog_('post-apply check: ' + JSON.stringify(after.summary));
  PropertiesService.getDocumentProperties().deleteProperty('LAST_DRY');
  var p = res.summary || {};
  return { inserts: p.inserts, updates: p.updates, unchanged: p.unchanged, skipped_ambiguous: p.skipped_ambiguous, uids_assigned: assigned,
    after: Object.assign({ matched: after.summary.matched }, after.summary), log: EXPORT_LOG_ };
}
