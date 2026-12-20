import { supabase } from "../auth.js";

const euro = value => new Intl.NumberFormat("de-DE",{style:"currency",currency:"EUR"}).format(Number(value||0));
const safe = value => String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const dateText = value => value ? new Intl.DateTimeFormat("de-DE").format(new Date(value+"T00:00:00")) : "—";
const monthName = value => new Intl.DateTimeFormat("de-DE",{month:"long",year:"numeric"}).format(new Date(value+"-01T00:00:00"));
const csvCell = value => '"'+String(value??"").replace(/"/g,'""')+'"';
const typeName = type => type==="income"?"Einnahme":"Ausgabe";

export async function renderReports(main,authState){
  main.innerHTML=`<div class="page-heading"><div><p class="eyebrow">STATISTIKEN UND BERICHTE</p><h1>Auswertungen</h1><p class="muted">Finanzentwicklung, Kategorien und Konten im gewählten Zeitraum auswerten.</p></div><div class="report-heading-actions"><button class="secondary-button" id="reportCsv">CSV exportieren</button><button class="primary-button" id="reportPrint">PDF / Drucken</button></div></div><div id="reportContent"><section class="panel"><div class="empty-state"><strong>Auswertungen werden geladen …</strong></div></section></div><footer>JF Finanzen <span>•</span> Auswertungen berücksichtigen nur gebuchte Vorgänge</footer><section class="report-print-area" id="reportPrintArea"></section>`;
  const content=main.querySelector("#reportContent"),printArea=main.querySelector("#reportPrintArea");
  document.querySelectorAll("body > #reportPrintArea").forEach(el=>el.remove());
  document.body.append(printArea);
  let data,filters={year:"",start:"",end:"",account:"all",type:"all",category:"all"};
  const orgId=authState.organization.id;

  async function load(){
    const [years,accounts,categories,transactions,transfers,events,budgets,items]=await Promise.all([
      supabase.from("jff_fiscal_years").select("id,name,start_date,end_date,status,is_default").eq("organization_id",orgId).order("start_date",{ascending:false}),
      supabase.from("jff_accounts").select("id,name,account_type,is_active").eq("organization_id",orgId).order("name"),
      supabase.from("jff_categories").select("id,name,direction,is_active,sort_order").eq("organization_id",orgId).order("sort_order").order("name"),
      supabase.from("jff_transactions").select("id,fiscal_year_id,account_id,category_id,event_id,transaction_type,status,booking_date,amount,description,counterparty,receipt_number").eq("organization_id",orgId).order("booking_date",{ascending:false}),
      supabase.from("jff_transfers").select("from_account_id,to_account_id,amount,transfer_date").eq("organization_id",orgId),
      supabase.from("jff_events").select("id,name").eq("organization_id",orgId),
      supabase.from("jff_budgets").select("id,fiscal_year_id").eq("organization_id",orgId),
      supabase.from("jff_budget_items").select("budget_id,category_id,planned_amount").eq("organization_id",orgId)
    ]);
    for(const result of [years,accounts,categories,transactions,transfers,events,budgets,items])if(result.error)throw result.error;
    data={years:years.data||[],accounts:accounts.data||[],categories:categories.data||[],transactions:transactions.data||[],transfers:transfers.data||[],events:events.data||[],budgets:budgets.data||[],items:items.data||[]};
    const today=new Date(),current=today.getFullYear();
    const selected=data.years.find(y=>y.is_default&&y.status==="open")||data.years.find(y=>y.status==="open"&&y.start_date<=current+"-12-31"&&y.end_date>=current+"-01-01")||data.years[0];
    if(selected){filters.year=selected.id;filters.start=selected.start_date;filters.end=selected.end_date;}
    else{filters.start=current+"-01-01";filters.end=current+"-12-31";}
  }

  function calculate(){
    const accountMap=new Map(data.accounts.map(a=>[a.id,a.name]));
    const categoryMap=new Map(data.categories.map(c=>[c.id,c.name]));
    const eventMap=new Map(data.events.map(e=>[e.id,e.name]));
    const rows=data.transactions.filter(t=>t.status==="booked"&&t.booking_date>=filters.start&&t.booking_date<=filters.end&&(filters.account==="all"||t.account_id===filters.account)&&(filters.type==="all"||t.transaction_type===filters.type)&&(filters.category==="all"||t.category_id===filters.category)).sort((a,b)=>b.booking_date.localeCompare(a.booking_date));
    const income=rows.filter(t=>t.transaction_type==="income").reduce((s,t)=>s+Number(t.amount),0);
    const expense=rows.filter(t=>t.transaction_type==="expense").reduce((s,t)=>s+Number(t.amount),0);
    const monthly=new Map();
    const cursor=new Date(filters.start+"T00:00:00");cursor.setDate(1);
    const last=new Date(filters.end+"T00:00:00");last.setDate(1);
    while(cursor<=last){const key=cursor.getFullYear()+"-"+String(cursor.getMonth()+1).padStart(2,"0");monthly.set(key,{key,income:0,expense:0,count:0});cursor.setMonth(cursor.getMonth()+1);}
    rows.forEach(t=>{const key=t.booking_date.slice(0,7);if(!monthly.has(key))monthly.set(key,{key,income:0,expense:0,count:0});const m=monthly.get(key);m[t.transaction_type]+=Number(t.amount);m.count++;});
    const categories=new Map();
    rows.forEach(t=>{const key=t.category_id||"none";if(!categories.has(key))categories.set(key,{id:key,name:categoryMap.get(key)||"Ohne Kategorie",income:0,expense:0,count:0});const c=categories.get(key);c[t.transaction_type]+=Number(t.amount);c.count++;});
    const accounts=new Map();
    rows.forEach(t=>{const key=t.account_id||"none";if(!accounts.has(key))accounts.set(key,{id:key,name:accountMap.get(key)||"Unbekanntes Konto",income:0,expense:0,count:0});const a=accounts.get(key);a[t.transaction_type]+=Number(t.amount);a.count++;});
    const plannedByCategory=new Map();
    const budget=data.budgets.find(b=>b.fiscal_year_id===filters.year);
    if(budget)data.items.filter(i=>i.budget_id===budget.id).forEach(i=>plannedByCategory.set(i.category_id,Number(i.planned_amount)));
    return {rows,income,expense,result:income-expense,monthly:[...monthly.values()].sort((a,b)=>a.key.localeCompare(b.key)),categories:[...categories.values()].sort((a,b)=>(b.income+b.expense)-(a.income+a.expense)),accounts:[...accounts.values()].sort((a,b)=>(b.income+b.expense)-(a.income+a.expense)),accountMap,categoryMap,eventMap,plannedByCategory};
  }

  function render(){
    const s=calculate(),maxMonth=Math.max(1,...s.monthly.flatMap(m=>[m.income,m.expense]));
    const selectedFiscal=data.years.find(y=>y.id===filters.year);
    const showBudget=!!selectedFiscal&&filters.start===selectedFiscal.start_date&&filters.end===selectedFiscal.end_date;
    const yearOptions=data.years.map(y=>`<option value="${y.id}" ${filters.year===y.id?"selected":""}>${safe(y.name)}</option>`).join("");
    const categories=data.categories.map(c=>`<option value="${c.id}" ${filters.category===c.id?"selected":""}>${safe(c.name)} · ${c.direction==="income"?"Einnahme":"Ausgabe"}</option>`).join("");
    content.innerHTML=`
      <section class="panel report-filter-panel"><div class="report-filter-grid">
        <label>Geschäftsjahr<select id="reportYear"><option value="">Freier Zeitraum</option>${yearOptions}</select></label>
        <label>Von<input id="reportStart" type="date" value="${safe(filters.start)}"></label>
        <label>Bis<input id="reportEnd" type="date" value="${safe(filters.end)}"></label>
        <label>Konto<select id="reportAccount"><option value="all">Alle Konten</option>${data.accounts.map(a=>`<option value="${a.id}" ${filters.account===a.id?"selected":""}>${safe(a.name)}</option>`).join("")}</select></label>
        <label>Buchungsart<select id="reportType"><option value="all">Einnahmen und Ausgaben</option><option value="income" ${filters.type==="income"?"selected":""}>Nur Einnahmen</option><option value="expense" ${filters.type==="expense"?"selected":""}>Nur Ausgaben</option></select></label>
        <label>Kategorie<select id="reportCategory"><option value="all">Alle Kategorien</option>${categories}</select></label>
      </div><div class="report-filter-actions"><button class="secondary-button" id="reportApply">Auswertung aktualisieren</button><button class="text-button" id="reportReset">Filter zurücksetzen</button><span class="muted">Zeitraum: ${dateText(filters.start)} – ${dateText(filters.end)}</span></div></section>
      <section class="summary-grid report-metrics">
        <article class="metric-card"><span class="metric-label">Einnahmen</span><strong class="metric-value positive">${euro(s.income)}</strong><span class="metric-note">Gebuchte Einnahmen</span></article>
        <article class="metric-card"><span class="metric-label">Ausgaben</span><strong class="metric-value negative">${euro(s.expense)}</strong><span class="metric-note">Gebuchte Ausgaben</span></article>
        <article class="metric-card"><span class="metric-label">Ergebnis</span><strong class="metric-value ${s.result>=0?"positive":"negative"}">${euro(s.result)}</strong><span class="metric-note">Einnahmen minus Ausgaben</span></article>
        <article class="metric-card"><span class="metric-label">Buchungen</span><strong class="metric-value">${s.rows.length}</strong><span class="metric-note">Im ausgewählten Zeitraum</span></article>
      </section>
      <section class="panel"><div class="panel-heading"><div><h2>Monatsübersicht</h2><p class="muted">Einnahmen und Ausgaben je Monat</p></div></div>
        ${s.monthly.length?s.monthly.map(m=>`<div class="report-month-row"><div class="report-month-label">${safe(monthName(m.key))}<small>${m.count} Buchungen</small></div><div class="report-month-bars"><div class="report-bar-line"><span>Einnahmen</span><div class="report-bar-track"><i class="income-bar" style="width:${Math.max(0,m.income/maxMonth*100)}%"></i></div><strong>${euro(m.income)}</strong></div><div class="report-bar-line"><span>Ausgaben</span><div class="report-bar-track"><i class="expense-bar" style="width:${Math.max(0,m.expense/maxMonth*100)}%"></i></div><strong>${euro(m.expense)}</strong></div></div><div class="report-month-result ${m.income-m.expense>=0?"positive":"negative"}">${euro(m.income-m.expense)}</div></div>`).join(""):'<div class="empty-state compact-empty"><strong>Keine Monatsdaten vorhanden</strong></div>'}
      </section>
      <div class="report-two-columns">
        <section class="panel"><div class="panel-heading"><div><h2>Kategorien</h2><p class="muted">Aufteilung nach Einnahmen und Ausgaben</p></div></div>
          ${s.categories.length?`<div class="table-wrap"><table class="data-table report-table"><thead><tr><th>Kategorie</th><th>Einnahmen</th><th>Ausgaben</th><th>Saldo</th>${showBudget?"<th>Budget</th><th>Abweichung</th>":""}<th>Buchungen</th></tr></thead><tbody>${s.categories.map(c=>`<tr><td>${safe(c.name)}</td><td class="positive">${euro(c.income)}</td><td class="negative">${euro(c.expense)}</td><td>${euro(c.income-c.expense)}</td>${showBudget?`<td>${s.plannedByCategory.has(c.id)?euro(s.plannedByCategory.get(c.id)):"—"}</td><td class="${s.plannedByCategory.has(c.id)&&s.plannedByCategory.get(c.id)-c.expense<0?"negative":"positive"}">${s.plannedByCategory.has(c.id)?euro(s.plannedByCategory.get(c.id)-c.expense):"—"}</td>`:""}<td>${c.count}</td></tr>`).join("")}</tbody></table></div>`:'<div class="empty-state compact-empty"><strong>Keine Kategorien im Zeitraum</strong></div>'}
        </section>
        <section class="panel"><div class="panel-heading"><div><h2>Kontenvergleich</h2><p class="muted">Buchungsvolumen je Konto</p></div></div>
          ${s.accounts.length?`<div class="table-wrap"><table class="data-table report-table"><thead><tr><th>Konto</th><th>Einnahmen</th><th>Ausgaben</th><th>Saldo</th></tr></thead><tbody>${s.accounts.map(a=>`<tr><td>${safe(a.name)}</td><td class="positive">${euro(a.income)}</td><td class="negative">${euro(a.expense)}</td><td>${euro(a.income-a.expense)}</td></tr>`).join("")}</tbody></table></div>`:'<div class="empty-state compact-empty"><strong>Keine Kontobewegungen</strong></div>'}
        </section>
      </div>
      <section class="panel"><div class="panel-heading"><div><h2>Buchungsdetails</h2><p class="muted">${s.rows.length} gebuchte Vorgänge · nach Datum sortiert</p></div></div>
        ${s.rows.length?`<div class="table-wrap"><table class="data-table report-transactions"><thead><tr><th>Datum</th><th>Beschreibung</th><th>Art</th><th>Kategorie</th><th>Konto</th><th>Veranstaltung</th><th>Betrag</th></tr></thead><tbody>${s.rows.map(t=>`<tr><td>${dateText(t.booking_date)}</td><td><strong>${safe(t.description)}</strong>${t.counterparty?`<small>${safe(t.counterparty)}</small>`:""}${t.receipt_number?`<small>Beleg: ${safe(t.receipt_number)}</small>`:""}</td><td>${typeName(t.transaction_type)}</td><td>${safe(s.categoryMap.get(t.category_id)||"—")}</td><td>${safe(s.accountMap.get(t.account_id)||"—")}</td><td>${safe(s.eventMap.get(t.event_id)||"—")}</td><td class="balance-cell ${t.transaction_type==="income"?"positive":"negative"}">${t.transaction_type==="income"?"+":"−"} ${euro(t.amount)}</td></tr>`).join("")}</tbody></table></div>`:'<div class="empty-state compact-empty"><strong>Keine Buchungen für diese Auswahl</strong><p>Ändere den Zeitraum oder die Filter.</p></div>'}
      </section>
      <p class="dashboard-footer">Hinweis: Entwürfe, Freigaben und stornierte Vorgänge sind ausgeschlossen. Umbuchungen zwischen eigenen Konten werden nicht als Einnahme oder Ausgabe gezählt. Der Haushaltsplan wird in einem eigenen Bereich verwaltet; die Kategorienübersicht zeigt die tatsächlich gebuchten Werte.</p>`;
    content.querySelector("#reportYear").addEventListener("change",e=>{const y=data.years.find(v=>v.id===e.target.value);filters.year=y?.id||"";if(y){filters.start=y.start_date;filters.end=y.end_date;content.querySelector("#reportStart").value=filters.start;content.querySelector("#reportEnd").value=filters.end;}});
    content.querySelector("#reportApply").addEventListener("click",()=>{const start=content.querySelector("#reportStart").value,end=content.querySelector("#reportEnd").value;if(!start||!end||end<start){window.alert("Bitte einen gültigen Zeitraum auswählen.");return;}filters.start=start;filters.end=end;filters.account=content.querySelector("#reportAccount").value;filters.type=content.querySelector("#reportType").value;filters.category=content.querySelector("#reportCategory").value;render();});
    content.querySelector("#reportReset").addEventListener("click",()=>{const y=data.years.find(v=>v.is_default&&v.status==="open")||data.years.find(v=>v.status==="open")||data.years[0];filters={year:y?.id||"",start:y?.start_date||(new Date().getFullYear()+"-01-01"),end:y?.end_date||(new Date().getFullYear()+"-12-31"),account:"all",type:"all",category:"all"};render();});
  }

  function exportCsv(){
    const s=calculate();
    const lines=[["Datum","Beschreibung","Buchungsart","Kategorie","Konto","Veranstaltung","Zahlungspartner","Belegnummer","Betrag EUR","Status"]];
    s.rows.forEach(t=>lines.push([t.booking_date,t.description,typeName(t.transaction_type),s.categoryMap.get(t.category_id)||"",s.accountMap.get(t.account_id)||"",s.eventMap.get(t.event_id)||"",t.counterparty||"",t.receipt_number||"",Number(t.amount).toFixed(2),"Gebucht"]));
    const csv="\uFEFF"+lines.map(row=>row.map(csvCell).join(";")).join("\r\n");
    const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
    const a=document.createElement("a");a.href=url;a.download="JF-Finanzen-Auswertung-"+filters.start+"-bis-"+filters.end+".csv";a.click();URL.revokeObjectURL(url);
  }
  function printReport(){
    const s=calculate();
    printArea.innerHTML=`<section class="report-cover"><div class="report-cover-brand"><span class="report-cover-mark">JF</span><span><strong>JF FINANZEN</strong><small>FINANZVERWALTUNG</small></span></div><div class="report-cover-main"><p class="report-cover-kicker">FINANZBERICHT</p><h1>Auswertung</h1><p class="report-cover-org">${safe(authState.organization.name||"Jugendfeuerwehr")}</p><div class="report-cover-rule"></div><div class="report-cover-period"><span>BERICHTSZEITRAUM</span><strong>${dateText(filters.start)} – ${dateText(filters.end)}</strong></div><div class="report-cover-facts"><div><span>EINNAHMEN</span><strong>${euro(s.income)}</strong></div><div><span>AUSGABEN</span><strong>${euro(s.expense)}</strong></div><div><span>ERGEBNIS</span><strong>${euro(s.result)}</strong></div></div></div><div class="report-cover-footer"><span>Erstellt mit JF Finanzen</span><span>${dateText(new Date().toISOString().slice(0,10))}</span></div></section><section class="report-print-content"><h1>Finanzbericht</h1><p><strong>Jugendfeuerwehr:</strong> ${safe(authState.organization.name||"")}</p><p><strong>Auswertungszeitraum:</strong> ${dateText(filters.start)} bis ${dateText(filters.end)}</p><p><strong>Konto:</strong> ${filters.account==="all"?"Alle Konten":safe(data.accounts.find(a=>a.id===filters.account)?.name||"")}</p><p><strong>Art:</strong> ${filters.type==="all"?"Einnahmen und Ausgaben":filters.type==="income"?"Nur Einnahmen":"Nur Ausgaben"} · <strong>Kategorie:</strong> ${filters.category==="all"?"Alle Kategorien":safe(data.categories.find(c=>c.id===filters.category)?.name||"")}</p><div class="report-print-kpis"><div><span>Einnahmen</span><strong>${euro(s.income)}</strong></div><div><span>Ausgaben</span><strong>${euro(s.expense)}</strong></div><div><span>Ergebnis</span><strong>${euro(s.result)}</strong></div><div><span>Buchungen</span><strong>${s.rows.length}</strong></div></div><h2>Monatsübersicht</h2><table><thead><tr><th>Monat</th><th>Einnahmen</th><th>Ausgaben</th><th>Ergebnis</th><th>Buchungen</th></tr></thead><tbody>${s.monthly.map(m=>`<tr><td>${safe(monthName(m.key))}</td><td>${euro(m.income)}</td><td>${euro(m.expense)}</td><td>${euro(m.income-m.expense)}</td><td>${m.count}</td></tr>`).join("")}</tbody></table><h2>Kategorien</h2><table><thead><tr><th>Kategorie</th><th>Einnahmen</th><th>Ausgaben</th><th>Saldo</th></tr></thead><tbody>${s.categories.map(c=>`<tr><td>${safe(c.name)}</td><td>${euro(c.income)}</td><td>${euro(c.expense)}</td><td>${euro(c.income-c.expense)}</td></tr>`).join("")}</tbody></table><h2>Buchungsdetails</h2><table><thead><tr><th>Datum</th><th>Beschreibung</th><th>Art</th><th>Kategorie</th><th>Konto</th><th>Betrag</th></tr></thead><tbody>${s.rows.map(t=>`<tr><td>${dateText(t.booking_date)}</td><td>${safe(t.description)}</td><td>${typeName(t.transaction_type)}</td><td>${safe(s.categoryMap.get(t.category_id)||"—")}</td><td>${safe(s.accountMap.get(t.account_id)||"—")}</td><td>${euro(t.amount)}</td></tr>`).join("")}</tbody></table><p class="report-print-note">Erstellt mit JF Finanzen. Es werden ausschließlich gebuchte Einnahmen und Ausgaben berücksichtigt. Interne Umbuchungen sind nicht als Einnahme oder Ausgabe enthalten.</p>`;
    document.body.classList.add("printing-report");
    window.addEventListener("afterprint",()=>{document.body.classList.remove("printing-report");main.append(printArea);},{once:true});
    window.print();
  }
  main.querySelector("#reportCsv").addEventListener("click",exportCsv);
  main.querySelector("#reportPrint").addEventListener("click",printReport);
  try{await load();render();}
  catch(error){content.innerHTML=`<section class="panel"><div class="empty-state"><strong>Auswertungen konnten nicht geladen werden</strong><p>${safe(error.message||"Unbekannter Fehler")}</p><button class="secondary-button" id="retryReports">Erneut laden</button></div></section>`;content.querySelector("#retryReports")?.addEventListener("click",()=>renderReports(main,authState));}
}
