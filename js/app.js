import { authReady, refreshAuthState, supabase } from "./auth.js";
import { renderAccounts } from "./modules/accounts.js";

const navButtons = [...document.querySelectorAll("[data-page]")];
const main = document.querySelector("#mainContent");
const defaultView = main.innerHTML;
const titles = {dashboard:"Übersicht",bookings:"Buchungen",accounts:"Konten",receipts:"Belege",budgets:"Haushaltsplanung",events:"Veranstaltungen",donations:"Spenden",audits:"Kassenprüfung",reports:"Auswertungen",settings:"Einstellungen"};
const managerUrl = "https://juvis-web.github.io/JF-Manager/";

function showAuthGate(state) {
  document.body.classList.add("auth-mode");
  document.querySelector("#logoutButton").hidden = true;
  const messages = {
    signed_out: "Du bist noch nicht angemeldet. Die Anmeldung und PIN-Prüfung erfolgen zentral über JF Manager.",
    inactive: "Dein JF-Manager-Konto ist nicht aktiv. Bitte wende dich an die zuständige Administration.",
    forbidden: "Deine JF-Manager-Rolle ist für JF Finanzen nicht freigeschaltet. Zugriff haben nur Admin, Jugendfeuerwehrwart und stellvertretender Jugendfeuerwehrwart.",
    no_organization: "Deinem Profil ist aktuell keine Jugendfeuerwehr zugeordnet.",
    no_membership: "Für deine Jugendfeuerwehr wurde keine aktive Organisationsmitgliedschaft gefunden.",
    organization_inactive: "Die zugeordnete Jugendfeuerwehr ist derzeit nicht aktiv.",
    error: "Die Anmeldung konnte nicht geprüft werden. Bitte versuche es erneut."
  };
  main.innerHTML = `<section class="login-panel"><div class="login-mark">JF</div><p class="eyebrow">SICHERER ZUGANG</p><h1>Bei JF Finanzen anmelden</h1><p class="login-description">${messages[state.status] || messages.error}</p><a class="primary-button login-link" href="${managerUrl}">JF Manager öffnen</a><button class="secondary-button" id="checkLogin">Anmeldung erneut prüfen</button><p class="login-hint">Deine Anmeldung wird über JF Manager verwaltet. JF Finanzen speichert weder deine PIN noch ein separates Passwort.</p></section>`;
  navButtons.forEach(button => button.disabled = true);
  document.querySelector(".topbar-meta span:last-of-type").textContent = "Nicht angemeldet";
  document.querySelector(".connection-dot").style.background = "#c08a36";
  main.querySelector("#checkLogin").addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = "Sitzung wird geprüft …";
    const nextState = await refreshAuthState();
    if (nextState.status !== "authorized") {
      button.disabled = false;
      button.textContent = "Anmeldung erneut prüfen";
      const description = main.querySelector(".login-description");
      if (description) description.textContent = messages[nextState.status] || messages.error;
    }
  });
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

function showAuthorized(state) {
  document.body.classList.remove("auth-mode");
  window.JFF_AUTH_STATE = state;
  const logoutButton = document.querySelector("#logoutButton");
  if (logoutButton) {
    logoutButton.hidden = false;
    logoutButton.style.display = "inline-flex";
  }
  const orgLabel = document.querySelector(".org-switch strong");
  const userLabel = document.querySelector(".user-chip strong");
  if (orgLabel) orgLabel.textContent = state.organization.name;
  if (userLabel) userLabel.textContent = state.profile.display_name || "Angemeldet";
  document.querySelector(".topbar-meta span:last-of-type").textContent = "Verbunden";
  document.querySelector(".connection-dot").style.background = "#23845b";
  document.querySelector("#logoutButton").hidden = false;
  navButtons.forEach(button => {
    button.disabled = false;
    button.onclick = () => showPage(button.dataset.page);
  });
  document.querySelector("#themeToggle").onclick=()=>document.body.classList.toggle("dark");
  wireActions();
}

document.querySelector("#logoutButton").addEventListener("click",()=>document.querySelector("#logoutDialog").showModal());
document.querySelector("#confirmLogout").addEventListener("click",async event=>{
  event.preventDefault();
  const button=event.currentTarget;
  button.disabled=true;
  button.textContent="Wird abgemeldet …";
  document.querySelector("#logoutError").textContent="";
  const {error}=await supabase.auth.signOut();
  button.disabled=false;
  button.textContent="Jetzt abmelden";
  if(error) {
    document.querySelector("#logoutError").textContent="Abmeldung fehlgeschlagen: "+error.message;
    return;
  }
  document.querySelector("#logoutDialog").close();
  showAuthGate({status:"signed_out"});
});

const authState = await authReady;
if (authState.status === "authorized") showAuthorized(authState);
else showAuthGate(authState);

window.addEventListener("jff:auth-changed", event => showAuthGate(event.detail));
window.addEventListener("jff:auth-ready", event => {
  if (event.detail.status === "authorized") showAuthorized(event.detail);
});
if("serviceWorker" in navigator && location.protocol!=="file:"){window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));}
