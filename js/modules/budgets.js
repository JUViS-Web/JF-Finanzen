import { supabase } from "../auth.js";

const euro = value => new Intl.NumberFormat("de-DE",{style:"currency",currency:"EUR"}).format(Number(value||0));
const safe = value => String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const directionLabel = value => value==="expense"?"Ausgabe":"Einnahme";

async function loadData(orgId){
  const [years,budgets,items,categories,transactions]=await Promise.all([
    supabase.from("jff_fiscal_years").select("id,name,start_date,end_date,status,is_default").eq("organization_id",orgId).order("start_date",{ascending:false}),
    supabase.from("jff_budgets").select("id,fiscal_year_id,name,notes,created_at").eq("organization_id",orgId).order("created_at"),
    supabase.from("jff_budget_items").select("id,budget_id,category_id,planned_amount,notes").eq("organization_id",orgId),
    supabase.from("jff_categories").select("id,name,direction,is_system,is_active,sort_order").eq("organization_id",orgId).order("sort_order").order("name"),
    supabase.from("jff_transactions").select("id,fiscal_year_id,category_id,transaction_type,status,amount,booking_date").eq("organization_id",orgId).eq("status","booked")
  ]);
  for(const result of [years,budgets,items,categories,transactions])if(result.error)throw result.error;
  let fiscalYears=years.data||[];
  if(!fiscalYears.length){
    const y=new Date().getFullYear();
    const {data,error}=await supabase.from("jff_fiscal_years").insert({organization_id:orgId,name:"Kalenderjahr "+y,start_date:y+"-01-01",end_date:y+"-12-31",status:"open",is_default:true}).select("id,name,start_date,end_date,status,is_default").single();
    if(error)throw error;
    fiscalYears=[data];
  }
  return {years:fiscalYears,budgets:budgets.data||[],items:items.data||[],categories:categories.data||[],transactions:transactions.data||[]};
}

export async function renderBudgets(main,authState){
  main.innerHTML=`<div class="page-heading"><div><p class="eyebrow">FINANZVERWALTUNG</p><h1>Haushaltsplanung</h1><p class="muted">Jahresbudget planen und geplante Beträge mit den tatsächlichen Buchungen vergleichen.</p></div><button class="primary-button" id="addBudgetItem">＋ Budgetposition</button></div>
  <div id="budgetContent"><section class="panel"><div class="empty-state"><strong>Haushaltsplanung wird geladen …</strong></div></section></div>
  <footer>JF Finanzen <span>•</span> Alle Beträge in Euro</footer>
  <dialog id="budgetItemDialog" class="modal account-modal"><form id="budgetItemForm"><div class="modal-head"><div><p class="eyebrow">HAUSHALTSPLAN</p><h2 id="budgetItemTitle">Budgetposition</h2></div><button type="button" class="icon-button" id="closeBudgetItem">×</button></div><label>Bereich / Kategorie<select name="category_id" id="budgetCategory" required></select></label><label>Geplanter Betrag (€)<input name="planned_amount" type="number" min="0.01" max="999999999999" step="0.01" required placeholder="0,00"></label><label>Notiz (optional)<textarea name="notes" rows="2" maxlength="1000" placeholder="z. B. jährliche Grundausstattung"></textarea></label><p class="form-error" id="budgetItemError" role="alert"></p><div class="modal-actions"><button type="button" class="secondary-button" id="cancelBudgetItem">Abbrechen</button><button type="submit" class="primary-button" id="saveBudgetItem">Speichern</button></div></form></dialog>
  <dialog id="budgetCategoryDialog" class="modal account-modal"><form id="budgetCategoryForm"><div class="modal-head"><div><p class="eyebrow">KATEGORIEN</p><h2 id="budgetCategoryTitle">Neue Kategorie</h2></div><button type="button" class="icon-button" id="closeBudgetCategory">×</button></div><label>Kategoriename<input name="name" maxlength="80" required placeholder="z. B. Zeltlager"></label><label>Art<select name="direction" required><option value="expense">Ausgabenkategorie</option><option value="income">Einnahmekategorie</option></select></label><p class="form-error" id="budgetCategoryError" role="alert"></p><div class="modal-actions"><button type="button" class="secondary-button" id="cancelBudgetCategory">Abbrechen</button><button type="submit" class="primary-button" id="saveBudgetCategory">Speichern</button></div></form></dialog>
  <dialog id="budgetDeleteDialog" class="modal confirm-modal"><form method="dialog"><div class="modal-head"><div><p class="eyebrow">HAUSHALTSPLAN</p><h2>Budgetposition entfernen?</h2></div><button class="icon-button" aria-label="Schließen">×</button></div><p class="muted" id="budgetDeleteText"></p><p class="form-error" id="budgetDeleteError" role="alert"></p><div class="modal-actions"><button class="secondary-button" value="cancel">Abbrechen</button><button class="primary-button danger-action" id="confirmBudgetDelete" value="confirm">Entfernen</button></div></form></dialog>`;
  const content=main.querySelector("#budgetContent");
  const itemDialog=main.querySelector("#budgetItemDialog");
  const itemForm=main.querySelector("#budgetItemForm");
  const categoryDialog=main.querySelector("#budgetCategoryDialog");
  const categoryForm=main.querySelector("#budgetCategoryForm");
  let data=null,selectedYearId=null,activeTab="plan",editingItemId=null,editingCategoryId=null,pendingDelete=null;

  function chosenYear(){return data.years.find(y=>y.id===selectedYearId)||data.years[0];}
  function chosenBudget(){return data.budgets.find(b=>b.fiscal_year_id===selectedYearId)||null;}
  async function ensureBudget(){
    let budget=chosenBudget();
    if(budget)return budget;
    const year=chosenYear();
    const {data:created,error}=await supabase.from("jff_budgets").insert({organization_id:authState.organization.id,fiscal_year_id:year.id,name:"Haushaltsplan "+year.name,notes:null,created_by:authState.session.user.id}).select("id,fiscal_year_id,name,notes,created_at").single();
    if(error)throw error;
    data.budgets.push(created);
    return created;
  }
  function totals(){
    const budget=chosenBudget();
    const rows=data.items.filter(i=>i.budget_id===budget?.id);
    const categoryMap=new Map(data.categories.map(c=>[c.id,c]));
    const actualMap=new Map();
    for(const t of data.transactions){
      if(t.fiscal_year_id!==selectedYearId||!t.category_id)continue;
      actualMap.set(t.category_id,(actualMap.get(t.category_id)||0)+Number(t.amount));
    }
    const planned={expense:0,income:0},actual={expense:0,income:0};
    for(const row of rows){
      const category=categoryMap.get(row.category_id);
      if(!category)continue;
      planned[category.direction]+=Number(row.planned_amount);
    }
    for(const [id,amount] of actualMap){
      const category=categoryMap.get(id);
      if(category)actual[category.direction]+=amount;
    }
    return {rows,categoryMap,actualMap,planned,actual};
  }
  function renderPlan(){
    const year=chosenYear(),summary=totals();
    const activeExpense=data.categories.filter(c=>c.is_active&&c.direction==="expense");
    const activeIncome=data.categories.filter(c=>c.is_active&&c.direction==="income");
    const rows=summary.rows.slice().sort((a,b)=>(summary.categoryMap.get(a.category_id)?.name||"").localeCompare(summary.categoryMap.get(b.category_id)?.name||"","de"));
    const remaining=summary.planned.expense-summary.actual.expense;
    content.innerHTML=`<div class="budget-toolbar"><label>Haushaltsjahr<select id="budgetYear">${data.years.map(y=>`<option value="${y.id}" ${y.id===selectedYearId?"selected":""}>${safe(y.name)}${y.status!=="open"?" · "+safe(y.status):""}</option>`).join("")}</select></label><div class="budget-tabs"><button class="budget-tab ${activeTab==="plan"?"active":""}" data-budget-tab="plan">Haushaltsplan</button><button class="budget-tab ${activeTab==="categories"?"active":""}" data-budget-tab="categories">Kategorien</button></div></div>
    <section class="summary-grid budget-metrics">
      <article class="metric-card"><span class="metric-label">Geplante Ausgaben</span><strong class="metric-value">${euro(summary.planned.expense)}</strong><span class="metric-note">Summe aller Ausgabenkategorien</span></article>
      <article class="metric-card"><span class="metric-label">Tatsächliche Ausgaben</span><strong class="metric-value">${euro(summary.actual.expense)}</strong><span class="metric-note">Gebuchte Ausgaben mit Kategorie</span></article>
      <article class="metric-card"><span class="metric-label">${remaining>=0?"Noch verfügbar":"Budget überschritten"}</span><strong class="metric-value ${remaining<0?"negative":"positive"}">${euro(Math.abs(remaining))}</strong><span class="metric-note">${remaining>=0?"Geplant abzüglich tatsächlich":"Tatsächlich über dem Plan"}</span></article>
      <article class="metric-card"><span class="metric-label">Geplanter Überschuss</span><strong class="metric-value ${summary.planned.income-summary.planned.expense>=0?"positive":"negative"}">${euro(summary.planned.income-summary.planned.expense)}</strong><span class="metric-note">Geplante Einnahmen minus Ausgaben</span></article>
    </section>
    ${activeTab==="plan"?`<section class="panel"><div class="panel-heading"><div><h2>Ausgabenplanung</h2><p class="muted">Die tatsächlichen Werte stammen aus gebuchten Ausgaben mit passender Kategorie.</p></div><button class="text-button" id="newExpenseItem">＋ Ausgabe planen</button></div>
    ${renderBudgetTable(rows.filter(r=>summary.categoryMap.get(r.category_id)?.direction==="expense"),summary,"expense")}
    </section>
    <section class="panel"><div class="panel-heading"><div><h2>Einnahmenplanung</h2><p class="muted">Freiwillig: Einnahmen können geplant werden, müssen aber nicht.</p></div><button class="text-button" id="newIncomeItem">＋ Einnahme planen</button></div>
    ${renderBudgetTable(rows.filter(r=>summary.categoryMap.get(r.category_id)?.direction==="income"),summary,"income")}
    </section>
    <section class="panel budget-result-panel"><div><p class="eyebrow">JAHRESERGEBNIS</p><h2>Planung gegenüber Ist-Stand</h2><p class="muted">Nur gebuchte Buchungen fließen in die tatsächlichen Werte ein.</p></div><div class="budget-result-grid"><div><span>Geplante Einnahmen</span><strong>${euro(summary.planned.income)}</strong></div><div><span>Geplante Ausgaben</span><strong>${euro(summary.planned.expense)}</strong></div><div><span>Ist-Einnahmen</span><strong>${euro(summary.actual.income)}</strong></div><div><span>Ist-Ausgaben</span><strong>${euro(summary.actual.expense)}</strong></div><div class="result-total"><span>Geplanter Saldo</span><strong>${euro(summary.planned.income-summary.planned.expense)}</strong></div><div class="result-total"><span>Aktueller Saldo</span><strong>${euro(summary.actual.income-summary.actual.expense)}</strong></div></div></section>
    ${!activeExpense.length?'<section class="notice-panel"><strong>Noch keine Ausgabenkategorien vorhanden</strong><p>Lege zuerst Kategorien wie Zeltlager, Wettbewerbe, Bekleidung oder Verpflegung an.</p><button class="secondary-button" id="goBudgetCategories">Kategorien verwalten</button></section>':""}
    `:`<section class="panel"><div class="panel-heading"><div><h2>Kategorien verwalten</h2><p class="muted">Einnahmen und Ausgaben werden getrennt geführt. Deaktivierte Kategorien bleiben in alten Haushaltsplänen sichtbar.</p></div><button class="primary-button" id="newBudgetCategory">＋ Kategorie</button></div>
    ${["expense","income"].map(direction=>{const list=data.categories.filter(c=>c.direction===direction);return `<h3 class="budget-category-heading">${direction==="expense"?"Ausgabenkategorien":"Einnahmekategorien"}</h3>${list.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Kategorie</th><th>Status</th><th>Aktionen</th></tr></thead><tbody>${list.map(c=>`<tr><td><strong>${safe(c.name)}</strong></td><td><span class="status-pill ${c.is_active?"":"inactive"}">${c.is_active?"Aktiv":"Deaktiviert"}</span></td><td><button class="table-action" data-edit-category="${c.id}">Bearbeiten</button><button class="table-action ${c.is_active?"danger-action":""}" data-toggle-category="${c.id}">${c.is_active?"Deaktivieren":"Aktivieren"}</button></td></tr>`).join("")}</tbody></table></div>`:'<p class="muted">Noch keine Kategorien angelegt.</p>'}`;}).join("")}</section>`}
    <p class="dashboard-footer">Haushaltsjahr: ${safe(year.name)} · ${safe(year.start_date)} bis ${safe(year.end_date)}. Alle Beträge in Euro.</p>`;
    content.querySelector("#budgetYear").addEventListener("change",e=>{selectedYearId=e.target.value;render();});
    content.querySelectorAll("[data-budget-tab]").forEach(b=>b.addEventListener("click",()=>{activeTab=b.dataset.budgetTab;render();}));
    content.querySelector("#newExpenseItem")?.addEventListener("click",()=>openItem("expense"));
    content.querySelector("#newIncomeItem")?.addEventListener("click",()=>openItem("income"));
    content.querySelector("#goBudgetCategories")?.addEventListener("click",()=>{activeTab="categories";render();});
    content.querySelector("#newBudgetCategory")?.addEventListener("click",()=>openCategory());
    content.querySelectorAll("[data-edit-category]").forEach(b=>b.addEventListener("click",()=>openCategory(data.categories.find(c=>c.id===b.dataset.editCategory))));
    content.querySelectorAll("[data-toggle-category]").forEach(b=>b.addEventListener("click",()=>toggleCategory(data.categories.find(c=>c.id===b.dataset.toggleCategory))));
    content.querySelectorAll("[data-edit-budget-item]").forEach(b=>b.addEventListener("click",()=>openItem(null,summary.rows.find(r=>r.id===b.dataset.editBudgetItem))));
    content.querySelectorAll("[data-delete-budget-item]").forEach(b=>b.addEventListener("click",()=>askDelete(summary.rows.find(r=>r.id===b.dataset.deleteBudgetItem))));
  }
  function renderBudgetTable(rows,summary,direction){
    if(!rows.length)return '<div class="empty-state compact-empty"><strong>Noch keine Positionen geplant</strong><p>Füge Kategorien hinzu und lege anschließend die geplanten Beträge fest.</p></div>';
    return `<div class="table-wrap"><table class="data-table budget-table"><thead><tr><th>Kategorie</th><th>Geplant</th><th>Tatsächlich</th><th>${direction==="expense"?"Verfügbar / Überschritten":"Abweichung"}</th><th>Aktionen</th></tr></thead><tbody>${rows.map(r=>{const c=summary.categoryMap.get(r.category_id),actual=summary.actualMap.get(r.category_id)||0,plan=Number(r.planned_amount),diff=plan-actual;return `<tr><td><strong>${safe(c?.name||"Kategorie nicht mehr vorhanden")}</strong>${r.notes?`<small>${safe(r.notes)}</small>`:""}${c&&!c.is_active?'<small>Kategorie deaktiviert</small>':""}</td><td class="balance-cell">${euro(plan)}</td><td>${euro(actual)}</td><td class="${diff<0?"negative":"positive"}">${direction==="expense"?(diff<0?"Überschritten: ":"Verfügbar: "):"Differenz: "}${euro(Math.abs(diff))}</td><td><button class="table-action" data-edit-budget-item="${r.id}">Bearbeiten</button><button class="table-action danger-action" data-delete-budget-item="${r.id}">Entfernen</button></td></tr>`;}).join("")}</tbody></table></div>`;
  }
  function render(){renderPlan();}
  function openItem(direction=null,row=null){
    editingItemId=row?.id||null;
    const currentCategory=row?data.categories.find(c=>c.id===row.category_id):null;
    const wantedDirection=direction||currentCategory?.direction||"expense";
    const options=data.categories.filter(c=>c.is_active&&(row?true:c.direction===wantedDirection));
    itemForm.elements.category_id.innerHTML=options.map(c=>`<option value="${c.id}">${safe(c.name)} · ${directionLabel(c.direction)}</option>`).join("");
    if(row){
      itemForm.elements.category_id.value=row.category_id;
      itemForm.elements.planned_amount.value=Number(row.planned_amount).toFixed(2);
      itemForm.elements.notes.value=row.notes||"";
    }else{
      itemForm.reset();
      itemForm.elements.category_id.innerHTML=options.map(c=>`<option value="${c.id}">${safe(c.name)}</option>`).join("");
      if(!options.length){itemDialog.close();activeTab="categories";render();openCategory(null,wantedDirection);return;}
      itemForm.elements.category_id.value=options[0].id;
    }
    main.querySelector("#budgetItemTitle").textContent=row?"Budgetposition bearbeiten":"Budgetposition hinzufügen";
    main.querySelector("#budgetItemError").textContent="";
    itemDialog.showModal();
  }
  function openCategory(row=null,direction="expense"){
    editingCategoryId=row?.id||null;
    categoryForm.reset();
    if(row){categoryForm.elements.name.value=row.name;categoryForm.elements.direction.value=row.direction;}else{categoryForm.elements.direction.value=direction;}
    main.querySelector("#budgetCategoryTitle").textContent=row?"Kategorie bearbeiten":"Neue Kategorie";
    main.querySelector("#budgetCategoryError").textContent="";
    categoryDialog.showModal();
  }
  async function toggleCategory(category){
    if(!category)return;
    const next=!category.is_active;
    const {error}=await supabase.from("jff_categories").update({is_active:next}).eq("id",category.id).eq("organization_id",authState.organization.id);
    if(error){alert("Kategorie konnte nicht geändert werden: "+error.message);return;}
    await refresh();
  }
  function askDelete(row){
    if(!row)return;
    pendingDelete=row;
    main.querySelector("#budgetDeleteText").textContent="Die Budgetposition „"+(data.categories.find(c=>c.id===row.category_id)?.name||"Kategorie")+"“ wird aus diesem Haushaltsplan entfernt. Die Buchungen bleiben unverändert.";
    main.querySelector("#budgetDeleteError").textContent="";
    main.querySelector("#budgetDeleteDialog").showModal();
  }
  async function refresh(){
    content.innerHTML='<section class="panel"><div class="empty-state"><strong>Haushaltsplanung wird geladen …</strong></div></section>';
    try{
      data=await loadData(authState.organization.id);
      if(!selectedYearId)selectedYearId=data.years.find(y=>y.is_default&&y.status==="open")?.id||data.years.find(y=>y.status==="open")?.id||data.years[0]?.id;
      render();
    }catch(error){
      content.innerHTML=`<section class="panel"><div class="empty-state"><strong>Haushaltsplanung konnte nicht geladen werden</strong><p>${safe(error.message||"Unbekannter Fehler")}</p><button class="secondary-button" id="retryBudget">Erneut laden</button></div></section>`;
      content.querySelector("#retryBudget")?.addEventListener("click",refresh);
    }
  }
  main.querySelector("#addBudgetItem").addEventListener("click",()=>openItem("expense"));
  main.querySelector("#closeBudgetItem").addEventListener("click",()=>itemDialog.close());
  main.querySelector("#cancelBudgetItem").addEventListener("click",()=>itemDialog.close());
  itemForm.addEventListener("submit",async event=>{
    event.preventDefault();
    if(!itemForm.reportValidity())return;
    const button=main.querySelector("#saveBudgetItem"),errorEl=main.querySelector("#budgetItemError");
    const values=Object.fromEntries(new FormData(itemForm).entries()),amount=Number(values.planned_amount);
    if(!Number.isFinite(amount)||amount<=0){errorEl.textContent="Bitte gib einen Betrag größer als 0 ein.";return;}
    button.disabled=true;button.textContent="Wird gespeichert …";errorEl.textContent="";
    let budget,result;
    try{
      budget=await ensureBudget();
      const payload={organization_id:authState.organization.id,budget_id:budget.id,category_id:values.category_id,planned_amount:Math.round(amount*100)/100,notes:values.notes.trim()||null};
      result=editingItemId?await supabase.from("jff_budget_items").update({category_id:payload.category_id,planned_amount:payload.planned_amount,notes:payload.notes}).eq("id",editingItemId).eq("organization_id",authState.organization.id):await supabase.from("jff_budget_items").insert(payload);
    }catch(error){result={error};}
    button.disabled=false;button.textContent="Speichern";
    if(result?.error){errorEl.textContent=result.error.message;return;}
    itemDialog.close();await refresh();
  });
  main.querySelector("#closeBudgetCategory").addEventListener("click",()=>categoryDialog.close());
  main.querySelector("#cancelBudgetCategory").addEventListener("click",()=>categoryDialog.close());
  categoryForm.addEventListener("submit",async event=>{
    event.preventDefault();
    if(!categoryForm.reportValidity())return;
    const values=Object.fromEntries(new FormData(categoryForm).entries()),button=main.querySelector("#saveBudgetCategory"),errorEl=main.querySelector("#budgetCategoryError");
    button.disabled=true;button.textContent="Wird gespeichert …";errorEl.textContent="";
    const payload={name:values.name.trim(),direction:values.direction};
    const result=editingCategoryId?await supabase.from("jff_categories").update(payload).eq("id",editingCategoryId).eq("organization_id",authState.organization.id):await supabase.from("jff_categories").insert({...payload,organization_id:authState.organization.id,sort_order:0,is_system:false,is_active:true});
    button.disabled=false;button.textContent="Speichern";
    if(result.error){errorEl.textContent=result.error.message;return;}
    categoryDialog.close();await refresh();
  });
  main.querySelector("#confirmBudgetDelete").addEventListener("click",async event=>{
    event.preventDefault();if(!pendingDelete)return;
    const button=event.currentTarget;button.disabled=true;button.textContent="Wird entfernt …";
    const {error}=await supabase.from("jff_budget_items").delete().eq("id",pendingDelete.id).eq("organization_id",authState.organization.id);
    button.disabled=false;button.textContent="Entfernen";
    if(error){main.querySelector("#budgetDeleteError").textContent=error.message;return;}
    pendingDelete=null;main.querySelector("#budgetDeleteDialog").close();await refresh();
  });
  await refresh();
}
