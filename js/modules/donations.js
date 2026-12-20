import { supabase } from "../auth.js";

const euro = value => new Intl.NumberFormat("de-DE",{style:"currency",currency:"EUR"}).format(Number(value||0));
const safe = value => String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const dateText = value => value ? new Intl.DateTimeFormat("de-DE").format(new Date(value+"T00:00:00")) : "—";
const today = () => {
  const d=new Date();
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
};
const typeLabel = type => type==="money"?"Geldspende":"Sachspende";
const statusLabel = status => status==="booked"?"Gebucht":status==="draft"?"Entwurf":status==="pending_approval"?"Freigabe offen":status==="cancelled"?"Storniert":status||"—";

export async function renderDonations(main,authState){
  const orgId=authState.organization.id;
  const userId=authState.session.user.id;
  main.innerHTML=`
    <div class="page-heading"><div><p class="eyebrow">SPENDENVERWALTUNG</p><h1>Spenden</h1><p class="muted">Geld- und Sachspenden dokumentieren, Buchungen zuordnen und Jahreslisten erstellen.</p></div><button class="primary-button" id="createDonation">＋ Spende erfassen</button></div>
    <div id="donationContent"><section class="panel"><div class="empty-state"><strong>Spenden werden geladen …</strong></div></section></div>
    <p class="dashboard-footer">Eine Spende wird erst dann als Einnahme im Kassenbuch berücksichtigt, wenn eine tatsächliche Einnahmenbuchung zugeordnet ist. Die Spendenliste selbst verändert keine Kontostände.</p>
    <dialog id="donationDialog" class="modal transaction-modal"><form id="donationForm">
      <div class="modal-head"><div><p class="eyebrow">SPENDENVERWALTUNG</p><h2 id="donationDialogTitle">Spende erfassen</h2></div><button type="button" class="icon-button" id="closeDonation" aria-label="Schließen">×</button></div>
      <div class="form-grid"><label>Spendenart<select name="donation_type" id="donationType" required><option value="money">Geldspende</option><option value="in_kind">Sachspende</option></select></label><label>Spendendatum<input name="donation_date" type="date" value="${today()}" required></label></div>
      <label class="donation-anonymous"><input type="checkbox" name="is_anonymous" id="donationAnonymous"> Spende anonym erfassen</label>
      <label id="donorNameLabel">Spender / Spenderin<input name="donor_name" id="donorName" maxlength="180" placeholder="Name oder Organisation"></label>
      <label id="donationAmountLabel">Betrag (€)<input name="amount" id="donationAmount" type="number" min="0.01" max="999999999999" step="0.01" inputmode="decimal" placeholder="0,00"></label>
      <label id="donationInKindLabel" hidden>Beschreibung der Sachspende<textarea name="in_kind_description" id="donationInKind" rows="2" maxlength="1500" placeholder="z. B. 20 Warnwesten, Getränke oder Verpflegung"></textarea></label>
      <label>Verwendungszweck (optional)<input name="purpose" maxlength="500" placeholder="z. B. Unterstützung der Jugendfeuerwehr"></label>
      <label>Zuordnung zur Einnahmenbuchung (optional)<select name="transaction_id" id="donationTransaction"><option value="">Keine Buchung zugeordnet</option></select></label>
      <label>Spendenbestätigung / Nachweis (optional)<select name="confirmation_document_id" id="donationDocument"><option value="">Kein Dokument zugeordnet</option></select></label>
      <p class="muted donation-form-hint">Hier können bereits vorhandene Buchungen und Belege zugeordnet werden. Eine steuerlich anerkannte Zuwendungsbestätigung wird durch dieses Modul nicht erstellt.</p>
      <p class="form-error" id="donationError" role="alert"></p>
      <div class="modal-actions"><button type="button" class="secondary-button" id="cancelDonation">Abbrechen</button><button type="submit" class="primary-button" id="saveDonation">Spende speichern</button></div>
    </form></dialog>
    <dialog id="donationDeleteDialog" class="modal confirm-modal"><form method="dialog"><div class="modal-head"><div><p class="eyebrow">SPENDENVERWALTUNG</p><h2>Spende löschen?</h2></div><button class="icon-button" aria-label="Schließen">×</button></div><p class="muted" id="donationDeleteText"></p><p class="form-error" id="donationDeleteError" role="alert"></p><div class="modal-actions"><button class="secondary-button" value="cancel">Abbrechen</button><button class="primary-button" id="confirmDonationDelete" value="confirm">Spende löschen</button></div></form></dialog>
    <div class="donation-print-area" id="donationPrintArea"></div>
    <footer>JF Finanzen <span>•</span> Spendenverwaltung</footer>`;
  const content=main.querySelector("#donationContent");
  const dialog=main.querySelector("#donationDialog");
  const form=main.querySelector("#donationForm");
  const typeSelect=form.elements.donation_type;
  const anonymous=form.elements.is_anonymous;
  const donorInput=form.elements.donor_name;
  const amountInput=form.elements.amount;
  const inKindInput=form.elements.in_kind_description;
  const transactionSelect=form.elements.transaction_id;
  const documentSelect=form.elements.confirmation_document_id;
  const errorEl=main.querySelector("#donationError");
  const deleteDialog=main.querySelector("#donationDeleteDialog");
  const printArea=main.querySelector("#donationPrintArea");
  let data={years:[],donations:[],transactions:[],documents:[]};
  let selectedYearId=null;
  let searchTerm="";
  let activeType="all";
  let editingId=null;
  let pendingDelete=null;

  function updateTypeFields(){
    const money=typeSelect.value==="money";
    main.querySelector("#donationAmountLabel").hidden=!money;
    main.querySelector("#donationInKindLabel").hidden=money;
    amountInput.required=money;
    inKindInput.required=!money;
    if(!money)transactionSelect.value="";
  }
  function updateAnonymous(){
    donorInput.disabled=anonymous.checked;
    donorInput.required=!anonymous.checked;
    if(anonymous.checked)donorInput.value="";
  }
  function populateSelects(){
    const incomeTransactions=data.transactions.filter(t=>t.transaction_type==="income"&&t.status!=="cancelled");
    transactionSelect.innerHTML='<option value="">Keine Buchung zugeordnet</option>'+incomeTransactions.map(t=>`<option value="${t.id}">${safe(t.booking_date)} · ${safe(t.description)} · ${euro(t.amount)} · ${statusLabel(t.status)}</option>`).join("");
    documentSelect.innerHTML='<option value="">Kein Dokument zugeordnet</option>'+data.documents.map(d=>`<option value="${d.id}">${safe(d.file_name)}${d.description?" · "+safe(d.description):""}</option>`).join("");
  }
  function openCreate(){
    editingId=null;form.reset();typeSelect.value="money";form.elements.donation_date.value=today();
    populateSelects();updateTypeFields();updateAnonymous();
    main.querySelector("#donationDialogTitle").textContent="Spende erfassen";
    main.querySelector("#saveDonation").textContent="Spende speichern";
    errorEl.textContent="";dialog.showModal();
  }
  function openEdit(row){
    editingId=row.id;form.reset();
    typeSelect.value=row.donation_type;form.elements.donation_date.value=row.donation_date;
    anonymous.checked=row.is_anonymous;donorInput.value=row.donor_name||"";
    amountInput.value=row.amount==null?"":Number(row.amount).toFixed(2);
    inKindInput.value=row.in_kind_description||"";
    form.elements.purpose.value=row.purpose||"";
    populateSelects();transactionSelect.value=row.transaction_id||"";
    documentSelect.value=row.confirmation_document_id||"";
    updateTypeFields();updateAnonymous();
    main.querySelector("#donationDialogTitle").textContent="Spende bearbeiten";
    main.querySelector("#saveDonation").textContent="Änderungen speichern";
    errorEl.textContent="";dialog.showModal();
  }
  function currentYear(){
    return data.years.find(y=>y.id===selectedYearId)||data.years.find(y=>y.is_default&&y.status==="open")||data.years.find(y=>y.status==="open")||data.years[0];
  }
  function yearDonations(){
    const year=currentYear();
    return year?data.donations.filter(d=>d.donation_date>=year.start_date&&d.donation_date<=year.end_date):[];
  }
  function render(){
    const year=currentYear();selectedYearId=year?.id||null;
    const rows=yearDonations();
    const filtered=rows.filter(d=>(activeType==="all"||d.donation_type===activeType)&&(!searchTerm||[d.donor_name,d.purpose,d.in_kind_description].some(v=>String(v||"").toLocaleLowerCase("de").includes(searchTerm))));
    const money=rows.filter(d=>d.donation_type==="money");
    const total=money.reduce((sum,d)=>sum+Number(d.amount||0),0);
    const linked=money.filter(d=>d.transaction_id).length;
    const inKind=rows.filter(d=>d.donation_type==="in_kind").length;
    const txMap=new Map(data.transactions.map(t=>[t.id,t]));
    const docMap=new Map(data.documents.map(d=>[d.id,d]));
    content.innerHTML=`
      <section class="summary-grid donation-metrics">
        <article class="metric-card"><span class="metric-label">Erfasste Geldspenden</span><strong class="metric-value positive">${euro(total)}</strong><span class="metric-note">${money.length} Geldspenden im Geschäftsjahr</span></article>
        <article class="metric-card"><span class="metric-label">Sachspenden</span><strong class="metric-value">${inKind}</strong><span class="metric-note">Dokumentierte Sachspenden</span></article>
        <article class="metric-card"><span class="metric-label">Buchungen zugeordnet</span><strong class="metric-value">${linked} / ${money.length}</strong><span class="metric-note">Geldspenden mit Kassenbucheintrag</span></article>
      </section>
      <section class="panel">
        <div class="donation-toolbar">
          <label>Geschäftsjahr<select id="donationYear">${data.years.map(y=>`<option value="${y.id}" ${y.id===selectedYearId?"selected":""}>${safe(y.name)}</option>`).join("")}</select></label>
          <label>Spendenart<select id="donationTypeFilter"><option value="all">Alle Spenden</option><option value="money" ${activeType==="money"?"selected":""}>Geldspenden</option><option value="in_kind" ${activeType==="in_kind"?"selected":""}>Sachspenden</option></select></label>
          <label>Suchen<input id="donationSearch" type="search" value="${safe(searchTerm)}" placeholder="Spender oder Verwendungszweck"></label>
          <button class="secondary-button" id="printDonations">PDF / Drucken</button>
        </div>
        <div class="panel-heading donation-list-heading"><div><h2>Spendenliste</h2><p class="muted">${filtered.length} Einträge · ${year?safe(year.name):"Kein Geschäftsjahr"}</p></div></div>
        ${filtered.length?`<div class="table-wrap"><table class="data-table donation-table"><thead><tr><th>Datum</th><th>Art</th><th>Spender</th><th>Verwendungszweck / Beschreibung</th><th>Betrag</th><th>Buchung / Nachweis</th><th>Aktionen</th></tr></thead><tbody>${filtered.map(d=>{
          const tx=txMap.get(d.transaction_id),doc=docMap.get(d.confirmation_document_id);
          return `<tr><td>${dateText(d.donation_date)}</td><td>${typeLabel(d.donation_type)}</td><td>${d.is_anonymous?"Anonym":safe(d.donor_name||"—")}</td><td>${safe(d.purpose||d.in_kind_description||"—")}${d.donation_type==="in_kind"&&d.purpose&&d.in_kind_description?"<small>"+safe(d.in_kind_description)+"</small>":""}</td><td class="balance-cell">${d.donation_type==="money"?euro(d.amount):"—"}</td><td>${tx?`<small>${safe(tx.description)}</small><small>${statusLabel(tx.status)}</small>`:'<small class="muted">Keine Buchung</small>'}${doc?`<small>Nachweis: ${safe(doc.file_name)}</small>`:""}</td><td><button class="table-action" data-edit-donation="${d.id}">Bearbeiten</button><button class="table-action danger-action" data-delete-donation="${d.id}">Löschen</button></td></tr>`;
        }).join("")}</tbody></table></div>`:'<div class="empty-state compact-empty"><strong>Keine Spenden in diesem Geschäftsjahr</strong><p>Erfasse eine Geld- oder Sachspende, um die Liste aufzubauen.</p></div>'}
      </section>
      <p class="dashboard-footer">Die Summe oben zeigt die dokumentierten Geldspenden. Für den Kontostand und die Einnahmen-Auswertung zählt ausschließlich die verknüpfte, gebuchte Einnahmenbuchung.</p>`;
    content.querySelector("#donationYear").addEventListener("change",e=>{selectedYearId=e.target.value;render();});
    content.querySelector("#donationTypeFilter").addEventListener("change",e=>{activeType=e.target.value;render();});
    content.querySelector("#donationSearch").addEventListener("input",e=>{searchTerm=e.target.value.trim().toLocaleLowerCase("de");const pos=e.target.selectionStart;render();const next=content.querySelector("#donationSearch");next.focus();next.setSelectionRange(pos,pos);});
    content.querySelectorAll("[data-edit-donation]").forEach(b=>b.addEventListener("click",()=>{const row=data.donations.find(d=>d.id===b.dataset.editDonation);if(row)openEdit(row);}));
    content.querySelectorAll("[data-delete-donation]").forEach(b=>b.addEventListener("click",()=>{
      pendingDelete=data.donations.find(d=>d.id===b.dataset.deleteDonation)||null;if(!pendingDelete)return;
      main.querySelector("#donationDeleteText").textContent="Der Eintrag vom "+dateText(pendingDelete.donation_date)+" wird dauerhaft gelöscht. Eine verknüpfte Kassenbuchung wird nicht gelöscht.";
      main.querySelector("#donationDeleteError").textContent="";deleteDialog.showModal();
    }));
    content.querySelector("#printDonations").addEventListener("click",()=>printYear(year,filtered));
  }
  function printYear(year,rows){
    if(!year)return;
    const money=rows.filter(d=>d.donation_type==="money");
    const total=money.reduce((sum,d)=>sum+Number(d.amount||0),0);
    printArea.innerHTML=`<h1>Spendenliste – ${safe(authState.organization.name||"Jugendfeuerwehr")}</h1><p><strong>Geschäftsjahr:</strong> ${safe(year.name)}</p><p><strong>Zeitraum:</strong> ${dateText(year.start_date)} bis ${dateText(year.end_date)}</p><table><thead><tr><th>Datum</th><th>Art</th><th>Spender</th><th>Verwendungszweck / Sachspende</th><th>Betrag</th></tr></thead><tbody>${rows.map(d=>`<tr><td>${dateText(d.donation_date)}</td><td>${typeLabel(d.donation_type)}</td><td>${d.is_anonymous?"Anonym":safe(d.donor_name||"—")}</td><td>${safe([d.purpose,d.in_kind_description].filter(Boolean).join(" – ")||"—")}</td><td>${d.donation_type==="money"?euro(d.amount):"—"}</td></tr>`).join("")}</tbody></table><p><strong>Geldspenden gesamt:</strong> ${euro(total)}</p><p><strong>Sachspenden:</strong> ${rows.filter(d=>d.donation_type==="in_kind").length}</p><p class="print-note">Diese Liste ist eine interne Dokumentation und keine steuerlich anerkannte Zuwendungsbestätigung.</p>`;
    window.print();
  }
  async function load(){
    const [yearsResult,donationsResult,transactionsResult,documentsResult]=await Promise.all([
      supabase.from("jff_fiscal_years").select("id,name,start_date,end_date,status,is_default").eq("organization_id",orgId).order("start_date",{ascending:false}),
      supabase.from("jff_donations").select("id,donation_date,donor_name,is_anonymous,donation_type,amount,in_kind_description,purpose,transaction_id,confirmation_document_id,created_at").eq("organization_id",orgId).order("donation_date",{ascending:false}).order("created_at",{ascending:false}),
      supabase.from("jff_transactions").select("id,booking_date,description,amount,transaction_type,status").eq("organization_id",orgId).eq("transaction_type","income").order("booking_date",{ascending:false}).limit(500),
      supabase.from("jff_documents").select("id,file_name,description").eq("organization_id",orgId).order("uploaded_at",{ascending:false}).limit(500)
    ]);
    for(const result of [yearsResult,donationsResult,transactionsResult,documentsResult])if(result.error)throw result.error;
    let years=yearsResult.data||[];
    if(!years.length){
      const year=new Date().getFullYear();
      const created=await supabase.from("jff_fiscal_years").insert({organization_id:orgId,name:"Kalenderjahr "+year,start_date:year+"-01-01",end_date:year+"-12-31",status:"open",is_default:true}).select("id,name,start_date,end_date,status,is_default").single();
      if(created.error)throw created.error;
      years=[created.data];
    }
    data={years,donations:donationsResult.data||[],transactions:transactionsResult.data||[],documents:documentsResult.data||[]};
    populateSelects();
    if(!selectedYearId)selectedYearId=data.years.find(y=>y.is_default&&y.status==="open")?.id||data.years.find(y=>y.status==="open")?.id||data.years[0]?.id||null;
    render();
  }
  async function save(){
    if(!form.reportValidity())return;
    const values=Object.fromEntries(new FormData(form).entries());
    const money=values.donation_type==="money";
    const anonymous=anonymousCheckbox();
    const donor=anonymous?"":String(values.donor_name||"").trim();
    const amount=money?Number(String(values.amount||"").replace(",", ".")):null;
    if(!anonymous&&!donor){errorEl.textContent="Bitte gib den Spendernamen ein oder aktiviere „anonym“.";return;}
    if(money&&(!Number.isFinite(amount)||amount<=0)){errorEl.textContent="Bitte gib einen gültigen Betrag größer als 0 ein.";return;}
    if(!money&&!String(values.in_kind_description||"").trim()){errorEl.textContent="Bitte beschreibe die Sachspende.";return;}
    const year=currentYear();
    if(!year||values.donation_date<year.start_date||values.donation_date>year.end_date){errorEl.textContent="Das Spendendatum muss innerhalb des ausgewählten Geschäftsjahres liegen.";return;}
    if(year.status!=="open"){errorEl.textContent="Das ausgewählte Geschäftsjahr ist abgeschlossen. Spenden können darin nicht mehr geändert oder neu erfasst werden.";return;}
    const linked=money?data.transactions.find(t=>t.id===values.transaction_id):null;
    if(values.transaction_id&&!linked){errorEl.textContent="Die ausgewählte Buchung ist keine gültige Einnahmenbuchung.";return;}
    const payload={
      organization_id:orgId,
      donation_date:values.donation_date,
      donor_name:donor||null,
      is_anonymous:anonymous,
      donation_type:values.donation_type,
      amount,
      in_kind_description:money?null:String(values.in_kind_description||"").trim()||null,
      purpose:String(values.purpose||"").trim()||null,
      transaction_id:linked?.id||null,
      confirmation_document_id:values.confirmation_document_id||null,
      created_by:userId
    };
    const button=main.querySelector("#saveDonation");button.disabled=true;button.textContent="Wird gespeichert …";errorEl.textContent="";
    let result;
    if(editingId){
      delete payload.organization_id;delete payload.created_by;
      result=await supabase.from("jff_donations").update(payload).eq("id",editingId).eq("organization_id",orgId);
    }else result=await supabase.from("jff_donations").insert(payload);
    button.disabled=false;button.textContent=editingId?"Änderungen speichern":"Spende speichern";
    if(result.error){errorEl.textContent="Speichern fehlgeschlagen: "+result.error.message;return;}
    dialog.close();await load();
  }
  function anonymousCheckbox(){return anonymous.checked;}
  main.querySelector("#createDonation").addEventListener("click",openCreate);
  main.querySelector("#closeDonation").addEventListener("click",()=>dialog.close());
  main.querySelector("#cancelDonation").addEventListener("click",()=>dialog.close());
  typeSelect.addEventListener("change",updateTypeFields);
  anonymous.addEventListener("change",updateAnonymous);
  form.addEventListener("submit",event=>{event.preventDefault();save();});
  main.querySelector("#confirmDonationDelete").addEventListener("click",async event=>{
    event.preventDefault();if(!pendingDelete)return;
    const button=event.currentTarget;button.disabled=true;button.textContent="Wird gelöscht …";
    const result=await supabase.from("jff_donations").delete().eq("id",pendingDelete.id).eq("organization_id",orgId);
    button.disabled=false;button.textContent="Spende löschen";
    if(result.error){main.querySelector("#donationDeleteError").textContent=result.error.message;return;}
    pendingDelete=null;deleteDialog.close();await load();
  });
  try{await load();}
  catch(error){
    content.innerHTML=`<section class="panel"><div class="empty-state"><strong>Spenden konnten nicht geladen werden</strong><p>${safe(error.message||"Unbekannter Fehler")}</p><button class="secondary-button" id="retryDonations">Erneut laden</button></div></section>`;
    content.querySelector("#retryDonations")?.addEventListener("click",()=>load().catch(err=>{content.innerHTML=`<p class="form-error">${safe(err.message)}</p>`;}));
  }
}
