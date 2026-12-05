const fs=require('fs'),vm=require('vm');
const d=JSON.parse(fs.readFileSync(process.argv[2]||'export.json'));
const base=__dirname+'/apps-script/';
let src=fs.readFileSync(base+'CrewsSync.gs','utf8');
const si=fs.readFileSync(base+'SheetInspector.gs','utf8');
const grab=n=>{const i=si.indexOf('function '+n+'(');const k=si.indexOf('{',i),dep=0,j=k;for(;j<si.length;j++){if(si[j]=='{')dep++;if(si[j]=='}'){dep--;if(!dep)break}}return si.slice(i,j+1)};
src+=grab('detectHeaderRow_')+grab('richLinks_');
const sheets=d.sheets.map(s=>{
  const disp=Array.from({length:s.rows},()=>Array(s.cols).fill(''));const lk={};
  s.cells.forEach(c=>{disp[c.row-1][c.col-1]=c.display??'';if(c.links)lk[c.row-1+','+(c.col-1)]=c.links});
  return {getName:()=>s.name,getDataRange:()=>({getLastRow:()=>s.rows,getLastColumn:()=>s.cols,getDisplayValues:()=>disp,
   getRichTextValues:()=>disp.map((row,r)=>row.map((_,c)=>{const l=lk[r+','+c];return {getLinkUrl:()=>null,getText:()=>'',getRuns:()=>(l||[]).map(x=>({getLinkUrl:()=>x.url,getText:()=>x.text}))}}))})}});
const ctx={SpreadsheetApp:{getActiveSpreadsheet:()=>({getSheets:()=>sheets})},console};
vm.createContext(ctx);vm.runInContext(src+';this.readAllTabs_=readAllTabs_;this.payload_=payload_;',ctx);
const r=ctx.readAllTabs_();
const cnt=(a,k)=>a.reduce((m,x)=>(m[x[k]]=(m[x[k]]||0)+1,m),{});
console.log(r.tabs.map(t=>t.tab+': '+(t.crewRows??t.skipped)).join('\n'));
console.log('crews',r.crews.length,cnt(r.crews,'status'),'skipped',cnt(r.skippedRows,'reason'),'ambiguous',r.ambiguous.length,'dups',r.duplicates.length);
console.log('no country',r.crews.filter(c=>!c.country).map(c=>c.source_sheet+'#'+c.source_row+' '+c.crew_name));
console.log('countries',[...new Set(r.crews.map(c=>c.country))].sort().length, [...new Set(r.crews.map(c=>c.country))].sort().join(', '));
console.log('with email',r.crews.filter(c=>c.private.email).length,'phone',r.crews.filter(c=>c.private.phone).length,'members link',r.crews.filter(c=>c.private.members&&/^http/.test(c.private.members)).length,'links',r.crews.filter(c=>c.links.length).length);
console.log('ambiguous',JSON.stringify(r.ambiguous.map(a=>a.tab.slice(0,12)+'#'+a.row+' '+a.reason.slice(0,25))));
console.log('dups',JSON.stringify(r.duplicates.map(a=>a.crew+'('+a.tab.slice(7,14)+'#'+a.row+')')));
const k={};r.crews.forEach(c=>{const x=(c.crew_name+'|'+c.country).toLowerCase();(k[x]=k[x]||[]).push(c.source_sheet.slice(0,8)+'#'+c.source_row)});
console.log('same name+country (different leads)',JSON.stringify(Object.entries(k).filter(([a,b])=>b.length>1)));
if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(ctx.payload_(r)));
