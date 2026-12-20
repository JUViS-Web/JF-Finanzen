import { supabase } from "../auth.js";

const safe=value=>String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const dateText=value=>value?new Intl.DateTimeFormat("de-DE").format(new Date(value+"T00:00:00")):"—";

export async function renderSettings(main,authState){
  const orgId=authState.organization.id;
  main.innerHTML=`<div class="page-heading"><div><p class="eyebrow">VERWALTUNG</p><h1>Einstellungen</h1><p class="muted">Geschäftsjahre und grundlegende Buchhaltungsregeln verwalten.</p></div></div><div id="settingsContent"><section class="panel"><div class="empty-state"><strong>Einstellungen werden geladen …</strong></div></section></div>
  <dialog id="fiscalDialog" class="modal transaction-modal"><form id="fiscalForm"><div class="modal-head"><div><p class="eyebrow">GESCHÄFTSJAHR</p><h2 id="fiscalDialogTitle">Geschäftsjahr anlegen</h2></div><button type="button" class="icon-button" id="closeFiscal" aria-label="Schließen">×</button></div><label>Bezeichnung<input name="name" maxlength="80" required placeholder="z. B. Geschäftsjahr 2027"></label><div class="form-grid"><label>Beginn<input name="start_date" type="date" required></label><label>Ende<input name="end_date" type="date" required></label></div><label class="settings-check"><input type="checkbox" name="is_default"> Als Standardgeschäftsjahr festlegen</label><p class="form-error" id="fiscalError" role="alert"></p><div class="modal-actions transaction-actions"><button type="button" class="secondary-button" id="cancelFiscal">Abbrechen</button><button type="submit" class="primary-button">Speichern</button></div></form></dialog>`;
  const content=main.querySelector("#settingsContent"),dialog=main.querySelector("#fiscalDialog"),form=main.querySelector("#fiscalForm");
  let years=[],settingsRow=null,editingId=null;
  async function load(){
    const [y,s]=await Promise.all([
      supabase.from("jff_fiscal_years").select("id,name,start_date,end_date,status,is_default").eq("organization_id",orgId).order("start_date",{ascending:false}),
      supabase.from("jff_settings").select("organization_id,require_second_approval").eq("organization_id",orgId).maybeSingle()
    ]);
    if(y.error)throw y.error;if(s.error)throw s.error;
    years=y.data||[];settingsRow=s.data;
  }
  function render(){
    content.innerHTML=`<section class="panel settings-section"><div class="panel-heading"><div><h2>Geschäftsjahre</h2><p class="muted">Lege den Zeitraum deiner Finanzverwaltung fest. Ein Geschäftsjahr kann als Standard markiert und bei Bedarf geschlossen werden.</p></div><button class="primary-button" id="addFiscal">＋ Geschäftsjahr</button></div>
      ${years.length?`<div class="table-wrap"><table class="data-table settings-table"><thead><tr><th>Bezeichnung</th><th>Zeitraum</th><th>Status</th><th>Standard</th><th>Aktionen</th></tr></thead><tbody>${years.map(y=>`<tr><td><strong>${safe(y.name)}</strong></td><td>${dateText(y.start_date)} – ${dateText(y.end_date)}</td><td><span class="status-pill ${y.status==="open"?"":"inactive"}">${y.status==="open"?"Offen":"Geschlossen"}</span></td><td>${y.is_default?"Ja":"—"}</td><td><button class="table-action" data-edit-year="${y.id}">Bearbeiten</button><button class="table-action" data-toggle-year="${y.id}">${y.status==="open"?"Schließen":"Wieder öffnen"}</button></td></tr>`).join("")}</tbody></table></div>`:'<div class="empty-state compact-empty"><strong>Noch kein Geschäftsjahr angelegt</strong><p>Lege ein Geschäftsjahr an, bevor du Buchungen erfasst.</p></div>'}
      </section>
      <section class="panel settings-section"><div class="panel-heading"><div><h2>Freigabe und Buchhaltung</h2><p class="muted">Zusätzliche Kontrolle bei abgeschlossenen Buchungen.</p></div></div><label class="settings-toggle"><span><strong>Vier-Augen-Freigabe</strong><small>Neue Buchungen werden zunächst zur Freigabe vorgemerkt und verändern den Kontostand erst nach Freigabe.</small></span><input type="checkbox" id="secondApproval" ${settingsRow?.require_second_approval?"checked":""}></label><p class="muted settings-hint">Weitere Einstellungen werden hier ergänzt, sobald die zugehörigen Arbeitsbereiche bereitstehen.</p></section>`;
    content.querySelector("#addFiscal").addEventListener("click",()=>openForm());
    content.querySelectorAll("[data-edit-year]").forEach(b=>b.addEventListener("click",()=>openForm(years.find(y=>y.id===b.dataset.editYear))));
    content.querySelectorAll("[data-toggle-year]").forEach(b=>b.addEventListener("click",()=>toggleYear(years.find(y=>y.id===b.dataset.toggleYear))));
    content.querySelector("#secondApproval").addEventListener("change",saveApproval);
  }
  function openForm(year=null){
    editingId=year?.id||null;form.reset();
    main.querySelector("#fiscalDialogTitle").textContent=year?"Geschäftsjahr bearbeiten":"Geschäftsjahr anlegen";
    form.elements.name.value=year?.name||"";
    form.elements.start_date.value=year?.start_date||"";
    form.elements.end_date.value=year?.end_date||"";
    form.elements.is_default.checked=!!year?.is_default;
    main.querySelector("#fiscalError").textContent="";
    dialog.showModal();
  }
  async function saveFiscal(event){
    event.preventDefault();
    const values=Object.fromEntries(new FormData(form).entries());
    if(values.end_date<values.start_date){main.querySelector("#fiscalError").textContent="Das Enddatum muss nach dem Startdatum liegen.";return;}
    if(years.some(y=>y.id!==editingId&&values.start_date<=y.end_date&&values.end_date>=y.start_date)){main.querySelector("#fiscalError").textContent="Der Zeitraum überschneidet sich mit einem vorhandenen Geschäftsjahr.";return;}
    const button=form.querySelector('button[type="submit"]');button.disabled=true;
    const payload={name:values.name.trim(),start_date:values.start_date,end_date:values.end_date,status:years.find(y=>y.id===editingId)?.status||"open",is_default:form.elements.is_default.checked};
    let result;
    if(editingId)result=await supabase.from("jff_fiscal_years").update(payload).eq("id",editingId).eq("organization_id",orgId).select("id").single();
    else result=await supabase.from("jff_fiscal_years").insert({...payload,organization_id:orgId}).select("id").single();
    if(result.error){button.disabled=false;main.querySelector("#fiscalError").textContent=result.error.message;return;}
    if(payload.is_default){const {error:defaultError}=await supabase.from("jff_fiscal_years").update({is_default:false}).eq("organization_id",orgId).neq("id",result.data.id);if(defaultError){button.disabled=false;main.querySelector("#fiscalError").textContent=defaultError.message;return;}}
    button.disabled=false;dialog.close();await refresh();
  }
  async function toggleYear(year){
    if(!year)return;
    const next=year.status==="open"?"closed":"open";
    if(!window.confirm(next==="closed"?"Dieses Geschäftsjahr schließen? Neue Buchungen und Änderungen sind danach nicht mehr möglich.":"Dieses Geschäftsjahr wieder öffnen?"))return;
    const {error}=await supabase.from("jff_fiscal_years").update({status:next}).eq("id",year.id).eq("organization_id",orgId);
    if(error){window.alert(error.message);return;}await refresh();
  }
  async function saveApproval(event){
    const checked=event.target.checked;event.target.disabled=true;
    const {error}=await supabase.from("jff_settings").upsert({organization_id:orgId,require_second_approval:checked},{onConflict:"organization_id"});
    event.target.disabled=false;
    if(error){event.target.checked=!checked;window.alert(error.message);return;}
    settingsRow={organization_id:orgId,require_second_approval:checked};
  }
  async function refresh(){
    content.innerHTML='<section class="panel"><div class="empty-state"><strong>Einstellungen werden geladen …</strong></div></section>';
    try{await load();render();}catch(error){content.innerHTML=`<section class="panel"><div class="empty-state"><strong>Einstellungen konnten nicht geladen werden</strong><p>${safe(error.message)}</p><button class="secondary-button" id="retrySettings">Erneut laden</button></div></section>`;content.querySelector("#retrySettings")?.addEventListener("click",refresh);}
  }
  main.querySelector("#closeFiscal").addEventListener("click",()=>dialog.close());
  main.querySelector("#cancelFiscal").addEventListener("click",()=>dialog.close());
  form.addEventListener("submit",saveFiscal);
  await refresh();
}
