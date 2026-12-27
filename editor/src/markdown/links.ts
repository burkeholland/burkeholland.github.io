/** Link targets the editor renders as clickable: web, mail and site-relative addresses. */
export function safeHref(href: unknown): string {
  const value = String(href ?? "").trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(value.replace(/[\u0000-\u0020]/g, ""))) return /^(https?|mailto):/i.test(value) ? value : "#";
  return value;
}

const URL_TEXT = /^(?:https?:\/\/|mailto:|www\.)[^\s<>"']+$/i;

export const isUrl = (text: string): boolean => URL_TEXT.test(text.trim());

/** What someone typed or pasted as an address, as a usable link target. */
export function normalizeHref(text: string): string {
  const value = text.trim();
  if (!value || /^([a-z][a-z0-9+.-]*:|\/|#|\{\{)/i.test(value)) return value;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(value)) return `mailto:${value}`;
  return /^[\w-]+(\.[\w-]+)+/.test(value) ? `https://${value}` : value;
}

export function youtubeId(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m)\./, "");
  const id =
    host === "youtu.be"
      ? url.pathname.slice(1)
      : host === "youtube.com"
        ? (url.searchParams.get("v") ?? /^\/(?:shorts|embed|live)\/([^/]+)/.exec(url.pathname)?.[1])
        : null;
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

export const youtubeInclude = (id: string): string => `{% include youtubePlayer.html id="${id}" %}`;
