import { authReady, loginWithPin, refreshAuthState, supabase } from "./auth.js";
import { renderAccounts } from "./modules/accounts.js";
import { renderDashboard } from "./modules/dashboard.js";
import { renderBookings } from "./modules/bookings.js";
import { renderReceipts } from "./modules/receipts.js";
import { renderBudgets } from "./modules/budgets.js";
import { renderEvents } from "./modules/events.js";
import { renderDonations } from "./modules/donations.js";
import { renderAudits } from "./modules/audits.js";
import { renderReports } from "./modules/reports.js";
import { renderSettings } from "./modules/settings.js";

const navButtons = [...document.querySelectorAll("[data-page]")];
const main = document.querySelector("#mainContent");
const defaultView = main.innerHTML;
const titles = {dashboard:"Übersicht",bookings:"Buchungen",accounts:"Konten",receipts:"Belege",budgets:"Haushaltsplanung",events:"Veranstaltungen",donations:"Spenden",audits:"Kassenprüfung",reports:"Auswertungen",settings:"Einstellungen"};
const managerUrl = "https://juvis-web.github.io/JF-Manager/";

function showAuthGate(state) {
  document.body.classList.add("auth-mode");
  document.querySelector("#logoutButton").hidden = true;
  const messages = {
    signed_out: "Melde dich direkt mit deinem persönlichen JF-Manager-PIN an.",
    inactive: "Dein JF-Manager-Konto ist nicht aktiv. Bitte wende dich an die zuständige Administration.",
    forbidden: "Deine JF-Manager-Rolle ist für JF Finanzen nicht freigeschaltet. Zugriff haben nur Admin, Jugendfeuerwehrwart und stellvertretender Jugendfeuerwehrwart.",
    no_organization: "Deinem Profil ist aktuell keine Jugendfeuerwehr zugeordnet.",
    no_membership: "Für deine Jugendfeuerwehr wurde keine aktive Organisationsmitgliedschaft gefunden.",
    organization_inactive: "Die zugeordnete Jugendfeuerwehr ist derzeit nicht aktiv.",
    error: "Die Anmeldung konnte nicht geprüft werden. Bitte versuche es erneut."
  };
  const description = state.status === "login_error" ? state.message : (messages[state.status] || messages.error);
  main.innerHTML = `<section class="login-panel"><img class="login-brand-logo" src="./assets/jf-finanzen-logo.svg" alt="JF Finanzen"><p class="eyebrow">SICHERER ZUGANG</p><h1>Bei JF Finanzen anmelden</h1><p class="login-description">${description}</p>
    <form id="pinLoginForm" class="pin-login-form">
      <label for="financePin">Persönlicher JF-Manager-PIN</label>
      <input id="financePin" name="pin" type="password" minlength="4" maxlength="12" autocomplete="current-password" autocapitalize="off" spellcheck="false" required placeholder="PIN eingeben">
      <button class="primary-button login-link" id="pinLoginSubmit" type="submit">Anmelden</button>
    </form>
    <button class="secondary-button" id="checkLogin" type="button">Vorhandene Sitzung prüfen</button>
    <p class="login-hint">Es gilt derselbe persönliche PIN wie bei JF Manager. JF Finanzen speichert deinen PIN nicht.</p></section>`;
  navButtons.forEach(button => button.disabled = true);
  document.querySelector(".topbar-meta span:last-of-type").textContent = "Nicht angemeldet";
  document.querySelector(".connection-dot").style.background = "#c08a36";

  main.querySelector("#pinLoginForm").addEventListener("submit", async event => {
    event.preventDefault();
    const input = main.querySelector("#financePin");
    const button = main.querySelector("#pinLoginSubmit");
    button.disabled = true;
    button.textContent = "PIN wird geprüft …";
    const result = await loginWithPin(input.value);
    input.value = "";
    if (result.status !== "authorized") {
      const descriptionNode = main.querySelector(".login-description");
      if (descriptionNode) descriptionNode.textContent = result.message || messages[result.status] || messages.error;
      button.disabled = false;
      button.textContent = "Erneut versuchen";
      input.focus();
    }
  });

  main.querySelector("#checkLogin").addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = "Sitzung wird geprüft …";
    const nextState = await refreshAuthState();
    if (nextState.status !== "authorized") {
      button.disabled = false;
      button.textContent = "Vorhandene Sitzung prüfen";
      const descriptionNode = main.querySelector(".login-description");
      if (descriptionNode) descriptionNode.textContent = messages[nextState.status] || messages.error;
    }
  });
}
async function showPage(page){
  navButtons.forEach(button=>button.classList.toggle("active",button.dataset.page===page));
  if(page==="accounts"){ await renderAccounts(main, window.JFF_AUTH_STATE); return; }
  if(page==="bookings"){ await renderBookings(main, window.JFF_AUTH_STATE, window.JFF_NAV_ACTION||null); window.JFF_NAV_ACTION=null; return; }
  if(page==="receipts"){ await renderReceipts(main, window.JFF_AUTH_STATE); return; }
  if(page==="budgets"){ await renderBudgets(main, window.JFF_AUTH_STATE); return; }
  if(page==="events"){ await renderEvents(main, window.JFF_AUTH_STATE); return; }
  if(page==="donations"){ await renderDonations(main, window.JFF_AUTH_STATE); return; }
  if(page==="audits"){ await renderAudits(main, window.JFF_AUTH_STATE); return; }
  if(page==="reports"){ await renderReports(main, window.JFF_AUTH_STATE); return; }
  if(page==="settings"){ await renderSettings(main, window.JFF_AUTH_STATE); return; }
  if(page==="dashboard"){await renderDashboard(main,window.JFF_AUTH_STATE);return;}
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

  });
  document.querySelector("#themeToggle").onclick=()=>document.body.classList.toggle("dark");
  wireActions();
  void showPage("dashboard");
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

document.addEventListener("click", event => {
  const button=event.target.closest("button[data-page]");
  if(!button || button.disabled)return;
  const page=button.dataset.page;
  if(!titles[page])return;
  event.preventDefault();
  window.JFF_NAV_ACTION=null;
  void showPage(page);
});
window.addEventListener("jff:navigate", event => {
  const page=event.detail?.page;
  if(page && titles[page]) {
    window.JFF_NAV_ACTION=event.detail?.action||null;
    void showPage(page);
  }
});
window.addEventListener("jff:auth-changed", event => showAuthGate(event.detail));
window.addEventListener("jff:auth-ready", event => {
  if (event.detail.status === "authorized") showAuthorized(event.detail);
});
if("serviceWorker" in navigator && location.protocol!=="file:"){window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));}
