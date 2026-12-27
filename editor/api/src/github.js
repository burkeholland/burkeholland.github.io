const OWNER_ID = 686963;

const clientId = process.env.GITHUB_CLIENT_ID;
const clientSecret = process.env.GITHUB_CLIENT_SECRET;

export async function exchangeCode(code, verifier) {
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      code_verifier: verifier,
      redirect_uri: process.env.REDIRECT_URI,
    }),
  });
  const result = await response.json().catch(() => ({}));
  if (!result.access_token) return null;
  // The refresh token stays here, unused: signing in again is one silent redirect.
  return { token: result.access_token, expiresIn: result.expires_in ?? 28800 };
}

/** Asks GitHub whether this token was issued by our app, and to the blog's owner. */
export async function isOwner(token) {
  const response = await fetch(`https://api.github.com/applications/${clientId}/token`, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      "Content-Type": "application/json",
      "User-Agent": "blog-admin",
    },
    body: JSON.stringify({ access_token: token }),
  });
  if (!response.ok) return false;
  const result = await response.json();
  return result.user?.id === OWNER_ID;
}
