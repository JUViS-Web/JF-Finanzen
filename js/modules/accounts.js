import { supabase } from "../auth.js";

const euro = value => new Intl.NumberFormat("de-DE",{style:"currency",currency:"EUR"}).format(Number(value||0));
const safe = value => String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));

async function loadAccountData(organizationId){
  const [a,t,x]=await Promise.all([
    supabase.from("jff_accounts").select("id,name,account_type,description,opening_balance,opening_balance_date,is_active,created_at").eq("organization_id",organizationId).order("created_at"),
    supabase.from("jff_transactions").select("account_id,transaction_type,amount").eq("organization_id",organizationId).eq("status","booked"),
    supabase.from("jff_transfers").select("from_account_id,to_account_id,amount").eq("organization_id",organizationId)
  ]);
  if(a.error) throw a.error;
  if(t.error) throw t.error;
  if(x.error) throw x.error;
  const balances=new Map((a.data||[]).map(row=>[row.id,Number(row.opening_balance||0)]));
  for(const row of t.data||[]){
    const sign=row.transaction_type==="income"?1:-1;
    balances.set(row.account_id,(balances.get(row.account_id)||0)+sign*Number(row.amount));
  }
  for(const row of x.data||[]){
    balances.set(row.from_account_id,(balances.get(row.from_account_id)||0)-Number(row.amount));
    balances.set(row.to_account_id,(balances.get(row.to_account_id)||0)+Number(row.amount));
  }
  return {accounts:a.data||[],balances};
}

export async function renderAccounts(main,authState){
  main.innerHTML=`<div class="page-heading"><div><p class="eyebrow">FINANZVERWALTUNG</p><h1>Konten</h1><p class="muted">Barkassen und Bankkonten der Jugendfeuerwehr verwalten.</p></div><button class="primary-button" id="addAccount">＋ Konto hinzufügen</button></div><div id="accountContent"><section class="panel"><div class="empty-state"><strong>Konten werden geladen …</strong></div></section></div><footer>JF Finanzen <span>•</span> Alle Beträge in Euro</footer>
  <dialog id="accountDialog" class="modal account-modal"><form id="accountForm"><div class="modal-head"><div><p class="eyebrow">KONTENVERWALTUNG</p><h2>Neues Konto</h2></div><button type="button" class="icon-button" id="closeAccount">×</button></div><label>Kontoname<input name="name" required maxlength="80" placeholder="z. B. Barkasse oder Hauptkonto"></label><label>Kontotyp<select name="account_type" required><option value="cash">Barkasse</option><option value="bank">Bankkonto</option><option value="savings">Sparkonto</option><option value="other">Sonstiges</option></select></label><div class="form-grid"><label>Anfangsbestand (€)<input name="opening_balance" type="number" step="0.01" value="0" required></label><label>Stichtag<input name="opening_balance_date" type="date" value="${new Date().toISOString().slice(0,10)}" required></label></div><label>Beschreibung (optional)<textarea name="description" rows="2" placeholder="Weitere Angaben"></textarea></label><p class="form-error" id="accountError" role="alert"></p><div class="modal-actions"><button type="button" class="secondary-button" id="cancelAccount">Abbrechen</button><button class="primary-button" type="submit" id="saveAccount">Konto speichern</button></div></form></dialog>`;
  const content=main.querySelector("#accountContent");
  async function refresh(){
    content.innerHTML='<section class="panel"><div class="empty-state"><strong>Konten werden geladen …</strong></div></section>';
    try{
      const {accounts,balances}=await loadAccountData(authState.organization.id);
      const total=[...balances.values()].reduce((sum,value)=>sum+value,0);
      if(!accounts.length){
        content.innerHTML=`<section class="summary-grid"><article class="metric-card"><span class="metric-label">Gesamtvermögen</span><strong class="metric-value">${euro(0)}</strong><span class="metric-note">Noch keine Konten</span></article></section><section class="panel"><div class="empty-state"><span class="empty-icon">▤</span><strong>Noch keine Konten angelegt</strong><p>Lege deine Barkasse und vorhandenen Bankkonten an. Den aktuellen Bestand trägst du als Anfangsbestand ein.</p><button class="secondary-button" id="emptyAddAccount">Erstes Konto anlegen</button></div></section>`;
        content.querySelector("#emptyAddAccount")?.addEventListener("click",()=>main.querySelector("#accountDialog").showModal());
        return;
      }
      content.innerHTML=`<section class="summary-grid"><article class="metric-card"><span class="metric-label">Gesamtvermögen</span><strong class="metric-value">${euro(total)}</strong><span class="metric-note">${accounts.length} aktive und inaktive Konten</span></article><article class="metric-card"><span class="metric-label">Barkassen</span><strong class="metric-value">${euro(accounts.filter(a=>a.account_type==="cash").reduce((s,a)=>s+(balances.get(a.id)||0),0))}</strong><span class="metric-note">Alle Barkassen zusammen</span></article><article class="metric-card"><span class="metric-label">Bank- und Sparkonten</span><strong class="metric-value">${euro(accounts.filter(a=>["bank","savings"].includes(a.account_type)).reduce((s,a)=>s+(balances.get(a.id)||0),0))}</strong><span class="metric-note">Alle Bankbestände zusammen</span></article></section><section class="panel"><div class="panel-heading"><div><h2>Alle Konten</h2><p class="muted">Rechnerischer Kontostand inklusive gebuchter Buchungen und Umbuchungen.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Kontoname</th><th>Kontotyp</th><th>Anfangsbestand</th><th>Aktueller Bestand</th><th>Status</th></tr></thead><tbody>${accounts.map(a=>`<tr><td><strong>${safe(a.name)}</strong>${a.description?`<small>${safe(a.description)}</small>`:""}</td><td>${({cash:"Barkasse",bank:"Bankkonto",savings:"Sparkonto",other:"Sonstiges"})[a.account_type]}</td><td>${euro(a.opening_balance)}</td><td class="balance-cell">${euro(balances.get(a.id)||0)}</td><td><span class="status-pill ${a.is_active?"":"inactive"}">${a.is_active?"Aktiv":"Inaktiv"}</span></td></tr>`).join("")}</tbody></table></div></section>`;
    }catch(error){
      content.innerHTML=`<section class="panel"><div class="empty-state"><strong>Konten konnten nicht geladen werden</strong><p>${safe(error.message||"Unbekannter Fehler")}</p></div></section>`;
    }
  }
  const dialog=main.querySelector("#accountDialog");
  main.querySelector("#addAccount").addEventListener("click",()=>dialog.showModal());
  main.querySelector("#closeAccount").addEventListener("click",()=>dialog.close());
  main.querySelector("#cancelAccount").addEventListener("click",()=>dialog.close());
  main.querySelector("#accountForm").addEventListener("submit",async event=>{
    event.preventDefault();
    const form=event.currentTarget;
    const values=Object.fromEntries(new FormData(form).entries());
    const button=main.querySelector("#saveAccount");
    const errorEl=main.querySelector("#accountError");
    button.disabled=true;button.textContent="Wird gespeichert …";errorEl.textContent="";
    const {error}=await supabase.from("jff_accounts").insert({
      organization_id:authState.organization.id,
      name:values.name.trim(),
      account_type:values.account_type,
      opening_balance:Number(values.opening_balance),
      opening_balance_date:values.opening_balance_date,
      description:values.description.trim()||null,
      created_by:authState.session.user.id
    });
    button.disabled=false;button.textContent="Konto speichern";
    if(error){errorEl.textContent=error.message;return;}
    dialog.close();form.reset();form.elements.opening_balance.value="0";form.elements.opening_balance_date.value=new Date().toISOString().slice(0,10);
    await refresh();
  });
  await refresh();
}
