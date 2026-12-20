import { supabase } from "../auth.js";

const euro = value => new Intl.NumberFormat("de-DE",{style:"currency",currency:"EUR"}).format(Number(value||0));
const safe = value => String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const dateText = value => value ? new Intl.DateTimeFormat("de-DE").format(new Date(value+"T00:00:00")) : "—";

export async function renderDashboard(main,authState){
  main.innerHTML=`<div class="page-heading"><div><p class="eyebrow">FINANZÜBERSICHT</p><h1>Übersicht</h1><p class="muted">Aktuelle Finanzlage deiner Jugendfeuerwehr.</p></div><button class="primary-button" id="dashboardNewBooking">＋ Neue Buchung</button></div><div id="dashboardContent"><section class="panel"><div class="empty-state"><strong>Finanzdaten werden geladen …</strong></div></section></div><footer>JF Finanzen <span>•</span> Alle Beträge in Euro</footer>`;
  const content=main.querySelector("#dashboardContent");
  main.querySelector("#dashboardNewBooking").addEventListener("click",()=>window.dispatchEvent(new CustomEvent("jff:navigate",{detail:{page:"bookings",action:"new"}})));

  try{
    const orgId=authState.organization.id;
    const yearNow=new Date().getFullYear();
    const [yearsResult,accountsResult,transactionsResult,transfersResult,categoriesResult]=await Promise.all([
      supabase.from("jff_fiscal_years").select("id,name,start_date,end_date,status,is_default").eq("organization_id",orgId).order("start_date",{ascending:false}),
      supabase.from("jff_accounts").select("id,name,account_type,opening_balance,opening_balance_date,is_active").eq("organization_id",orgId),
      supabase.from("jff_transactions").select("id,account_id,category_id,receipt_number,transaction_type,status,booking_date,amount,description,counterparty").eq("organization_id",orgId).order("booking_date",{ascending:false}),
      supabase.from("jff_transfers").select("from_account_id,to_account_id,amount,transfer_date").eq("organization_id",orgId),
      supabase.from("jff_categories").select("id,name,direction").eq("organization_id",orgId)
    ]);
    for(const result of [yearsResult,accountsResult,transactionsResult,transfersResult,categoriesResult])if(result.error)throw result.error;

    const years=yearsResult.data||[];
    const fiscal=years.find(y=>y.is_default&&y.status==="open")||years.find(y=>y.status==="open"&&y.start_date<=yearNow+"-12-31"&&y.end_date>=yearNow+"-01-01")||null;
    const start=fiscal?.start_date||yearNow+"-01-01";
    const end=fiscal?.end_date||yearNow+"-12-31";
    const accounts=accountsResult.data||[];
    const transactions=transactionsResult.data||[];
    const transfers=transfersResult.data||[];
    const categories=new Map((categoriesResult.data||[]).map(c=>[c.id,c.name]));
    const accountMap=new Map(accounts.map(a=>[a.id,a]));
    const balances=new Map(accounts.map(a=>[a.id,Number(a.opening_balance||0)]));
    for(const t of transactions){
      if(t.status!=="booked")continue;
      const a=accountMap.get(t.account_id);
      if(!a||t.booking_date<a.opening_balance_date)continue;
      balances.set(t.account_id,(balances.get(t.account_id)||0)+(t.transaction_type==="income"?1:-1)*Number(t.amount));
    }
    for(const t of transfers){
      const from=accountMap.get(t.from_account_id),to=accountMap.get(t.to_account_id);
      if(from&&t.transfer_date>=from.opening_balance_date)balances.set(from.id,(balances.get(from.id)||0)-Number(t.amount));
      if(to&&t.transfer_date>=to.opening_balance_date)balances.set(to.id,(balances.get(to.id)||0)+Number(t.amount));
    }

    const yearTransactions=transactions.filter(t=>t.booking_date>=start&&t.booking_date<=end);
    const booked=yearTransactions.filter(t=>t.status==="booked");
    const income=booked.filter(t=>t.transaction_type==="income").reduce((s,t)=>s+Number(t.amount),0);
    const expense=booked.filter(t=>t.transaction_type==="expense").reduce((s,t)=>s+Number(t.amount),0);
    const total=[...balances.values()].reduce((s,v)=>s+v,0);
    const pending=transactions.filter(t=>t.status==="draft"||t.status==="pending_approval");
    const recent=transactions.slice(0,8);
    const label=fiscal?safe(fiscal.name):"Kalenderjahr "+yearNow;
    const yearNote=fiscal?dateText(start)+" bis "+dateText(end):"Noch kein Geschäftsjahr eingerichtet – vorläufige Kalenderjahresansicht";
    const accountRows=accounts.filter(a=>a.is_active).map(a=>`<tr><td>${safe(a.name)}</td><td>${({cash:"Barkasse",bank:"Bankkonto",savings:"Sparkonto",other:"Sonstiges"})[a.account_type]||"Sonstiges"}</td><td class="balance-cell">${euro(balances.get(a.id)||0)}</td></tr>`).join("");
    const recentRows=recent.map(t=>`<tr><td>${dateText(t.booking_date)}</td><td><strong>${safe(t.description)}</strong>${t.counterparty?`<small>${safe(t.counterparty)}</small>`:""}</td><td>${safe(categories.get(t.category_id)||"Ohne Kategorie")}</td><td><span class="status-pill ${t.status==="booked"?"":"inactive"}">${({draft:"Entwurf",pending_approval:"Freigabe offen",booked:"Gebucht",cancelled:"Storniert"})[t.status]||t.status}</span></td><td class="balance-cell ${t.transaction_type==="income"?"positive":"negative"}">${t.transaction_type==="income"?"+":"−"} ${euro(t.amount)}</td></tr>`).join("");

    content.innerHTML=`<div class="dashboard-period"><div><strong>${label}</strong><span>${yearNote}</span></div><span class="period-status">${fiscal?fiscal.status==="open"?"Geschäftsjahr geöffnet":"Geschäftsjahr": "Vorläufige Ansicht"}</span></div>
      <section class="summary-grid dashboard-metrics">
        <article class="metric-card"><span class="metric-label">Gesamtvermögen</span><strong class="metric-value">${euro(total)}</strong><span class="metric-note">Kontostände aller Konten</span></article>
        <article class="metric-card"><span class="metric-label">Einnahmen</span><strong class="metric-value positive">${euro(income)}</strong><span class="metric-note">Gebuchte Einnahmen im Zeitraum</span></article>
        <article class="metric-card"><span class="metric-label">Ausgaben</span><strong class="metric-value">${euro(expense)}</strong><span class="metric-note">Gebuchte Ausgaben im Zeitraum</span></article>
        <article class="metric-card"><span class="metric-label">Offene Vorgänge</span><strong class="metric-value">${pending.length}</strong><span class="metric-note">Entwürfe und Freigaben</span></article>
      </section>
      ${!fiscal?`<section class="notice-panel"><strong>Geschäftsjahr noch nicht eingerichtet</strong><p>Die Kennzahlen werden vorläufig für das Kalenderjahr ${yearNow} berechnet. Richte anschließend unter Einstellungen ein Geschäftsjahr ein.</p></section>`:""}
      <section class="dashboard-columns"><div class="panel"><div class="panel-heading"><div><h2>Letzte Buchungen</h2><p class="muted">Die zuletzt erfassten Finanzvorgänge</p></div><button class="text-button" id="dashboardAllBookings">Alle anzeigen →</button></div>${recent.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Datum</th><th>Beschreibung</th><th>Kategorie</th><th>Status</th><th>Betrag</th></tr></thead><tbody>${recentRows}</tbody></table></div>`:`<div class="empty-state compact-empty"><strong>Noch keine Buchungen vorhanden</strong><p>Erfasste Einnahmen und Ausgaben erscheinen hier.</p></div>`}</div>
      <div class="panel"><div class="panel-heading"><div><h2>Kontenübersicht</h2><p class="muted">Aktuelle Bestände</p></div><button class="text-button" id="dashboardAllAccounts">Konten →</button></div>${accountRows?`<div class="table-wrap"><table class="data-table compact-table"><thead><tr><th>Konto</th><th>Art</th><th>Bestand</th></tr></thead><tbody>${accountRows}</tbody></table></div>`:`<div class="empty-state compact-empty"><strong>Noch keine Konten angelegt</strong><p>Lege zunächst Barkasse und Bankkonten an.</p><button class="secondary-button" id="dashboardAddAccount">Konto anlegen</button></div>`}</div></section>
      <footer class="dashboard-footer">Buchungen werden nur berücksichtigt, wenn ihr Status „Gebucht“ lautet. Umbuchungen verändern die Kontostände, zählen aber nicht als Einnahme oder Ausgabe.</footer>`;
    main.querySelector("#dashboardAllBookings")?.addEventListener("click",()=>window.dispatchEvent(new CustomEvent("jff:navigate",{detail:{page:"bookings"}})));
    main.querySelector("#dashboardAllAccounts")?.addEventListener("click",()=>window.dispatchEvent(new CustomEvent("jff:navigate",{detail:{page:"accounts"}})));
    main.querySelector("#dashboardAddAccount")?.addEventListener("click",()=>window.dispatchEvent(new CustomEvent("jff:navigate",{detail:{page:"accounts",action:"new"}})));
  }catch(error){
    content.innerHTML=`<section class="panel"><div class="empty-state"><strong>Finanzübersicht konnte nicht geladen werden</strong><p>${safe(error.message||"Unbekannter Fehler")}</p><button class="secondary-button" id="dashboardRetry">Erneut laden</button></div></section>`;
    content.querySelector("#dashboardRetry")?.addEventListener("click",()=>renderDashboard(main,authState));
  }
}
