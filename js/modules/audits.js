import { supabase } from "../auth.js";

const BUCKET = "jf-finance-documents";
const euro = value => new Intl.NumberFormat("de-DE",{style:"currency",currency:"EUR"}).format(Number(value||0));
const safe = value => String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const dateText = value => value ? new Intl.DateTimeFormat("de-DE").format(new Date(value+"T00:00:00")) : "—";
const today = () => {
  const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
};
const statusText = audit => audit.confirmed_at ? "Bestätigt" : "Entwurf";
const accountType = {cash:"Barkasse",bank:"Bankkonto",savings:"Sparkonto",other:"Sonstiges"};

export async function renderAudits(main,authState){
  const orgId=authState.organization.id;
  const userId=authState.session.user.id;
  main.innerHTML=`
    <div class="page-heading"><div><p class="eyebrow">KASSENPRÜFUNG</p><h1>Kassenprüfung</h1><p class="muted">Prüfzeiträume, Kassenbestände, Buchungen und Belege nachvollziehbar kontrollieren.</p></div><button class="primary-button" id="newAudit">＋ Neue Prüfung</button></div>
    <div id="auditContent"><section class="panel"><div class="empty-state"><strong>Kassenprüfungen werden geladen …</strong></div></section></div>
    <div class="audit-print-area" id="auditPrintArea"></div>
    <dialog id="auditDialog" class="modal transaction-modal"><form id="auditForm">
      <div class="modal-head"><div><p class="eyebrow">KASSENPRÜFUNG</p><h2 id="auditDialogTitle">Neue Kassenprüfung</h2></div><button type="button" class="icon-button" id="closeAudit">×</button></div>
      <label>Zu prüfendes Konto<select name="account_id" id="auditAccount"><option value="">Alle Konten zusammen</option></select></label>
      <div class="form-grid"><label>Prüfzeitraum von<input type="date" name="period_start" required></label><label>Prüfzeitraum bis<input type="date" name="period_end" required></label></div>
      <label>Kassenprüfer (je Name eine Zeile)<textarea name="auditor_names" rows="2" required maxlength="1000" placeholder="Vorname Nachname"></textarea></label>
      <div class="form-grid"><label>Gebuchter Soll-Bestand (€)<input id="auditBookBalance" type="text" readonly></label><label>Gezählter / bestätigter Ist-Bestand (€)<input type="number" name="counted_balance" min="-999999999999" max="999999999999" step="0.01" required placeholder="0,00"></label></div>
      <p class="muted audit-balance-hint" id="auditBalanceHint">Der Soll-Bestand wird aus Anfangsbestand, gebuchten Buchungen und Umbuchungen zum Ende des Prüfzeitraums berechnet.</p>
      <label>Beanstandungen / Abweichungen<textarea name="findings" rows="3" maxlength="5000" placeholder="Festgestellte Mängel oder Abweichungen"></textarea></label>
      <label>Bemerkungen<textarea name="comments" rows="2" maxlength="3000" placeholder="Weitere Hinweise zur Prüfung"></textarea></label>
      <label>Empfehlungen<textarea name="recommendations" rows="2" maxlength="3000" placeholder="Empfehlungen der Kassenprüfer"></textarea></label>
      <p class="form-error" id="auditError" role="alert"></p>
      <div class="modal-actions"><button type="button" class="secondary-button" id="cancelAudit">Abbrechen</button><button type="submit" class="primary-button" id="saveAudit">Prüfung speichern</button></div>
    </form></dialog>
    <dialog id="auditConfirmDialog" class="modal confirm-modal"><form method="dialog"><div class="modal-head"><div><p class="eyebrow">DIGITALE BESTÄTIGUNG</p><h2>Prüfung abschließen?</h2></div><button class="icon-button" aria-label="Schließen">×</button></div><p class="muted">Mit der Bestätigung wird das Prüfprotokoll mit Datum und deinem angemeldeten Benutzerkonto signiert. Danach ist die Prüfung dauerhaft schreibgeschützt.</p><label class="audit-confirm-check"><input type="checkbox" id="auditConfirmCheck"> Ich bestätige, dass die Angaben geprüft wurden und das Prüfprotokoll abgeschlossen werden kann.</label><p class="form-error" id="auditConfirmError" role="alert"></p><div class="modal-actions"><button class="secondary-button" value="cancel">Zurück</button><button class="primary-button" id="confirmAudit" value="confirm" disabled>Verbindlich bestätigen</button></div></form></dialog>
    <dialog id="auditDeleteDialog" class="modal confirm-modal"><form method="dialog"><div class="modal-head"><div><p class="eyebrow">KASSENPRÜFUNG</p><h2>Entwurf löschen?</h2></div><button class="icon-button" aria-label="Schließen">×</button></div><p class="muted" id="auditDeleteText"></p><p class="form-error" id="auditDeleteError" role="alert"></p><div class="modal-actions"><button class="secondary-button" value="cancel">Abbrechen</button><button class="primary-button" id="deleteAudit" value="confirm">Entwurf löschen</button></div></form></dialog>
    <footer>JF Finanzen <span>•</span> Kassenprüfung</footer>`;
  const content=main.querySelector("#auditContent");
  const form=main.querySelector("#auditForm");
  const dialog=main.querySelector("#auditDialog");
  const confirmDialog=main.querySelector("#auditConfirmDialog");
  const deleteDialog=main.querySelector("#auditDeleteDialog");
  const printArea=main.querySelector("#auditPrintArea");
  let data={accounts:[],years:[],audits:[],transactions:[],transfers:[],documents:[]};
  let editingId=null;
  let activeAudit=null;
  let pendingDelete=null;
  let selectedAuditId=null;
  let searchTerm="";

  function accountOptions(selected=""){
    return '<option value="">Alle Konten zusammen</option>'+data.accounts.map(a=>`<option value="${a.id}" ${a.id===selected?"selected":""}>${safe(a.name)} · ${accountType[a.account_type]||"Konto"}</option>`).join("");
  }
  function calculateSnapshot(accountId,start,end){
    const accounts=accountId?data.accounts.filter(a=>a.id===accountId):data.accounts;
    const relevantAccounts=new Map(accounts.map(a=>[a.id,a]));
    const relevantTransactions=data.transactions.filter(t=>relevantAccounts.has(t.account_id)&&t.booking_date>=start&&t.booking_date<=end);
    const income=relevantTransactions.filter(t=>t.transaction_type==="income").reduce((s,t)=>s+Number(t.amount),0);
    const expenses=relevantTransactions.filter(t=>t.transaction_type==="expense").reduce((s,t)=>s+Number(t.amount),0);
    const balances=new Map(accounts.map(a=>[a.id,a.opening_balance_date<=end?Number(a.opening_balance||0):null]));
    for(const t of data.transactions){
      const a=relevantAccounts.get(t.account_id);
      if(!a||t.booking_date<a.opening_balance_date||t.booking_date>end)continue;
      const base=balances.get(a.id);if(base===null)continue;
      balances.set(a.id,base+(t.transaction_type==="income"?1:-1)*Number(t.amount));
    }
    for(const transfer of data.transfers){
      for(const [id,sign] of [[transfer.from_account_id,-1],[transfer.to_account_id,1]]){
        const a=relevantAccounts.get(id);
        if(!a||transfer.transfer_date<a.opening_balance_date||transfer.transfer_date>end)continue;
        const base=balances.get(id);if(base===null)continue;
        balances.set(id,base+sign*Number(transfer.amount));
      }
    }
    const balance=[...balances.values()].reduce((s,v)=>s+(v===null?0:v),0);
    const transactionIds=new Set(relevantTransactions.map(t=>t.id));
    const documents=data.documents.filter(d=>transactionIds.has(d.transaction_id));
    const documentedIds=new Set(documents.map(d=>d.transaction_id));
    const unreceipted=relevantTransactions.filter(t=>!documentedIds.has(t.id)&&!t.receipt_number);
    return {bookBalance:balance,income,expenses,transactions:relevantTransactions,transactionCount:relevantTransactions.length,receiptCount:documents.length,unreceiptedCount:unreceipted.length,unreceipted};
  }
  async function load(){
    const [accounts,years,audits,transactions,transfers,documents]=await Promise.all([
      supabase.from("jff_accounts").select("id,name,account_type,opening_balance,opening_balance_date,is_active").eq("organization_id",orgId).order("name"),
      supabase.from("jff_fiscal_years").select("id,name,start_date,end_date,status,is_default").eq("organization_id",orgId).order("start_date",{ascending:false}),
      supabase.from("jff_audits").select("id,account_id,account_name_snapshot,period_start,period_end,auditor_names,book_balance,counted_balance,difference_amount,income_total,expense_total,transaction_count,receipt_count,unreceipted_count,transaction_snapshot,findings,comments,recommendations,confirmed_at,confirmed_by,created_at").eq("organization_id",orgId).order("created_at",{ascending:false}),
      supabase.from("jff_transactions").select("id,account_id,transaction_type,status,booking_date,amount,description,receipt_number").eq("organization_id",orgId).eq("status","booked").order("booking_date"),
      supabase.from("jff_transfers").select("from_account_id,to_account_id,amount,transfer_date").eq("organization_id",orgId).order("transfer_date"),
      supabase.from("jff_documents").select("id,transaction_id,file_name,storage_path,description").eq("organization_id",orgId)
    ]);
    for(const result of [accounts,years,audits,transactions,transfers,documents])if(result.error)throw result.error;
    data={accounts:accounts.data||[],years:years.data||[],audits:audits.data||[],transactions:transactions.data||[],transfers:transfers.data||[],documents:documents.data||[]};
    main.querySelector("#auditAccount").innerHTML=accountOptions();
    renderList();
  }
  function renderList(){
    const filtered=data.audits.filter(a=>!searchTerm||[a.account_name_snapshot,(a.auditor_names||[]).join(" "),a.findings,a.comments].some(v=>String(v||"").toLocaleLowerCase("de").includes(searchTerm)));
    const confirmed=data.audits.filter(a=>a.confirmed_at).length;
    const drafts=data.audits.length-confirmed;
    content.innerHTML=`
      <section class="summary-grid audit-metrics">
        <article class="metric-card"><span class="metric-label">Prüfungen insgesamt</span><strong class="metric-value">${data.audits.length}</strong><span class="metric-note">Alle dokumentierten Prüfungen</span></article>
        <article class="metric-card"><span class="metric-label">Abgeschlossen</span><strong class="metric-value positive">${confirmed}</strong><span class="metric-note">Digital bestätigt und gesperrt</span></article>
        <article class="metric-card"><span class="metric-label">Offene Entwürfe</span><strong class="metric-value">${drafts}</strong><span class="metric-note">Noch nicht bestätigt</span></article>
      </section>
      <section class="panel">
        <div class="audit-list-toolbar"><div><h2>Prüfungsarchiv</h2><p class="muted">Entwürfe und abgeschlossene Kassenprüfungen</p></div><label>Suchen<input id="auditSearch" type="search" value="${safe(searchTerm)}" placeholder="Konto oder Kassenprüfer"></label></div>
        ${filtered.length?`<div class="table-wrap"><table class="data-table audit-table"><thead><tr><th>Prüfzeitraum</th><th>Konto</th><th>Kassenprüfer</th><th>Soll-Bestand</th><th>Ist-Bestand</th><th>Abweichung</th><th>Status</th><th>Aktionen</th></tr></thead><tbody>${filtered.map(a=>`<tr><td>${dateText(a.period_start)} – ${dateText(a.period_end)}</td><td>${safe(a.account_name_snapshot||"Alle Konten")}</td><td>${safe((a.auditor_names||[]).join(", ")||"—")}</td><td class="balance-cell">${euro(a.book_balance)}</td><td class="balance-cell">${a.counted_balance==null?"—":euro(a.counted_balance)}</td><td class="balance-cell ${Math.abs(Number(a.difference_amount||0))>0.009?"negative":""}">${a.difference_amount==null?"—":euro(a.difference_amount)}</td><td><span class="status-pill ${a.confirmed_at?"":"inactive"}">${statusText(a)}</span></td><td><button class="table-action" data-open-audit="${a.id}">Öffnen</button>${a.confirmed_at?"":`<button class="table-action danger-action" data-delete-audit="${a.id}">Löschen</button>`}</td></tr>`).join("")}</tbody></table></div>`:'<div class="empty-state compact-empty"><strong>Noch keine Kassenprüfung vorhanden</strong><p>Lege eine neue Prüfung an, um mit der Dokumentation zu beginnen.</p><button class="secondary-button" id="emptyNewAudit">Erste Prüfung anlegen</button></div>'}
      </section>
      <p class="dashboard-footer">Es werden nur gebuchte Einnahmen und Ausgaben berücksichtigt. Entwürfe und noch nicht freigegebene Buchungen fließen nicht in den Soll-Bestand ein.</p>`;
    content.querySelector("#emptyNewAudit")?.addEventListener("click",openCreate);
    content.querySelector("#auditSearch").addEventListener("input",e=>{searchTerm=e.target.value.trim().toLocaleLowerCase("de");const p=e.target.selectionStart;renderList();const input=content.querySelector("#auditSearch");input.focus();input.setSelectionRange(p,p);});
    content.querySelectorAll("[data-open-audit]").forEach(b=>b.addEventListener("click",()=>showDetail(b.dataset.openAudit)));
    content.querySelectorAll("[data-delete-audit]").forEach(b=>b.addEventListener("click",()=>{
      pendingDelete=data.audits.find(a=>a.id===b.dataset.deleteAudit)||null;if(!pendingDelete)return;
      main.querySelector("#auditDeleteText").textContent="Der nicht bestätigte Prüfungsentwurf für "+(pendingDelete.account_name_snapshot||"alle Konten")+" wird dauerhaft gelöscht.";
      main.querySelector("#auditDeleteError").textContent="";deleteDialog.showModal();
    }));
  }
  function openCreate(){
    editingId=null;form.reset();
    const year=data.years.find(y=>y.status==="open"&&y.is_default)||data.years.find(y=>y.status==="open")||data.years[0];
    form.elements.period_start.value=year?.start_date||today();
    form.elements.period_end.value=year?.end_date||today();
    form.elements.account_id.innerHTML=accountOptions();
    form.elements.auditor_names.value="";
    form.elements.counted_balance.value="";
    main.querySelector("#auditBookBalance").value="";
    main.querySelector("#auditBalanceHint").textContent="Der Soll-Bestand wird beim Speichern anhand der gebuchten Buchungen und Umbuchungen berechnet.";
    main.querySelector("#auditDialogTitle").textContent="Neue Kassenprüfung";
    main.querySelector("#saveAudit").textContent="Prüfung speichern";
    main.querySelector("#auditError").textContent="";
    dialog.showModal();
    previewBalance();
    form.elements.account_id.addEventListener("change",previewBalance,{once:true});
    form.elements.period_end.addEventListener("change",previewBalance,{once:true});
  }
  function previewBalance(){
    const start=form.elements.period_start.value,end=form.elements.period_end.value;
    if(!start||!end||end<start)return;
    const snapshot=calculateSnapshot(form.elements.account_id.value||null,start,end);
    main.querySelector("#auditBookBalance").value=euro(snapshot.bookBalance);
    main.querySelector("#auditBalanceHint").textContent=`${snapshot.transactionCount} gebuchte Buchungen · Einnahmen ${euro(snapshot.income)} · Ausgaben ${euro(snapshot.expenses)} · ${snapshot.unreceiptedCount} Buchungen ohne zugeordneten Beleg oder Belegnummer.`;
  }
  form.elements.account_id.addEventListener("change",previewBalance);
  form.elements.period_start.addEventListener("change",previewBalance);
  form.elements.period_end.addEventListener("change",previewBalance);

  async function saveDraft(event){
    event.preventDefault();
    if(!form.reportValidity())return;
    const values=Object.fromEntries(new FormData(form).entries());
    const names=String(values.auditor_names||"").split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
    if(!names.length){main.querySelector("#auditError").textContent="Bitte mindestens einen Kassenprüfer eintragen.";return;}
    if(values.period_end<values.period_start){main.querySelector("#auditError").textContent="Das Ende des Prüfzeitraums darf nicht vor dem Beginn liegen.";return;}
    const snapshot=calculateSnapshot(values.account_id||null,values.period_start,values.period_end);
    const counted=Number(String(values.counted_balance||"").replace(",","."));
    if(!Number.isFinite(counted)){main.querySelector("#auditError").textContent="Bitte einen gültigen Ist-Bestand eintragen.";return;}
    const selectedAccount=data.accounts.find(a=>a.id===values.account_id);
    const payload={
      organization_id:orgId,
      account_id:values.account_id||null,
      account_name_snapshot:selectedAccount?.name||"Alle Konten",
      period_start:values.period_start,
      period_end:values.period_end,
      auditor_names:names,
      book_balance:snapshot.bookBalance,
      counted_balance:counted,
      difference_amount:counted-snapshot.bookBalance,
      income_total:snapshot.income,
      expense_total:snapshot.expenses,
      transaction_count:snapshot.transactionCount,
      transaction_snapshot:snapshot.transactions.map(t=>{const docs=data.documents.filter(d=>d.transaction_id===t.id);return {transaction_id:t.id,booking_date:t.booking_date,transaction_type:t.transaction_type,description:t.description,amount:t.amount,receipt_number:t.receipt_number,document_names:docs.map(d=>d.file_name),document_ids:docs.map(d=>d.id),has_receipt:docs.length>0||!!t.receipt_number};}),
      receipt_count:snapshot.receiptCount,
      unreceipted_count:snapshot.unreceiptedCount,
      findings:values.findings.trim()||null,
      comments:values.comments.trim()||null,
      recommendations:values.recommendations.trim()||null,
      created_by:userId
    };
    const button=main.querySelector("#saveAudit");button.disabled=true;button.textContent="Wird gespeichert …";
    const result=editingId
      ? await supabase.from("jff_audits").update({...payload,created_by:undefined,organization_id:undefined}).eq("id",editingId).eq("organization_id",orgId).is("confirmed_at",null)
      : await supabase.from("jff_audits").insert(payload);
    button.disabled=false;button.textContent="Prüfung speichern";
    if(result.error){main.querySelector("#auditError").textContent="Speichern fehlgeschlagen: "+result.error.message;return;}
    editingId=null;dialog.close();await load();
  }
  async function showDetail(id){
    const audit=data.audits.find(a=>a.id===id);if(!audit)return;
    activeAudit=audit;selectedAuditId=id;
    const snap=calculateSnapshot(audit.account_id,audit.period_start,audit.period_end);
    const liveSnapshot=snap.transactions.map(t=>{const docs=data.documents.filter(d=>d.transaction_id===t.id);return {transaction_id:t.id,booking_date:t.booking_date,transaction_type:t.transaction_type,description:t.description,amount:t.amount,receipt_number:t.receipt_number,document_names:docs.map(d=>d.file_name),has_receipt:docs.length>0||!!t.receipt_number};});
    const transactionRows=Array.isArray(audit.transaction_snapshot)&&(audit.transaction_snapshot.length||Number(audit.transaction_count||0)===0)?audit.transaction_snapshot:liveSnapshot;
    const isConfirmed=!!audit.confirmed_at;
    content.innerHTML=`
      <div class="audit-detail-heading"><button class="text-button" id="backAudits">← Zurück zum Prüfungsarchiv</button><div class="page-heading"><div><p class="eyebrow">PRÜFPROTOKOLL</p><h1>${safe(audit.account_name_snapshot||"Alle Konten")}</h1><p class="muted">${dateText(audit.period_start)} bis ${dateText(audit.period_end)} · <span class="status-pill ${isConfirmed?"":"inactive"}">${statusText(audit)}</span></p></div><div class="audit-detail-actions"><button class="secondary-button" id="printAudit">PDF / Drucken</button>${isConfirmed?"":'<button class="secondary-button" id="editAudit">Bearbeiten</button><button class="primary-button" id="startConfirmAudit">Prüfung bestätigen</button>'}</div></div></div>
      <section class="summary-grid audit-detail-metrics">
        <article class="metric-card"><span class="metric-label">Soll-Bestand</span><strong class="metric-value">${euro(audit.book_balance)}</strong><span class="metric-note">Gebuchter Bestand zum Prüfende</span></article>
        <article class="metric-card"><span class="metric-label">Ist-Bestand</span><strong class="metric-value">${euro(audit.counted_balance)}</strong><span class="metric-note">Gezählt / durch Kontoauszug bestätigt</span></article>
        <article class="metric-card"><span class="metric-label">Abweichung</span><strong class="metric-value ${Math.abs(Number(audit.difference_amount||0))>0.009?"negative":"positive"}">${euro(audit.difference_amount)}</strong><span class="metric-note">Ist minus Soll</span></article>
        <article class="metric-card"><span class="metric-label">Gebuchte Buchungen</span><strong class="metric-value">${audit.transaction_count||0}</strong><span class="metric-note">${audit.receipt_count||0} zugeordnete Belege · ${audit.unreceipted_count||0} ohne Nachweis</span></article>
      </section>
      <section class="panel"><div class="panel-heading"><div><h2>Finanzübersicht des Prüfzeitraums</h2><p class="muted">Nur gebuchte Einnahmen und Ausgaben</p></div></div><div class="audit-finance-grid"><div><span>Einnahmen</span><strong>${euro(audit.income_total)}</strong></div><div><span>Ausgaben</span><strong>${euro(audit.expense_total)}</strong></div><div><span>Prüfergebnis</span><strong>${euro(Number(audit.income_total||0)-Number(audit.expense_total||0))}</strong></div></div></section>
      <section class="panel"><div class="panel-heading"><div><h2>Beleg- und Buchungsprüfung</h2><p class="muted">Gebuchte Vorgänge im gewählten Zeitraum</p></div></div>${transactionRows.length?`<div class="table-wrap"><table class="data-table audit-transactions"><thead><tr><th>Datum</th><th>Art</th><th>Beschreibung</th><th>Betrag</th><th>Beleg / Nummer</th><th>Nachweisstatus</th></tr></thead><tbody>${transactionRows.map(t=>{const docs=t.document_names||[];const has=!!t.has_receipt;return `<tr><td>${dateText(t.booking_date)}</td><td>${t.transaction_type==="income"?"Einnahme":"Ausgabe"}</td><td>${safe(t.description)}</td><td class="balance-cell">${euro(t.amount)}</td><td>${t.receipt_number?safe(t.receipt_number):"—"}${docs.map((name,index)=>`<button class="table-action" data-audit-document="${(t.document_ids||[])[index]||""}">${safe(name)} öffnen</button>`).join("")}</td><td><span class="status-pill ${has?"":"inactive"}">${has?"Nachweis vorhanden":"Nachweis fehlt"}</span></td></tr>`;}).join("")}</tbody></table></div>`:'<div class="empty-state compact-empty"><strong>Keine gebuchten Buchungen im Prüfzeitraum</strong></div>'}</section>
      <section class="panel"><div class="panel-heading"><div><h2>Prüfvermerk</h2><p class="muted">Erfasste Kassenprüfer, Feststellungen und Empfehlungen</p></div></div><div class="audit-text-grid"><div><span>Kassenprüfer</span><strong>${safe((audit.auditor_names||[]).join(", ")||"—")}</strong></div><div><span>Beanstandungen / Abweichungen</span><p>${safe(audit.findings||"Keine Angaben")}</p></div><div><span>Bemerkungen</span><p>${safe(audit.comments||"Keine Angaben")}</p></div><div><span>Empfehlungen</span><p>${safe(audit.recommendations||"Keine Angaben")}</p></div></div></section>
      <section class="panel audit-signature-panel"><div><h2>${isConfirmed?"Digitale Bestätigung":"Noch nicht bestätigt"}</h2><p class="muted">${isConfirmed?"Abgeschlossen am "+new Date(audit.confirmed_at).toLocaleString("de-DE")+". Die Prüfung ist schreibgeschützt.":"Der Entwurf ist noch offen. Nach der Bestätigung kann er nicht mehr verändert oder gelöscht werden."}</p></div><span class="status-pill ${isConfirmed?"":"inactive"}">${isConfirmed?"Bestätigt":"Entwurf"}</span></section>
      <p class="dashboard-footer">Der Soll-/Ist-Vergleich ist eine Dokumentation der Prüfung. Die Kassenprüfer müssen Bargeld tatsächlich zählen und Bankbestände anhand der Kontoauszüge prüfen.</p>`;
    content.querySelector("#backAudits").addEventListener("click",()=>{selectedAuditId=null;renderList();});
    content.querySelectorAll("[data-audit-document]").forEach(button=>button.addEventListener("click",async()=>{
      const doc=data.documents.find(item=>item.id===button.dataset.auditDocument);
      if(!doc?.storage_path){return;}
      const preview=window.open("about:blank","_blank");
      if(!preview)return;
      button.disabled=true;
      const result=await supabase.storage.from(BUCKET).createSignedUrl(doc.storage_path,300);
      button.disabled=false;
      if(result.error){preview.close();return;}
      preview.location.href=result.data.signedUrl;
    }));
    content.querySelector("#printAudit").addEventListener("click",()=>printAudit(audit,transactionRows));
    content.querySelector("#editAudit")?.addEventListener("click",()=>openEdit(audit));
    content.querySelector("#startConfirmAudit")?.addEventListener("click",()=>{
      main.querySelector("#auditConfirmCheck").checked=false;
      main.querySelector("#confirmAudit").disabled=true;
      main.querySelector("#auditConfirmError").textContent="";
      confirmDialog.showModal();
    });
  }
  function openEdit(audit){
    if(audit.confirmed_at)return;
    editingId=audit.id;form.reset();
    form.elements.account_id.innerHTML=accountOptions(audit.account_id||"");
    form.elements.period_start.value=audit.period_start;form.elements.period_end.value=audit.period_end;
    form.elements.auditor_names.value=(audit.auditor_names||[]).join("\n");
    form.elements.counted_balance.value=Number(audit.counted_balance||0).toFixed(2);
    form.elements.findings.value=audit.findings||"";form.elements.comments.value=audit.comments||"";form.elements.recommendations.value=audit.recommendations||"";
    main.querySelector("#auditBookBalance").value=euro(audit.book_balance);
    main.querySelector("#auditDialogTitle").textContent="Prüfung bearbeiten";
    main.querySelector("#saveAudit").textContent="Änderungen speichern";
    main.querySelector("#auditError").textContent="";
    dialog.showModal();previewBalance();
  }
  function printAudit(audit,transactionRows){
    const confirmed=audit.confirmed_at;
    printArea.innerHTML=`
      <h1>Kassenprüfungsprotokoll</h1><p><strong>Jugendfeuerwehr:</strong> ${safe(authState.organization.name||"")}</p>
      <p><strong>Prüfobjekt:</strong> ${safe(audit.account_name_snapshot||"Alle Konten")}</p><p><strong>Prüfzeitraum:</strong> ${dateText(audit.period_start)} bis ${dateText(audit.period_end)}</p>
      <p><strong>Kassenprüfer:</strong> ${safe((audit.auditor_names||[]).join(", "))}</p>
      <h2>Finanzübersicht</h2><table><tbody><tr><th>Einnahmen</th><td>${euro(audit.income_total)}</td></tr><tr><th>Ausgaben</th><td>${euro(audit.expense_total)}</td></tr><tr><th>Soll-Bestand</th><td>${euro(audit.book_balance)}</td></tr><tr><th>Ist-Bestand</th><td>${euro(audit.counted_balance)}</td></tr><tr><th>Abweichung (Ist – Soll)</th><td>${euro(audit.difference_amount)}</td></tr></tbody></table>
      <h2>Geprüfte Buchungen und Belege</h2><table><thead><tr><th>Datum</th><th>Art</th><th>Beschreibung</th><th>Betrag</th><th>Belegnachweis</th></tr></thead><tbody>${transactionRows.map(t=>`<tr><td>${dateText(t.booking_date)}</td><td>${t.transaction_type==="income"?"Einnahme":"Ausgabe"}</td><td>${safe(t.description)}</td><td>${euro(t.amount)}</td><td>${safe([t.receipt_number,...(t.document_names||[])].filter(Boolean).join(", ")||"Kein Nachweis zugeordnet")}</td></tr>`).join("")}</tbody></table>
      <h2>Feststellungen und Bemerkungen</h2><p><strong>Beanstandungen:</strong><br>${safe(audit.findings||"Keine Angaben")}</p><p><strong>Bemerkungen:</strong><br>${safe(audit.comments||"Keine Angaben")}</p><p><strong>Empfehlungen:</strong><br>${safe(audit.recommendations||"Keine Angaben")}</p>
      <h2>Bestätigung</h2><p>${confirmed?"Digital bestätigt am "+new Date(confirmed).toLocaleString("de-DE")+".":"Noch nicht digital bestätigt."}</p><p><strong>Bestätigendes Benutzerkonto:</strong> ${confirmed?safe(audit.confirmed_by===userId?(authState.profile.display_name||"Angemeldeter Benutzer"):"Bestätigendes Benutzerkonto"):"—"}</p><p class="audit-print-note">Die digitale Bestätigung dokumentiert den Abschluss in JF Finanzen. Sie ersetzt keine gegebenenfalls erforderlichen handschriftlichen Unterschriften.</p>
      <p class="audit-print-signatures">Unterschrift Kassenprüfer: ______________________________ &nbsp;&nbsp; Datum: ______________</p>`;
    document.body.classList.add("printing-audit");
    window.addEventListener("afterprint",()=>document.body.classList.remove("printing-audit"),{once:true});
    window.print();
  }
  main.querySelector("#newAudit").addEventListener("click",openCreate);
  main.querySelector("#closeAudit").addEventListener("click",()=>dialog.close());
  main.querySelector("#cancelAudit").addEventListener("click",()=>dialog.close());
  form.addEventListener("submit",saveDraft);
  main.querySelector("#auditConfirmCheck").addEventListener("change",e=>{main.querySelector("#confirmAudit").disabled=!e.target.checked;});
  main.querySelector("#confirmAudit").addEventListener("click",async event=>{
    event.preventDefault();if(!activeAudit||!main.querySelector("#auditConfirmCheck").checked)return;
    const button=event.currentTarget;button.disabled=true;button.textContent="Wird bestätigt …";
    const result=await supabase.from("jff_audits").update({confirmed_at:new Date().toISOString(),confirmed_by:userId}).eq("id",activeAudit.id).eq("organization_id",orgId).is("confirmed_at",null);
    button.disabled=false;button.textContent="Verbindlich bestätigen";
    if(result.error){main.querySelector("#auditConfirmError").textContent="Bestätigung fehlgeschlagen: "+result.error.message;return;}
    confirmDialog.close();await load();await showDetail(activeAudit.id);
  });
  main.querySelector("#deleteAudit").addEventListener("click",async event=>{
    event.preventDefault();if(!pendingDelete)return;
    const button=event.currentTarget;button.disabled=true;button.textContent="Wird gelöscht …";
    const result=await supabase.from("jff_audits").delete().eq("id",pendingDelete.id).eq("organization_id",orgId).is("confirmed_at",null);
    button.disabled=false;button.textContent="Entwurf löschen";
    if(result.error){main.querySelector("#auditDeleteError").textContent="Löschen fehlgeschlagen: "+result.error.message;return;}
    pendingDelete=null;deleteDialog.close();await load();
  });
  try{await load();}
  catch(error){
    content.innerHTML=`<section class="panel"><div class="empty-state"><strong>Kassenprüfungen konnten nicht geladen werden</strong><p>${safe(error.message||"Unbekannter Fehler")}</p><button class="secondary-button" id="retryAudits">Erneut laden</button></div></section>`;
    content.querySelector("#retryAudits")?.addEventListener("click",()=>load().catch(err=>{content.innerHTML=`<p class="form-error">${safe(err.message)}</p>`;}));
  }
}
