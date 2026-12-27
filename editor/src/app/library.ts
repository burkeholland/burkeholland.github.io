import { displayDate } from "../post";
import { loadLibrary, localDrafts, saveRemote, type Draft, type Post } from "./store";

/** Every post and draft, as last read from GitHub. */
export const library = { posts: [] as Post[], drafts: [] as Draft[], at: 0, loaded: false };

/** Posts this page just committed. GitHub can take a moment to list them. */
const fresh = new Map<string, { post: Post | null; until: number }>();

export function putPost(post: Post, replaced: string | null) {
  const until = Date.now() + 60_000;
  if (replaced && replaced !== post.path) fresh.set(replaced, { post: null, until });
  fresh.set(post.path, { post, until });
  library.posts = withFresh(library.posts);
}

function withFresh(posts: Post[]): Post[] {
  const own = [...fresh].filter(([, { until }]) => until > Date.now());
  const paths = new Set(own.map(([path]) => path));
  return [...posts.filter((post) => !paths.has(post.path)), ...own.flatMap(([, { post }]) => post ?? [])];
}

export function putDraft(draft: Draft) {
  library.drafts = [...library.drafts.filter((other) => other.id !== draft.id), draft];
}

export function dropDraft(id: string) {
  library.drafts = library.drafts.filter((draft) => draft.id !== id);
}

export const lockName = (id: string) => `blog-admin-draft-${id}`;

/** After a conflict, GitHub's list is newer than what this page committed. */
export function refreshAfterConflict() {
  fresh.clear();
  return refresh();
}

/** Reads everything again. Without a connection, this browser's own drafts are still there. */
export async function refresh() {
  try {
    const { posts, drafts } = await loadLibrary();
    Object.assign(library, { posts: withFresh(posts), drafts, at: Date.now(), loaded: true });
  } catch (error) {
    library.drafts = await localDrafts();
    throw error;
  }
}

/** Sends drafts to GitHub that only this browser has, except the ones open in another tab. */
export async function sendUnsaved() {
  const waiting = library.drafts.filter((draft) => !draft.saved && !draft.conflict);
  if (!waiting.length) return;
  // Only looks at the locks: taking one would keep the draft from being opened here while it is sent.
  const { held = [] } = await navigator.locks.query();
  for (const draft of waiting) if (!held.some(({ name }) => name === lockName(draft.id))) void saveRemote(draft).catch(() => {});
}

/** When a post was or will be dated, for people. */
export const postDate = (post: Post) => displayDate(post.file.get("date") ?? post.id);
export const sortDate = (post: Post) => /\d{4}-\d{2}-\d{2}[ \d:]*/.exec(post.file.get("date") ?? post.id)?.[0] ?? "";
