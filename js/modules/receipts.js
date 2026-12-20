import { supabase } from "../auth.js";

const BUCKET = "jf-finance-documents";
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const euroDate = value => value ? new Intl.DateTimeFormat("de-DE",{dateStyle:"medium",timeStyle:"short"}).format(new Date(value)) : "—";
const safe = value => String(value ?? "").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const bytes = value => {
  const size=Number(value||0);
  return size<1024*1024 ? (size/1024).toLocaleString("de-DE",{maximumFractionDigits:0})+" KB" : (size/1024/1024).toLocaleString("de-DE",{maximumFractionDigits:1})+" MB";
};
const cleanFileName = name => String(name||"beleg").normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g,"_").replace(/^\.+/,"").slice(-100) || "beleg";

export async function renderReceipts(main, authState) {
  const orgId=authState.organization.id;
  const userId=authState.session.user.id;
  main.innerHTML=`
    <div class="page-heading"><div><p class="eyebrow">DOKUMENTENVERWALTUNG</p><h1>Belegverwaltung</h1><p class="muted">Rechnungen, Quittungen und weitere Nachweise sicher ablegen und Buchungen zuordnen.</p></div></div>
    <section class="panel receipt-upload-panel">
      <div class="panel-heading"><div><h2>Neuen Beleg hinzufügen</h2><p class="muted">PDF oder Bilddatei · maximal 10 MB je Datei</p></div></div>
      <form id="receiptUploadForm" class="receipt-upload-form">
        <label class="receipt-file-label">Datei auswählen<input id="receiptFile" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" required></label>
        <label>Beschreibung (optional)<input id="receiptDescription" type="text" maxlength="240" placeholder="z. B. Rechnung Getränke für Zeltlager"></label>
        <label>Veranstaltung zuordnen (optional)<select id="receiptEvent"><option value="">Keine Veranstaltung</option></select></label>
        <label>Buchung zuordnen (optional)<select id="receiptTransaction"><option value="">Noch keiner Buchung zuordnen</option></select></label>
        <div class="receipt-upload-actions"><p class="form-error" id="receiptUploadError" role="alert"></p><button class="primary-button" id="receiptUploadButton" type="submit">Beleg hochladen</button></div>
      </form>
    </section>
    <section class="panel">
      <div class="receipt-list-toolbar"><div><h2>Gespeicherte Belege</h2><p class="muted" id="receiptCount">Belege werden geladen …</p></div><label class="receipt-search">Suchen<input id="receiptSearch" type="search" placeholder="Dateiname oder Beschreibung"></label></div>
      <div id="receiptList"><div class="empty-state compact-empty"><strong>Belege werden geladen …</strong></div></div>
    </section>
    <p class="receipt-feedback" id="receiptFeedback" role="status"></p><p class="dashboard-footer">Belege sind nur für berechtigte Mitglieder der jeweiligen Jugendfeuerwehr zugänglich. Download-Links sind zeitlich begrenzt.</p>
    <dialog id="receiptDeleteDialog" class="modal confirm-modal"><form method="dialog"><div class="modal-head"><div><p class="eyebrow">BELEGVERWALTUNG</p><h2>Beleg löschen?</h2></div><button class="icon-button" aria-label="Schließen">×</button></div><p class="muted" id="receiptDeleteName"></p><div class="modal-actions"><button class="secondary-button" value="cancel">Abbrechen</button><button class="primary-button" id="confirmReceiptDelete" value="confirm">Dauerhaft löschen</button></div></form></dialog>
    <footer>JF Finanzen <span>•</span> Belegverwaltung</footer>`;
  const form=main.querySelector("#receiptUploadForm");
  const fileInput=main.querySelector("#receiptFile");
  const descriptionInput=main.querySelector("#receiptDescription");
  const transactionSelect=main.querySelector("#receiptTransaction");
  const eventSelect=main.querySelector("#receiptEvent");
  const uploadButton=main.querySelector("#receiptUploadButton");
  const uploadError=main.querySelector("#receiptUploadError");
  const list=main.querySelector("#receiptList");
  const search=main.querySelector("#receiptSearch");
  let documents=[];
  let transactions=[];
  let events=[];
  let searchTerm="";
  let pendingDelete=null;
  const deleteDialog=main.querySelector("#receiptDeleteDialog");
  const feedback=main.querySelector("#receiptFeedback");

  async function load(){
    const [docsResult,txResult,eventResult]=await Promise.all([
      supabase.from("jff_documents").select("id,transaction_id,file_name,mime_type,storage_path,file_size_bytes,description,uploaded_by,uploaded_at").eq("organization_id",orgId).order("uploaded_at",{ascending:false}),
      supabase.from("jff_transactions").select("id,event_id,booking_date,description,amount,transaction_type,status,receipt_number").eq("organization_id",orgId).order("booking_date",{ascending:false}).limit(300),
      supabase.from("jff_events").select("id,name").eq("organization_id",orgId).order("start_date",{ascending:false})
    ]);
    if(docsResult.error)throw docsResult.error;
    if(txResult.error)throw txResult.error;
    if(eventResult.error)throw eventResult.error;
    documents=docsResult.data||[];
    transactions=txResult.data||[];
    events=eventResult.data||[];
    eventSelect.innerHTML='<option value="">Keine Veranstaltung</option>'+events.map(e=>`<option value="${e.id}">${safe(e.name)}</option>`).join("");
    transactionSelect.innerHTML='<option value="">Noch keiner Buchung zuordnen</option>'+transactions.map(t=>`<option value="${t.id}">${safe(t.booking_date)} · ${safe(t.description)} · ${Number(t.amount).toLocaleString("de-DE",{style:"currency",currency:"EUR"})} · ${t.status==="booked"?"Gebucht":t.status==="draft"?"Entwurf":t.status==="pending_approval"?"Freigabe offen":"Storniert"}</option>`).join("");
    renderList();
  }

  function renderList(){
    const filtered=documents.filter(doc=>!searchTerm||[doc.file_name,doc.description].some(v=>String(v||"").toLocaleLowerCase("de").includes(searchTerm)));
    main.querySelector("#receiptCount").textContent=documents.length+" Belege insgesamt · "+filtered.length+" angezeigt";
    if(!filtered.length){
      list.innerHTML='<div class="empty-state compact-empty"><strong>'+(documents.length?"Keine passenden Belege":"Noch keine Belege vorhanden")+'</strong><p>'+(documents.length?"Passe den Suchbegriff an.":"Lade oben den ersten Beleg hoch.")+'</p></div>';
      return;
    }
    const txMap=new Map(transactions.map(t=>[t.id,t]));
    list.innerHTML='<div class="table-wrap"><table class="data-table receipt-table"><thead><tr><th>Datei</th><th>Zuordnung</th><th>Hochgeladen</th><th>Größe</th><th>Aktionen</th></tr></thead><tbody>'+filtered.map(doc=>{
      const tx=txMap.get(doc.transaction_id);
      return `<tr><td><strong>${safe(doc.file_name)}</strong><small>${safe(doc.description||"Keine Beschreibung")}</small></td><td>${tx?`<strong>${safe(tx.description)}</strong><small>${safe(tx.booking_date)} · ${tx.status==="booked"?"Gebucht":tx.status==="draft"?"Entwurf":tx.status==="pending_approval"?"Freigabe offen":"Storniert"}</small>`:'<span class="muted">Nicht zugeordnet</span>'}</td><td>${euroDate(doc.uploaded_at)}</td><td>${bytes(doc.file_size_bytes)}</td><td><button class="table-action" data-open-receipt="${doc.id}">Öffnen</button><button class="table-action danger-action" data-delete-receipt="${doc.id}">Löschen</button></td></tr>`;
    }).join("")+'</tbody></table></div>';
  }

  form.addEventListener("submit",async event=>{
    event.preventDefault();
    const file=fileInput.files?.[0];
    if(!file){uploadError.textContent="Bitte wähle zuerst eine Datei aus.";return;}
    if(!ALLOWED_TYPES.includes(file.type)){uploadError.textContent="Erlaubt sind PDF-, JPG-, PNG- und WEBP-Dateien.";return;}
    if(file.size>MAX_FILE_SIZE){uploadError.textContent="Die Datei ist größer als 10 MB.";return;}
    const id=crypto.randomUUID();
    const path=orgId+"/"+id+"_"+cleanFileName(file.name);
    uploadButton.disabled=true;uploadButton.textContent="Wird hochgeladen …";uploadError.textContent="";
    const upload=await supabase.storage.from(BUCKET).upload(path,file,{contentType:file.type,upsert:false,cacheControl:"3600"});
    if(upload.error){
      uploadError.textContent="Upload fehlgeschlagen: "+upload.error.message;
      uploadButton.disabled=false;uploadButton.textContent="Beleg hochladen";return;
    }
    const metadata={
      organization_id:orgId,
      transaction_id:transactionSelect.value||null,
      event_id:eventSelect.value||transactions.find(t=>t.id===transactionSelect.value)?.event_id||null,
      file_name:file.name,
      mime_type:file.type,
      storage_path:path,
      file_size_bytes:file.size,
      description:descriptionInput.value.trim()||null,
      uploaded_by:userId
    };
    const saved=await supabase.from("jff_documents").insert(metadata);
    if(saved.error){
      await supabase.storage.from(BUCKET).remove([path]);
      uploadError.textContent="Datei wurde übertragen, aber der Belegeintrag konnte nicht gespeichert werden: "+saved.error.message;
    }else{
      form.reset();
      await load();
    }
    uploadButton.disabled=false;uploadButton.textContent="Beleg hochladen";
  });

  search.addEventListener("input",()=>{searchTerm=search.value.trim().toLocaleLowerCase("de");renderList();});

  list.addEventListener("click",async event=>{
    const openButton=event.target.closest("[data-open-receipt]");
    const deleteButton=event.target.closest("[data-delete-receipt]");
    if(openButton){
      const doc=documents.find(item=>item.id===openButton.dataset.openReceipt);
      if(!doc)return;
      const previewWindow=window.open("about:blank","_blank");
      if(!previewWindow){feedback.textContent="Der Browser hat das neue Fenster blockiert. Erlaube Pop-ups für JF Finanzen und versuche es erneut.";return;}
      openButton.disabled=true;openButton.textContent="Wird geöffnet …";
      const {data,error}=await supabase.storage.from(BUCKET).createSignedUrl(doc.storage_path,300);
      openButton.disabled=false;openButton.textContent="Öffnen";
      if(error){previewWindow.close();feedback.textContent="Der Beleg konnte nicht geöffnet werden: "+error.message;return;}
      previewWindow.location.href=data.signedUrl;
      return;
    }
    if(deleteButton){
      pendingDelete=documents.find(item=>item.id===deleteButton.dataset.deleteReceipt)||null;
      if(!pendingDelete)return;
      main.querySelector("#receiptDeleteName").textContent=pendingDelete.file_name+" wird dauerhaft aus dem Speicher entfernt.";
      deleteDialog.showModal();
    }
  });

  main.querySelector("#confirmReceiptDelete").addEventListener("click",async event=>{
    event.preventDefault();
    if(!pendingDelete)return;
    const button=event.currentTarget;
    button.disabled=true;button.textContent="Wird gelöscht …";feedback.textContent="";
    const removed=await supabase.storage.from(BUCKET).remove([pendingDelete.storage_path]);
    if(removed.error){feedback.textContent="Datei konnte nicht gelöscht werden: "+removed.error.message;button.disabled=false;button.textContent="Dauerhaft löschen";return;}
    const deleted=await supabase.from("jff_documents").delete().eq("id",pendingDelete.id).eq("organization_id",orgId);
    if(deleted.error){feedback.textContent="Die Datei wurde entfernt, der Datenbankeintrag konnte aber nicht gelöscht werden: "+deleted.error.message;button.disabled=false;button.textContent="Dauerhaft löschen";return;}
    pendingDelete=null;button.disabled=false;button.textContent="Dauerhaft löschen";deleteDialog.close();await load();
  });

  try{await load();}
  catch(error){list.innerHTML=`<div class="empty-state compact-empty"><strong>Belege konnten nicht geladen werden</strong><p>${safe(error.message||"Unbekannter Fehler")}</p><button class="secondary-button" id="retryReceipts">Erneut laden</button></div>`;list.querySelector("#retryReceipts")?.addEventListener("click",()=>load().catch(err=>{list.innerHTML=`<p class="form-error">${safe(err.message)}</p>`;}));}
}
