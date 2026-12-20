import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

// Verwendet dieselbe Supabase-Sitzung und dieselbe serverseitige PIN-Prüfung
// wie JF Manager. Der PIN wird weder gespeichert noch clientseitig geprüft.
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

async function loadIdentity() {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const session = sessionData.session;
  if (!session) return { status: "signed_out" };

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id,display_name,role,is_active,organization_id")
    .eq("id", session.user.id)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile || profile.is_active !== true) return { status: "inactive" };

  const allowedRoles = ["admin", "jf_wart", "jf_stellvertreter"];
  if (!allowedRoles.includes(profile.role)) return { status: "forbidden", profile };
  if (!profile.organization_id) return { status: "no_organization", profile };

  const { data: membership, error: membershipError } = await supabase
    .from("jf_platform_memberships")
    .select("organization_id")
    .eq("user_id", session.user.id)
    .eq("organization_id", profile.organization_id)
    .eq("is_active", true)
    .maybeSingle();
  if (membershipError) throw membershipError;
  if (!membership) return { status: "no_membership", profile };

  const { data: organization, error: organizationError } = await supabase.rpc("jff_get_organization_context");
  if (organizationError) throw organizationError;
  if (!organization?.id) return { status: "organization_inactive", profile };

  return { status: "authorized", session, profile, organization };
}

export async function loginWithPin(pin) {
  const cleanPin = String(pin || "");
  if (!/^[\p{L}\p{N}]{4,12}$/u.test(cleanPin)) {
    return { status: "login_error", message: "Bitte gib deinen gültigen JF-Manager-PIN ein (4–12 Zeichen)." };
  }

  const { data, error } = await supabase.functions.invoke("jf-manager-pin-auth", {
    body: { action: "login", pin: cleanPin, organization_slug: "ocholt-howiek" }
  });

  if (error || !data?.session?.access_token || !data?.session?.refresh_token) {
    let detail = data?.error || "";
    if (!detail && error?.context) {
      try {
        const response = error.context;
        const body = typeof response.json === "function" ? await response.clone().json() : null;
        detail = body?.error || body?.message || "";
      } catch {}
    }
    return { status: "login_error", message: detail || error?.message || "Der PIN ist nicht korrekt oder für JF Manager nicht freigeschaltet." };
  }

  const { data: sessionData, error: sessionError } = await supabase.auth.setSession({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token
  });
  if (sessionError || !sessionData.session) {
    return { status: "login_error", message: "Die Sitzung konnte nicht hergestellt werden: " + (sessionError?.message || "Keine gültige Sitzung erhalten.") };
  }

  return refreshAuthState();
}

export async function refreshAuthState() {
  const state = await loadIdentity().catch(error => ({ status: "error", error }));
  window.JFF_AUTH_STATE = state;
  window.dispatchEvent(new CustomEvent("jff:auth-ready", { detail: state }));
  return state;
}

export const authReady = loadIdentity()
  .then(state => {
    window.JFF_AUTH_STATE = state;
    window.dispatchEvent(new CustomEvent("jff:auth-ready", { detail: state }));
    return state;
  })
  .catch(error => {
    console.error("JF Finanzen Anmeldung:", error);
    const state = { status: "error", error };
    window.JFF_AUTH_STATE = state;
    window.dispatchEvent(new CustomEvent("jff:auth-ready", { detail: state }));
    return state;
  });

supabase.auth.onAuthStateChange((event, session) => {
  if (event === "SIGNED_OUT" || (event === "TOKEN_REFRESHED" && !session)) {
    window.JFF_AUTH_STATE = { status: "signed_out" };
    window.dispatchEvent(new CustomEvent("jff:auth-changed", { detail: window.JFF_AUTH_STATE }));
  }
});
