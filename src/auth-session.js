let browserSupabaseClient = null;

function readBrowserSupabaseClientOverride() {
  return globalThis.__TFU_TEST_SUPABASE_CLIENT__ ?? null;
}

function readBrowserSupabaseFactory() {
  const runtime = globalThis.supabase ?? null;

  if (typeof runtime?.createClient !== "function") {
    throw new Error(
      "Supabase browser runtime is missing. Load /node_modules/@supabase/supabase-js/dist/umd/supabase.js before production batch auth.",
    );
  }

  return runtime.createClient;
}

function readBrowserSupabaseConfig() {
  const windowConfig = typeof window !== "undefined" ? window.__APP_CONFIG__ : null;
  const appConfig = windowConfig ?? globalThis.__APP_CONFIG__ ?? null;
  const url = appConfig?.supabaseUrl;
  const anonKey = appConfig?.supabaseAnonKey;

  if (!url || !anonKey) {
    throw new Error(
      "Supabase browser config is missing. Set window.__APP_CONFIG__.supabaseUrl and window.__APP_CONFIG__.supabaseAnonKey before loading batch sessions.",
    );
  }

  return { url, anonKey };
}

export function getBrowserSupabaseClient() {
  const override = readBrowserSupabaseClientOverride();
  if (override) {
    browserSupabaseClient = override;
    return browserSupabaseClient;
  }

  if (browserSupabaseClient) {
    return browserSupabaseClient;
  }

  const { url, anonKey } = readBrowserSupabaseConfig();
  const createClient = readBrowserSupabaseFactory();

  browserSupabaseClient = createClient(url, anonKey, {
    auth: {
      storageKey: "thankfulforyou.supabase.auth",
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
  return browserSupabaseClient;
}

export async function signInWithPassword(email, password) {
  const client = getBrowserSupabaseClient();
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    throw error;
  }

  return data.session;
}

export async function signOutBrowserSession() {
  const client = getBrowserSupabaseClient();
  const { error } = await client.auth.signOut();

  if (error) {
    throw error;
  }
}

export function subscribeToAuthChanges(onChange) {
  const client = getBrowserSupabaseClient();
  const { data } = client.auth.onAuthStateChange((_event, session) => {
    onChange(session);
  });

  return () => data.subscription.unsubscribe();
}

export async function getSignedInSession() {
  const client = getBrowserSupabaseClient();
  const { data, error } = await client.auth.getSession();

  if (error) {
    throw error;
  }

  return data.session;
}

export async function refreshAccessToken() {
  const client = getBrowserSupabaseClient();
  const { data, error } = await client.auth.refreshSession();

  if (error) {
    throw error;
  }

  return data.session?.access_token ?? null;
}

export async function getAccessToken() {
  const session = await getSignedInSession();
  return session?.access_token ?? null;
}

const PASSWORD_SETUP_LINK_TYPES = new Set(["invite", "recovery", "signup", "magiclink", "email"]);

// Reads the result of a Supabase Auth email link (invite or password reset) from the URL.
// Supports both the token_hash query form (used by our email templates) and the
// implicit-flow hash form (#access_token=...&type=invite) that Supabase's default link produces.
export function readAuthEmailLinkFromUrl(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }

  const hash = new URLSearchParams(url.hash.startsWith("#") ? url.hash.slice(1) : url.hash);
  const query = url.searchParams;
  const errorDescription = hash.get("error_description") || query.get("error_description");
  const errorCode = hash.get("error_code") || query.get("error_code") || hash.get("error") || query.get("error");

  if (errorDescription || errorCode) {
    const expired = /expired|otp_expired/i.test(`${errorCode} ${errorDescription}`);
    return {
      kind: "error",
      message: expired
        ? "This invite link has expired or was already used. Ask your admin to send a new invite."
        : (errorDescription || "This sign-in link is not valid.").replace(/\+/g, " "),
    };
  }

  const tokenHash = query.get("token_hash");
  const queryType = query.get("type");
  if (tokenHash && PASSWORD_SETUP_LINK_TYPES.has(queryType)) {
    return { kind: "token_hash", tokenHash, type: queryType };
  }

  const accessToken = hash.get("access_token");
  const refreshToken = hash.get("refresh_token");
  const hashType = hash.get("type");
  if (accessToken && refreshToken) {
    return { kind: "tokens", accessToken, refreshToken, type: hashType || "magiclink" };
  }

  return null;
}

export function stripAuthEmailLinkFromUrl(href) {
  const url = new URL(href);
  for (const key of ["token_hash", "type", "error", "error_code", "error_description"]) {
    url.searchParams.delete(key);
  }
  url.hash = "";
  return `${url.pathname}${url.search}`;
}

export function authEmailLinkNeedsPassword(link) {
  return link?.type === "invite" || link?.type === "recovery";
}

export async function completeAuthEmailLink(link) {
  const client = getBrowserSupabaseClient();
  const { data, error } = link.kind === "token_hash"
    ? await client.auth.verifyOtp({ token_hash: link.tokenHash, type: link.type })
    : await client.auth.setSession({ access_token: link.accessToken, refresh_token: link.refreshToken });

  if (error) {
    throw error;
  }

  return data.session;
}

export async function updateSignedInPassword(password) {
  const client = getBrowserSupabaseClient();
  const { data, error } = await client.auth.updateUser({ password });

  if (error) {
    throw error;
  }

  return data.user;
}
