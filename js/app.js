import { authReady } from "./auth.js";
import { renderAccounts } from "./modules/accounts.js";

const navButtons = [...document.querySelectorAll("[data-page]")];
const main = document.querySelector("#mainContent");
const defaultView = main.innerHTML;
const titles = {dashboard:"Übersicht",bookings:"Buchungen",accounts:"Konten",receipts:"Belege",budgets:"Haushaltsplanung",events:"Veranstaltungen",donations:"Spenden",audits:"Kassenprüfung",reports:"Auswertungen",settings:"Einstellungen"};

function showAuthGate(state) {
  const messages = {
    signed_out: "Bitte melde dich zuerst in JF Manager an. JF Finanzen verwendet dieselbe geschützte Sitzung; eine separate Registrierung oder PIN-Speicherung gibt es hier nicht.",
    inactive: "Dein JF-Manager-Konto ist nicht aktiv.",
    forbidden: "Deine JF-Manager-Rolle ist für JF Finanzen nicht freigeschaltet. Zugriff haben nur Admin, Jugendfeuerwehrwart und stellvertretender Jugendfeuerwehrwart.",
    no_organization: "Deinem Profil ist aktuell keine Jugendfeuerwehr zugeordnet.",
    no_membership: "Für deine Jugendfeuerwehr wurde keine aktive Organisationsmitgliedschaft gefunden.",
    organization_inactive: "Die zugeordnete Jugendfeuerwehr ist derzeit nicht aktiv.",
    error: "Die Anmeldung konnte nicht geprüft werden. Bitte lade die Seite erneut."
  };
  main.innerHTML = `<section class="panel auth-gate"><div class="empty-state"><span class="empty-icon">⌑</span><strong>Zugriff auf JF Finanzen</strong><p>${messages[state.status] || messages.error}</p><a class="primary-button auth-link" href="https://juvis-web.github.io/JF-Digital/">Zu JF Manager wechseln</a></div></section>`;
  navButtons.forEach(button => button.disabled = true);
  document.querySelector(".topbar-meta span:last-of-type").textContent = "Nicht angemeldet";
  document.querySelector(".connection-dot").style.background = "#c08a36";
}

async function showPage(page){
  navButtons.forEach(button=>button.classList.toggle("active",button.dataset.page===page));
  if(page==="accounts"){ await renderAccounts(main, window.JFF_AUTH_STATE); return; }
  if(page==="dashboard"){main.innerHTML=defaultView;wireActions();return;}
  main.innerHTML = `<div class="page-heading"><div><p class="eyebrow">JF FINANZEN</p><h1>${titles[page]||"Übersicht"}</h1><p class="muted">Dieser Arbeitsbereich wird schrittweise umgesetzt.</p></div>${page==="bookings"?'<button class="primary-button" id="newBooking">＋ Neue Buchung</button>':""}</div><section class="panel"><div class="empty-state"><span class="empty-icon">▤</span><strong>${titles[page]||"Bereich"}</strong><p>Die Oberfläche ist vorbereitet. Datenbankanbindung und Funktionen folgen in den nächsten Entwicklungsschritten.</p></div></section><footer>JF Finanzen <span>•</span> Entwicklungsstand</footer>`;
  wireActions();
}
function wireActions(){
  document.querySelector("#newBooking")?.addEventListener("click",()=>document.querySelector("#bookingDialog")?.showModal());
}

const authState = await authReady;
if (authState.status !== "authorized") {
  showAuthGate(authState);
} else {
  const orgLabel = document.querySelector(".org-switch strong");
  const userLabel = document.querySelector(".user-chip strong");
  if (orgLabel) orgLabel.textContent = authState.organization.name;
  if (userLabel) userLabel.textContent = authState.profile.display_name || "Angemeldet";
  document.querySelector(".topbar-meta span:last-of-type").textContent = "Verbunden";
  document.querySelector(".connection-dot").style.background = "#23845b";
  navButtons.forEach(button=>button.addEventListener("click",()=>showPage(button.dataset.page)));
  document.querySelector("#themeToggle")?.addEventListener("click",()=>document.body.classList.toggle("dark"));
  wireActions();
}
window.addEventListener("jff:auth-changed", event => showAuthGate(event.detail));
if("serviceWorker" in navigator && location.protocol!=="file:"){window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));}
