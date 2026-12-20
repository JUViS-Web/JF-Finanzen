import { supabase } from "../auth.js";

const euro = value => new Intl.NumberFormat("de-DE",{style:"currency",currency:"EUR"}).format(Number(value||0));
const safe = value => String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));

async function loadAccountData(organizationId){
  const [a,t,x]=await Promise.all([
    supabase.from("jff_accounts").select("id,name,account_type,description,opening_balance,opening_balance_date,is_active,created_at").eq("organization_id",organizationId).order("created_at"),
    supabase.from("jff_transactions").select("account_id,transaction_type,amount,booking_date").eq("organization_id",organizationId).eq("status","booked"),
    supabase.from("jff_transfers").select("from_account_id,to_account_id,amount,transfer_date").eq("organization_id",organizationId)
  ]);
  if(a.error) throw a.error;
  if(t.error) throw t.error;
  if(x.error) throw x.error;
  const accountMap=new Map((a.data||[]).map(row=>[row.id,row]));
  const balances=new Map((a.data||[]).map(row=>[row.id,Number(row.opening_balance||0)]));
  for(const row of t.data||[]){
    const account=accountMap.get(row.account_id);
    if(!account||row.booking_date<account.opening_balance_date)continue;
    const sign=row.transaction_type==="income"?1:-1;
    balances.set(row.account_id,(balances.get(row.account_id)||0)+sign*Number(row.amount));
  }
  for(const row of x.data||[]){
    const fromAccount=accountMap.get(row.from_account_id);
    const toAccount=accountMap.get(row.to_account_id);
    if(fromAccount&&row.transfer_date>=fromAccount.opening_balance_date)balances.set(row.from_account_id,(balances.get(row.from_account_id)||0)-Number(row.amount));
    if(toAccount&&row.transfer_date>=toAccount.opening_balance_date)balances.set(row.to_account_id,(balances.get(row.to_account_id)||0)+Number(row.amount));
  }
  return {accounts:a.data||[],balances};
}

export async function renderAccounts(main,authState){
  main.innerHTML=`<div class="page-heading"><div><p class="eyebrow">FINANZVERWALTUNG</p><h1>Kontenverwaltung</h1><p class="muted">Barkassen, Bankkonten und weitere Geldbestände verwalten.</p></div><button class="primary-button" id="addAccount">＋ Konto hinzufügen</button></div><div id="accountContent"><section class="panel"><div class="empty-state"><strong>Konten werden geladen …</strong></div></section></div><footer>JF Finanzen <span>•</span> Alle Beträge in Euro</footer>
  <dialog id="accountDialog" class="modal account-modal"><form id="accountForm"><div class="modal-head"><div><p class="eyebrow">KONTENVERWALTUNG</p><h2 id="accountDialogTitle">Neues Konto</h2></div><button type="button" class="icon-button" id="closeAccount">×</button></div><label>Kontoname<input name="name" required maxlength="80" placeholder="z. B. Barkasse oder Hauptkonto"></label><label>Kontotyp<select name="account_type" required><option value="cash">Barkasse</option><option value="bank">Bankkonto</option><option value="savings">Sparkonto</option><option value="other">Sonstiges</option></select></label><div id="openingFields"><div class="form-grid"><label>Anfangsbestand (€)<input name="opening_balance" type="number" step="0.01" value="0" required></label><label>Stichtag<input name="opening_balance_date" type="date" value="${new Date().toISOString().slice(0,10)}" required></label></div></div><label>Beschreibung (optional)<textarea name="description" rows="2" placeholder="Weitere Angaben"></textarea></label><p class="form-error" id="accountError" role="alert"></p><div class="modal-actions"><button type="button" class="secondary-button" id="cancelAccount">Abbrechen</button><button class="primary-button" type="submit" id="saveAccount">Konto speichern</button></div></form></dialog><dialog id="accountActionDialog" class="modal confirm-modal"><form method="dialog"><div class="modal-head"><div><p class="eyebrow">KONTENVERWALTUNG</p><h2>Konto-Status ändern</h2></div><button class="icon-button" aria-label="Schließen">×</button></div><p class="muted" id="accountActionText"></p><p class="form-error" id="accountActionError" role="alert"></p><div class="modal-actions"><button class="secondary-button" value="cancel">Abbrechen</button><button class="primary-button" id="confirmAccountAction" value="confirm">Bestätigen</button></div></form></dialog>`;
  const content=main.querySelector("#accountContent");
  const dialog=main.querySelector("#accountDialog");
  const form=main.querySelector("#accountForm");
  let editingId=null;
  let pendingAccountAction=null;

  function openCreate(){
    editingId=null;
    form.reset();
    form.elements.opening_balance.value="0";
    form.elements.opening_balance_date.value=new Date().toISOString().slice(0,10);
    main.querySelector("#accountDialogTitle").textContent="Neues Konto";
    main.querySelector("#openingFields").hidden=false;
    form.elements.opening_balance.disabled=false;
    form.elements.opening_balance_date.disabled=false;
    main.querySelector("#accountError").textContent="";
    dialog.showModal();
  }
  function openEdit(account){
    editingId=account.id;
    form.reset();
    form.elements.name.value=account.name;
    form.elements.account_type.value=account.account_type;
    form.elements.description.value=account.description||"";
    form.elements.opening_balance.disabled=true;
    form.elements.opening_balance_date.disabled=true;
    main.querySelector("#accountDialogTitle").textContent="Konto bearbeiten";
    main.querySelector("#openingFields").hidden=true;
    main.querySelector("#accountError").textContent="";
    dialog.showModal();
  }

  async function refresh(){
    content.innerHTML='<section class="panel"><div class="empty-state"><strong>Konten werden geladen …</strong></div></section>';
    try{
      const {accounts,balances}=await loadAccountData(authState.organization.id);
      const total=[...balances.values()].reduce((sum,value)=>sum+value,0);
      const active=accounts.filter(a=>a.is_active);
      if(!accounts.length){
        content.innerHTML=`<section class="summary-grid"><article class="metric-card"><span class="metric-label">Gesamtvermögen</span><strong class="metric-value">${euro(0)}</strong><span class="metric-note">Noch keine Konten angelegt</span></article></section><section class="panel"><div class="empty-state"><span class="empty-icon">▤</span><strong>Noch keine Konten angelegt</strong><p>Lege deine Barkasse und vorhandenen Bankkonten an. Den aktuellen Bestand trägst du als Anfangsbestand ein.</p><button class="secondary-button" id="emptyAddAccount">Erstes Konto anlegen</button></div></section>`;
        content.querySelector("#emptyAddAccount")?.addEventListener("click",openCreate);
        return;
      }
      content.innerHTML=`<section class="summary-grid"><article class="metric-card"><span class="metric-label">Gesamtvermögen</span><strong class="metric-value">${euro(total)}</strong><span class="metric-note">Alle Konten einschließlich inaktiver Konten</span></article><article class="metric-card"><span class="metric-label">Barkassen</span><strong class="metric-value">${euro(accounts.filter(a=>a.account_type==="cash").reduce((s,a)=>s+(balances.get(a.id)||0),0))}</strong><span class="metric-note">Alle Barkassen zusammen</span></article><article class="metric-card"><span class="metric-label">Bank- und Sparkonten</span><strong class="metric-value">${euro(accounts.filter(a=>["bank","savings"].includes(a.account_type)).reduce((s,a)=>s+(balances.get(a.id)||0),0))}</strong><span class="metric-note">Alle Bankbestände zusammen</span></article><article class="metric-card"><span class="metric-label">Aktive Konten</span><strong class="metric-value">${active.length}</strong><span class="metric-note">${accounts.length-active.length} inaktiv</span></article></section><section class="panel"><div class="panel-heading"><div><h2>Alle Konten</h2><p class="muted">Kontostand inklusive gebuchter Buchungen und Umbuchungen.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Kontoname</th><th>Kontotyp</th><th>Anfangsbestand</th><th>Aktueller Bestand</th><th>Status</th><th>Aktionen</th></tr></thead><tbody>${accounts.map(a=>`<tr><td><strong>${safe(a.name)}</strong>${a.description?`<small>${safe(a.description)}</small>`:""}</td><td>${({cash:"Barkasse",bank:"Bankkonto",savings:"Sparkonto",other:"Sonstiges"})[a.account_type]}</td><td>${euro(a.opening_balance)}</td><td class="balance-cell">${euro(balances.get(a.id)||0)}</td><td><span class="status-pill ${a.is_active?"":"inactive"}">${a.is_active?"Aktiv":"Inaktiv"}</span></td><td><button class="table-action" data-edit-account="${a.id}">Bearbeiten</button><button class="table-action ${a.is_active?"danger-action":""}" data-toggle-account="${a.id}">${a.is_active?"Deaktivieren":"Aktivieren"}</button></td></tr>`).join("")}</tbody></table></div></section>`;
      content.querySelectorAll("[data-edit-account]").forEach(button=>button.addEventListener("click",()=>openEdit(accounts.find(a=>a.id===button.dataset.editAccount))));
      content.querySelectorAll("[data-toggle-account]").forEach(button=>button.addEventListener("click",()=>{
        const account=accounts.find(a=>a.id===button.dataset.toggleAccount);
        if(!account)return;
        pendingAccountAction={account,nextState:!account.is_active};
        main.querySelector("#accountActionText").textContent=`Konto „${account.name}“ wirklich ${pendingAccountAction.nextState?"aktivieren":"deaktivieren"}?`;
        main.querySelector("#accountActionError").textContent="";
        main.querySelector("#accountActionDialog").showModal();
      }));
    }catch(error){
      content.innerHTML=`<section class="panel"><div class="empty-state"><strong>Konten konnten nicht geladen werden</strong><p>${safe(error.message||"Unbekannter Fehler")}</p></div></section>`;
    }
  }

  main.querySelector("#addAccount").addEventListener("click",openCreate);
  main.querySelector("#closeAccount").addEventListener("click",()=>dialog.close());
  main.querySelector("#cancelAccount").addEventListener("click",()=>dialog.close());
  main.querySelector("#confirmAccountAction").addEventListener("click",async event=>{
    event.preventDefault();
    if(!pendingAccountAction)return;
    const button=event.currentTarget;
    button.disabled=true;button.textContent="Wird gespeichert …";
    const {account,nextState}=pendingAccountAction;
    const {error}=await supabase.from("jff_accounts").update({is_active:nextState,updated_at:new Date().toISOString()}).eq("id",account.id).eq("organization_id",authState.organization.id);
    button.disabled=false;button.textContent="Bestätigen";
    if(error){main.querySelector("#accountActionError").textContent=error.message;return;}
    pendingAccountAction=null;
    main.querySelector("#accountActionDialog").close();
    await refresh();
  });
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    const values=Object.fromEntries(new FormData(form).entries());
    const button=main.querySelector("#saveAccount");
    const errorEl=main.querySelector("#accountError");
    button.disabled=true;button.textContent="Wird gespeichert …";errorEl.textContent="";
    let result;
    if(editingId){
      result=await supabase.from("jff_accounts").update({
        name:values.name.trim(),
        account_type:values.account_type,
        description:values.description.trim()||null,
        updated_at:new Date().toISOString()
      }).eq("id",editingId).eq("organization_id",authState.organization.id);
    }else{
      result=await supabase.from("jff_accounts").insert({
        organization_id:authState.organization.id,
        name:values.name.trim(),
        account_type:values.account_type,
        opening_balance:Number(values.opening_balance),
        opening_balance_date:values.opening_balance_date,
        description:values.description.trim()||null,
        created_by:authState.session.user.id
      });
    }
    button.disabled=false;button.textContent="Konto speichern";
    if(result.error){errorEl.textContent=result.error.message;return;}
    dialog.close();
    await refresh();
  });
  await refresh();
}
