import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

// Supabase derives the same localStorage key used by JF Manager from the
// shared project URL. No PIN or password is copied into JF Finanzen.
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

  // Organization names are exposed only through a server-side, role-checked RPC.
  const { data: organization, error: organizationError } = await supabase.rpc("jff_get_organization_context");
  if (organizationError) throw organizationError;
  if (!organization?.id) return { status: "organization_inactive", profile };

  return { status: "authorized", session, profile, organization };
}

export async function refreshAuthState() {\n  const state = await loadIdentity().catch(error => ({ status: "error", error }));\n  window.JFF_AUTH_STATE = state;\n  window.dispatchEvent(new CustomEvent("jff:auth-ready", { detail: state }));\n  return state;\n}\n\nexport const authReady = loadIdentity()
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
