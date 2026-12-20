import { supabase } from "../auth.js";

const euro = value => new Intl.NumberFormat("de-DE",{style:"currency",currency:"EUR"}).format(Number(value||0));
const safe = value => String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const dateText = value => value ? new Intl.DateTimeFormat("de-DE").format(new Date(value+"T00:00:00")) : "—";
const today = () => {
  const d=new Date();
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
};
const statusLabels={draft:"Entwurf",pending_approval:"Freigabe offen",booked:"Gebucht",cancelled:"Storniert"};
const typeLabels={income:"Einnahme",expense:"Ausgabe"};

async function loadData(orgId){
  const [yearsResult,accountsResult,categoriesResult,transactionsResult,settingsResult]=await Promise.all([
    supabase.from("jff_fiscal_years").select("id,name,start_date,end_date,status,is_default").eq("organization_id",orgId).order("start_date",{ascending:false}),
    supabase.from("jff_accounts").select("id,name,account_type,is_active").eq("organization_id",orgId).order("name"),
    supabase.from("jff_categories").select("id,name,direction,is_active,sort_order").eq("organization_id",orgId).eq("is_active",true).order("sort_order").order("name"),
    supabase.from("jff_transactions").select("id,fiscal_year_id,account_id,category_id,receipt_number,transaction_type,status,booking_date,amount,description,counterparty,notes,created_at").eq("organization_id",orgId).order("booking_date",{ascending:false}).order("created_at",{ascending:false}),
    supabase.from("jff_settings").select("require_second_approval").eq("organization_id",orgId).maybeSingle()
  ]);
  for(const result of [yearsResult,accountsResult,categoriesResult,transactionsResult,settingsResult])if(result.error)throw result.error;
  let years=yearsResult.data||[];
  if(!years.length){
    const year=new Date().getFullYear();
    const {data,error}=await supabase.from("jff_fiscal_years").insert({
      organization_id:orgId,name:"Kalenderjahr "+year,start_date:year+"-01-01",end_date:year+"-12-31",status:"open",is_default:true
    }).select("id,name,start_date,end_date,status,is_default").single();
    if(error)throw error;
    years=[data];
  }
  return {
    years,
    accounts:accountsResult.data||[],
    categories:categoriesResult.data||[],
    transactions:transactionsResult.data||[],
    requireSecondApproval:settingsResult.data?.require_second_approval===true
  };
}

export async function renderBookings(main,authState,action=null){
  main.innerHTML=`<div class="page-heading"><div><p class="eyebrow">FINANZVERWALTUNG</p><h1>Kassenbuch</h1><p class="muted">Einnahmen und Ausgaben erfassen und alle Buchungen nachvollziehen.</p></div><button class="primary-button" id="createBooking">＋ Neue Buchung</button></div><div id="bookingContent"><section class="panel"><div class="empty-state"><strong>Buchungen werden geladen …</strong></div></section></div><footer>JF Finanzen <span>•</span> Alle Beträge in Euro</footer>
  <dialog id="transactionDialog" class="modal transaction-modal"><form id="transactionForm"><div class="modal-head"><div><p class="eyebrow">KASSENBUCH</p><h2 id="transactionDialogTitle">Neue Buchung</h2></div><button type="button" class="icon-button" id="closeTransaction" aria-label="Schließen">×</button></div>
    <div class="form-grid"><label>Buchungsart<select name="transaction_type" id="transactionType" required><option value="expense">Ausgabe</option><option value="income">Einnahme</option></select></label><label>Buchungsdatum<input name="booking_date" type="date" value="${today()}" required></label></div>
    <label>Beschreibung<input name="description" maxlength="180" required placeholder="z. B. Verpflegung beim Dienstabend"></label>
    <div class="form-grid"><label>Betrag (€)<input name="amount" type="number" min="0.01" max="999999999999" step="0.01" inputmode="decimal" required placeholder="0,00"></label><label>Konto<select name="account_id" id="transactionAccount" required></select></label></div>
    <div class="form-grid"><label>Kategorie<select name="category_id" id="transactionCategory"><option value="">Keine Kategorie</option></select></label><label>Belegnummer (optional)<input name="receipt_number" maxlength="60" placeholder="z. B. B-2026-001"></label></div>
    <label>Zahlungspartner (optional)<input name="counterparty" maxlength="160" placeholder="Name des Geschäfts oder Zahlungspartners"></label>
    <label>Notiz (optional)<textarea name="notes" rows="2" maxlength="2000" placeholder="Weitere Angaben zur Buchung"></textarea></label>
    <p class="form-error" id="transactionError" role="alert"></p><div class="modal-actions transaction-actions"><button type="button" class="secondary-button" id="cancelTransaction">Abbrechen</button><button type="submit" class="secondary-button" id="saveDraft">Als Entwurf speichern</button><button type="button" class="primary-button" id="completeTransaction">Buchung abschließen</button></div>
  </form></dialog>
  <dialog id="cancelDraftDialog" class="modal confirm-modal"><form method="dialog"><div class="modal-head"><div><p class="eyebrow">KASSENBUCH</p><h2>Buchung löschen?</h2></div><button class="icon-button" aria-label="Schließen">×</button></div><p class="muted" id="cancelDraftText"></p><p class="form-error" id="cancelDraftError" role="alert"></p><div class="modal-actions"><button class="secondary-button" value="cancel">Zurück</button><button class="primary-button" id="confirmCancelDraft" value="confirm">Endgültig löschen</button></div></form></dialog>`;
  const content=main.querySelector("#bookingContent");
  const dialog=main.querySelector("#transactionDialog");
  const form=main.querySelector("#transactionForm");
  let data;
  let editingId=null;
  let editingStatus=null;
  let pendingCancel=null;
  let selectedYearId=null;
  let activeType="all";
  let activeStatus="all";
  let searchTerm="";

  function populateForm(){
    const accountSelect=form.elements.account_id;
    const activeAccounts=data.accounts.filter(a=>a.is_active);
    accountSelect.innerHTML=activeAccounts.map(a=>`<option value="${a.id}">${safe(a.name)}</option>`).join("");
    const type=form.elements.transaction_type.value;
    const categories=data.categories.filter(c=>c.direction===type);
    form.elements.category_id.innerHTML='<option value="">Keine Kategorie</option>'+categories.map(c=>`<option value="${c.id}">${safe(c.name)}</option>`).join("");
  }
  function openCreate(){
    if(!data.accounts.some(a=>a.is_active)){
      content.querySelector("#bookingMessage")?.scrollIntoView({behavior:"smooth",block:"center"});
      return;
    }
    editingId=null;
    editingStatus=null;
    form.reset();
    form.elements.transaction_type.value="expense";
    form.elements.booking_date.value=today();
    form.elements.category_id.value="";
    populateForm();
    main.querySelector("#transactionDialogTitle").textContent="Neue Buchung";
    main.querySelector("#transactionError").textContent="";
    main.querySelector("#saveDraft").hidden=false;
    main.querySelector("#completeTransaction").textContent="Buchung abschließen";
    dialog.showModal();
  }
  function openEdit(row){
    if(row.status==="cancelled")return;
    editingId=row.id;
    editingStatus=row.status;
    selectedYearId=row.fiscal_year_id;
    form.reset();
    form.elements.transaction_type.value=row.transaction_type;
    form.elements.booking_date.value=row.booking_date;
    form.elements.description.value=row.description;
    form.elements.amount.value=Number(row.amount).toFixed(2);
    populateForm();
    form.elements.account_id.value=row.account_id;
    form.elements.category_id.value=row.category_id||"";
    form.elements.receipt_number.value=row.receipt_number||"";
    form.elements.counterparty.value=row.counterparty||"";
    form.elements.notes.value=row.notes||"";
    main.querySelector("#transactionDialogTitle").textContent=row.status==="draft"?"Entwurf bearbeiten":"Gebuchte Buchung bearbeiten";
    main.querySelector("#transactionError").textContent="";
    main.querySelector("#saveDraft").hidden=row.status!=="draft";
    main.querySelector("#completeTransaction").textContent=row.status==="draft"?"Buchung abschließen":"Änderungen speichern";
    dialog.showModal();
  }
  function render(){
    const year=data.years.find(y=>y.id===selectedYearId)||data.years.find(y=>y.is_default&&y.status==="open")||data.years.find(y=>y.status==="open")||data.years[0];
    selectedYearId=year?.id||null;
    const yearRows=data.transactions.filter(t=>t.fiscal_year_id===selectedYearId);
    const booked=yearRows.filter(t=>t.status==="booked");
    const income=booked.filter(t=>t.transaction_type==="income").reduce((s,t)=>s+Number(t.amount),0);
    const expense=booked.filter(t=>t.transaction_type==="expense").reduce((s,t)=>s+Number(t.amount),0);
    const filtered=yearRows.filter(t=>(activeType==="all"||t.transaction_type===activeType)&&(activeStatus==="all"||t.status===activeStatus)&&(!searchTerm||[t.description,t.counterparty,t.receipt_number].some(v=>String(v||"").toLocaleLowerCase("de").includes(searchTerm))));
    const accounts=new Map(data.accounts.map(a=>[a.id,a.name]));
    const categories=new Map(data.categories.map(c=>[c.id,c.name]));
    content.innerHTML=`<section class="summary-grid booking-metrics">
      <article class="metric-card"><span class="metric-label">Einnahmen</span><strong class="metric-value positive">${euro(income)}</strong><span class="metric-note">Gebuchte Einnahmen im Geschäftsjahr</span></article>
      <article class="metric-card"><span class="metric-label">Ausgaben</span><strong class="metric-value negative">${euro(expense)}</strong><span class="metric-note">Gebuchte Ausgaben im Geschäftsjahr</span></article>
      <article class="metric-card"><span class="metric-label">Überschuss</span><strong class="metric-value">${euro(income-expense)}</strong><span class="metric-note">Einnahmen abzüglich Ausgaben</span></article>
      <article class="metric-card"><span class="metric-label">Offene Vorgänge</span><strong class="metric-value">${yearRows.filter(t=>["draft","pending_approval"].includes(t.status)).length}</strong><span class="metric-note">Entwürfe und Freigaben</span></article>
    </section>
    ${!data.accounts.some(a=>a.is_active)?'<section class="notice-panel" id="bookingMessage"><strong>Es fehlt ein aktives Konto</strong><p>Lege zuerst unter „Konten“ eine Barkasse oder ein Bankkonto an. Danach kannst du Buchungen erfassen.</p><button class="secondary-button" id="goAccounts">Konten öffnen</button></section>':""}
    ${data.requireSecondApproval?'<section class="notice-panel"><strong>Vier-Augen-Freigabe ist aktiviert</strong><p>Abgeschlossene Buchungen werden zunächst zur Freigabe vorgemerkt. Sie verändern den Kontostand erst nach der Freigabe.</p></section>':""}
    <section class="panel"><div class="booking-toolbar"><label>Geschäftsjahr<select id="bookingYear">${data.years.map(y=>`<option value="${y.id}" ${y.id===selectedYearId?"selected":""}>${safe(y.name)}${y.status!=="open"?" · "+safe(y.status):""}</option>`).join("")}</select></label><label>Suchen<input id="bookingSearch" type="search" value="${safe(searchTerm)}" placeholder="Beschreibung, Partner oder Belegnummer"></label><label>Art<select id="bookingType"><option value="all">Alle Arten</option><option value="income" ${activeType==="income"?"selected":""}>Einnahmen</option><option value="expense" ${activeType==="expense"?"selected":""}>Ausgaben</option></select></label><label>Status<select id="bookingStatus"><option value="all">Alle Status</option><option value="draft" ${activeStatus==="draft"?"selected":""}>Entwurf</option><option value="pending_approval" ${activeStatus==="pending_approval"?"selected":""}>Freigabe offen</option><option value="booked" ${activeStatus==="booked"?"selected":""}>Gebucht</option><option value="cancelled" ${activeStatus==="cancelled"?"selected":""}>Storniert</option></select></label></div>
    <div class="panel-heading booking-list-heading"><div><h2>Buchungsliste</h2><p class="muted">${filtered.length} Vorgänge im ausgewählten Geschäftsjahr</p></div></div>
    ${filtered.length?`<div class="table-wrap"><table class="data-table booking-table"><thead><tr><th>Datum</th><th>Beschreibung</th><th>Kategorie</th><th>Konto</th><th>Status</th><th>Betrag</th><th>Aktionen</th></tr></thead><tbody>${filtered.map(t=>`<tr><td>${dateText(t.booking_date)}</td><td><strong>${safe(t.description)}</strong>${t.counterparty?`<small>${safe(t.counterparty)}</small>`:""}${t.receipt_number?`<small>Beleg: ${safe(t.receipt_number)}</small>`:""}</td><td>${safe(categories.get(t.category_id)||"—")}</td><td>${safe(accounts.get(t.account_id)||"—")}</td><td><span class="status-pill ${t.status==="booked"?"": "inactive"}">${statusLabels[t.status]||safe(t.status)}</span></td><td class="balance-cell ${t.transaction_type==="income"?"positive":"negative"}">${t.transaction_type==="income"?"+":"−"} ${euro(t.amount)}</td><td>${year.status==="open"&&t.status!=="cancelled"?`<button class="table-action" data-edit="${t.id}">Bearbeiten</button><button class="table-action danger-action" data-cancel="${t.id}">Löschen</button>`:"—"}</td></tr>`).join("")}</tbody></table></div>`:'<div class="empty-state compact-empty"><strong>Keine passenden Buchungen</strong><p>Für die gewählten Filter wurden keine Buchungen gefunden.</p></div>'}
    </section><p class="dashboard-footer">Nur Buchungen mit dem Status „Gebucht“ fließen in Kontostände und Finanzkennzahlen ein. Nicht stornierte Buchungen können bearbeitet oder nach Bestätigung endgültig gelöscht werden.</p>`;
    content.querySelector("#bookingYear").addEventListener("change",e=>{selectedYearId=e.target.value;render();});
    content.querySelector("#bookingType").addEventListener("change",e=>{activeType=e.target.value;render();});
    content.querySelector("#bookingStatus").addEventListener("change",e=>{activeStatus=e.target.value;render();});
    content.querySelector("#bookingSearch").addEventListener("input",e=>{searchTerm=e.target.value.toLocaleLowerCase("de");const pos=e.target.selectionStart;render();const next=content.querySelector("#bookingSearch");next.focus();next.setSelectionRange(pos,pos);});
    content.querySelectorAll("[data-edit]").forEach(b=>b.addEventListener("click",()=>openEdit(yearRows.find(t=>t.id===b.dataset.edit))));
    content.querySelectorAll("[data-cancel]").forEach(b=>b.addEventListener("click",()=>{
      const row=yearRows.find(t=>t.id===b.dataset.cancel);
      if(!row)return;
      pendingCancel=row;
      main.querySelector("#cancelDraftText").textContent="Die Buchung „"+row.description+"“ wird endgültig gelöscht. Dieser Vorgang kann nicht rückgängig gemacht werden.";
      main.querySelector("#cancelDraftError").textContent="";
      main.querySelector("#cancelDraftDialog").showModal();
    }));
    content.querySelector("#goAccounts")?.addEventListener("click",()=>window.dispatchEvent(new CustomEvent("jff:navigate",{detail:{page:"accounts"}})));
  }
  async function save(status){
    if(!form.reportValidity())return;
    const values=Object.fromEntries(new FormData(form).entries());
    const amount=Number(String(values.amount).replace(",","."));
    const errorEl=main.querySelector("#transactionError");
    const button=status==="draft"?main.querySelector("#saveDraft"):main.querySelector("#completeTransaction");
    if(!values.account_id){errorEl.textContent="Bitte lege zuerst ein aktives Konto an.";return;}
    if(!Number.isFinite(amount)||amount<=0){errorEl.textContent="Bitte gib einen gültigen Betrag größer als 0 ein.";return;}
    if(!values.description.trim()){errorEl.textContent="Bitte gib eine Beschreibung ein.";return;}
    const year=data.years.find(y=>y.id===selectedYearId);
    if(!year||year.status!=="open"){errorEl.textContent="Das ausgewählte Geschäftsjahr ist nicht geöffnet. Wähle ein offenes Geschäftsjahr.";return;}
    if(values.booking_date<year.start_date||values.booking_date>year.end_date){errorEl.textContent="Das Buchungsdatum muss innerhalb des ausgewählten Geschäftsjahres liegen.";return;}
    if(!data.accounts.some(a=>a.id===values.account_id&&a.is_active)){errorEl.textContent="Das ausgewählte Konto ist nicht aktiv. Bitte wähle ein aktives Konto.";return;}
    const finalStatus=editingId&&editingStatus!=="draft"?editingStatus:(status==="draft"?"draft":(data.requireSecondApproval?"pending_approval":"booked"));
    const payload={
      organization_id:authState.organization.id,
      fiscal_year_id:selectedYearId,
      account_id:values.account_id,
      category_id:values.category_id||null,
      receipt_number:values.receipt_number.trim()||null,
      transaction_type:values.transaction_type,
      status:finalStatus,
      booking_date:values.booking_date,
      amount:Math.round(amount*100)/100,
      description:values.description.trim(),
      counterparty:values.counterparty.trim()||null,
      notes:values.notes.trim()||null,
      updated_at:new Date().toISOString()
    };
    if(finalStatus==="booked"){payload.booked_at=new Date().toISOString();}
    button.disabled=true;button.textContent="Wird gespeichert …";errorEl.textContent="";
    let result;
    if(editingId){
      delete payload.organization_id;
      result=await supabase.from("jff_transactions").update(payload).eq("id",editingId).eq("organization_id",authState.organization.id).neq("status","cancelled");
    }else{
      payload.created_by=authState.session.user.id;
      result=await supabase.from("jff_transactions").insert(payload);
    }
    button.disabled=false;button.textContent=status==="draft"?"Als Entwurf speichern":"Buchung abschließen";
    if(result.error){errorEl.textContent=result.error.message;return;}
    dialog.close();
    await refresh();
  }
  async function refresh(){
    content.innerHTML='<section class="panel"><div class="empty-state"><strong>Buchungen werden geladen …</strong></div></section>';
    try{
      data=await loadData(authState.organization.id);
      if(!selectedYearId)selectedYearId=data.years.find(y=>y.is_default&&y.status==="open")?.id||data.years.find(y=>y.status==="open")?.id||data.years[0]?.id||null;
      render();
      if(action==="new"){action=null;openCreate();}
    }catch(error){
      content.innerHTML=`<section class="panel"><div class="empty-state"><strong>Buchungen konnten nicht geladen werden</strong><p>${safe(error.message||"Unbekannter Fehler")}</p><button class="secondary-button" id="retryBookings">Erneut laden</button></div></section>`;
      content.querySelector("#retryBookings")?.addEventListener("click",refresh);
    }
  }

  main.querySelector("#createBooking").addEventListener("click",openCreate);
  main.querySelector("#closeTransaction").addEventListener("click",()=>dialog.close());
  main.querySelector("#cancelTransaction").addEventListener("click",()=>dialog.close());
  form.elements.transaction_type.addEventListener("change",populateForm);
  main.querySelector("#saveDraft").addEventListener("click",event=>{event.preventDefault();save("draft");});
  main.querySelector("#completeTransaction").addEventListener("click",()=>save("complete"));
  form.addEventListener("submit",event=>{event.preventDefault();save("draft");});
  main.querySelector("#confirmCancelDraft").addEventListener("click",async event=>{
    event.preventDefault();
    if(!pendingCancel)return;
    const button=event.currentTarget;
    button.disabled=true;button.textContent="Wird gelöscht …";
    const {error}=await supabase.from("jff_transactions").delete().eq("id",pendingCancel.id).eq("organization_id",authState.organization.id).neq("status","cancelled");
    button.disabled=false;button.textContent="Endgültig löschen";
    if(error){main.querySelector("#cancelDraftError").textContent=error.message;return;}
    pendingCancel=null;
    main.querySelector("#cancelDraftDialog").close();
    await refresh();
  });
  await refresh();
}
