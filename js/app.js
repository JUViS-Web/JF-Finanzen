const navButtons = [...document.querySelectorAll("[data-page]")];
const main = document.querySelector("#mainContent");
const defaultView = main.innerHTML;
const titles = {dashboard:"Übersicht",bookings:"Buchungen",accounts:"Konten",receipts:"Belege",budgets:"Haushaltsplanung",events:"Veranstaltungen",donations:"Spenden",audits:"Kassenprüfung",reports:"Auswertungen",settings:"Einstellungen"};
function showPage(page){
  navButtons.forEach(button=>button.classList.toggle("active",button.dataset.page===page));
  if(page==="dashboard"){main.innerHTML=defaultView;wireActions();return;}
  main.innerHTML = `<div class="page-heading"><div><p class="eyebrow">JF FINANZEN</p><h1>${titles[page]||"Übersicht"}</h1><p class="muted">Dieser Arbeitsbereich wird schrittweise umgesetzt.</p></div>${page==="bookings"?'<button class="primary-button" id="newBooking">＋ Neue Buchung</button>':""}</div><section class="panel"><div class="empty-state"><span class="empty-icon">▤</span><strong>${titles[page]||"Bereich"}</strong><p>Die Oberfläche ist vorbereitet. Datenbankanbindung und Funktionen folgen in den nächsten Entwicklungsschritten.</p></div></section><footer>JF Finanzen <span>•</span> Entwicklungsstand</footer>`;
  wireActions();
}
function wireActions(){
  document.querySelectorAll("[data-page]").forEach(button=>button.addEventListener("click",()=>showPage(button.dataset.page)));
  document.querySelector("#newBooking")?.addEventListener("click",()=>document.querySelector("#bookingDialog")?.showModal());
}
navButtons.forEach(button=>button.addEventListener("click",()=>showPage(button.dataset.page)));
document.querySelector("#themeToggle")?.addEventListener("click",()=>document.body.classList.toggle("dark"));
document.querySelector("#newBooking")?.addEventListener("click",()=>document.querySelector("#bookingDialog")?.showModal());
if("serviceWorker" in navigator && location.protocol!=="file:"){window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));}
