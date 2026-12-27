import { API, CLIENT_ID, OWNER } from "./config";

const TOKEN = "blog-admin-token";
const PENDING = "blog-admin-sign-in";
const KNOWN = "blog-admin-known";

interface Pending {
  state: string;
  verifier: string;
  hash: string;
  at: number;
}

const read = <T>(key: string): T | null => {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
};

export function token(): string | null {
  const saved = read<{ token: string; expires: number }>(TOKEN);
  return saved && saved.expires > Date.now() ? saved.token : null;
}

export const forgetToken = () => sessionStorage.removeItem(TOKEN);

/** Someone who signed in here before goes through GitHub and back without seeing a sign-in page. */
export const signedInBefore = () => localStorage.getItem(KNOWN) !== null;

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

const redirectUri = () => location.origin + location.pathname;

export async function signIn(): Promise<never> {
  const pending: Pending = { state: random(), verifier: random(), hash: location.hash, at: Date.now() };
  sessionStorage.setItem(PENDING, JSON.stringify(pending));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pending.verifier))));
  const query = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    state: pending.state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    login: OWNER,
    allow_signup: "false",
  });
  location.assign(`https://github.com/login/oauth/authorize?${query}`);
  return new Promise<never>(() => {});
}

/** Handles GitHub's redirect back to this page. Returns a message when the sign-in failed. */
export async function finishSignIn(): Promise<string | null> {
  const query = new URLSearchParams(location.search);
  if (!query.has("code") && !query.has("error")) return null;
  const pending = read<Pending>(PENDING);
  sessionStorage.removeItem(PENDING);
  history.replaceState(null, "", location.pathname + (pending?.hash ?? ""));

  const fail = (message: string) => {
    localStorage.removeItem(KNOWN);
    return message;
  };
  if (query.has("error")) return fail("GitHub sign-in was cancelled.");
  if (!pending || pending.state !== query.get("state") || Date.now() - pending.at > 600_000) return fail("That sign-in expired. Try again.");
  let response: Response;
  try {
    response = await fetch(`${API}/auth`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: query.get("code"), verifier: pending.verifier }),
    });
  } catch {
    return fail("Couldn't reach the sign-in service. Try again.");
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) return fail(result.error ?? "Sign-in didn't work. Try again.");
  sessionStorage.setItem(TOKEN, JSON.stringify({ token: result.token, expires: Date.now() + (result.expiresIn - 60) * 1000 }));
  localStorage.setItem(KNOWN, "1");
  return null;
}
