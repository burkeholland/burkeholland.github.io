import { PostFile, postPath, publishDate, quote, slugFromPath, slugify } from "../post";
import { BLOG } from "./config";
import { absent, commit, includes, latestBuild } from "./github";
import { extension } from "./pictures";
import { makePost, type Draft, type Post } from "./store";

/** What the publish panel decides for a post that is not on the site yet. */
export interface Launch {
  slug: string;
  /** Keep the date the post already has instead of today's. */
  keepDate: boolean;
}

/** The files a publish writes and removes. Pure, so it can be tested without GitHub. */
export function plan(draft: Draft, launch: Launch | null, now = new Date()) {
  const file = PostFile.parse(draft.text);
  let path = draft.path;
  if (!path) {
    const date = publishDate(now);
    path = postPath(date, launch!.slug);
    file.remove("published");
    file.set("title", quote(file.title));
    file.set("date", date);
    if ((file.get("categories") ?? "posts") === "posts") {
      file.remove("categories");
      file.set("categories", "posts");
    }
    file.set("permalink", `/posts/${launch!.slug}/`);
    file.body = `\n${file.body.trim()}\n`;
  } else if (launch) {
    // Launching moves a post to today, which would break the address of one that is already out there.
    if (file.published) throw new Error("This post is already on the site. Reload the page and try again.");
    const permalink = file.get("permalink");
    const date = file.get("date");
    file.remove("published");
    if (!launch.keepDate || !date) {
      file.set("date", publishDate(now));
      path = postPath(file.get("date")!, permalink ? slugFromPath(path) : launch.slug);
    }
    if (!permalink) file.set("permalink", `/posts/${launch.slug}/`);
  }

  const add: Record<string, Blob | string> = {};
  const stamp = draft.files.stamp?.blob;
  if (stamp) {
    const target = `/assets/images/stamps/${slugFromPath(path)}.${extension(stamp)}`;
    file.set("stamp", target);
    add[target.slice(1)] = stamp;
  }
  const text = file.toString();
  for (const [src, { blob }] of Object.entries(draft.files)) if (src !== "stamp" && blob && text.includes(src)) add[src.slice(1)] = blob;
  add[path] = text;
  return { path, text, add, remove: draft.path && draft.path !== path ? [draft.path] : [] };
}

export async function publish(draft: Draft, launch: Launch | null): Promise<{ commit: string; post: Post }> {
  const { path, text, add, remove } = plan(draft, launch);
  const elsewhere = [...new Set(text.match(/\/assets\/posts\/[a-z0-9-]+-[0-9a-f]{8}\.\w+/g))].map((src) => src.slice(1)).filter((file) => !(file in add));
  if (elsewhere.length && (await absent(BLOG, elsewhere)).length) throw new Error("A picture in this post got lost. Take it out and add it again.");
  const title = PostFile.parse(text).title;
  const result = await commit(BLOG, {
    message: `${launch ? "Publish" : "Update"} "${title}"`,
    add,
    remove,
    expect: { ...(draft.path ? { [draft.path]: draft.baseOid } : {}), ...(path === draft.path ? {} : { [path]: null }) },
    report: path,
  });
  return { commit: result.commit, post: makePost(path, result.oid!, text) };
}

/** The post as it is on GitHub, if this publish did get there and only the answer was lost. */
export function arrived(draft: Draft, launch: Launch | null, posts: Post[]): Post | undefined {
  const { path, text } = plan(draft, launch);
  const undated = (source: string) => source.replace(/^date: .*\n/m, "");
  return posts.find((post) => post.oid !== draft.baseOid && slugFromPath(post.path) === slugFromPath(path) && undated(post.text) === undated(text));
}

export async function unpublish(post: Post): Promise<{ commit: string; post: Post }> {
  const file = PostFile.parse(post.text);
  file.set("published", "false");
  const text = file.toString();
  const result = await commit(BLOG, {
    message: `Unpublish "${file.title}"`,
    add: { [post.path]: text },
    expect: { [post.path]: post.oid },
    report: post.path,
  });
  return { commit: result.commit, post: makePost(post.path, result.oid!, text) };
}

/** Where a post is on the site. */
export function address(post: Post): string {
  const permalink = post.file.get("permalink");
  if (permalink) return permalink;
  // Jekyll's default address for a post without a permalink.
  const [, y, m, d] = /(\d+)-(\d+)-(\d+)-/.exec(post.id) ?? [];
  const categories = (post.file.get("categories") ?? "").replace(/[[\],]/g, " ").trim().split(/\s+/).filter(Boolean);
  return `/${[...categories, y, m, d, slugFromPath(post.path)].join("/")}.html`;
}

export function suggestedSlug(draft: Draft, title: string): string {
  if (draft.path) return slugFromPath(draft.path);
  // A post that was removed from the site goes back to the address it had.
  return /^\/posts\/([a-z0-9-]+)\/$/.exec(PostFile.parse(draft.text).get("permalink") ?? "")?.[1] ?? slugify(title);
}

/** Waits until the live site was built from this commit or a later one. */
export async function untilLive(commitOid: string, pages: (string | null)[], signal: AbortSignal): Promise<void> {
  const started = Date.now();
  let checked = "";
  while (!signal.aborted) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const live = await fetch(`/admin/build.json?${Date.now()}`, { cache: "no-store", signal })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    const revision: string = live?.revision ?? "";
    if (revision === commitOid || (revision && revision !== checked && (await includes(BLOG, commitOid, revision).catch(() => false)))) {
      // The site's pages may be cached for ten minutes; fetch the changed ones fresh for this browser.
      await Promise.allSettled(pages.map((page) => page && fetch(page, { cache: "reload" })));
      return;
    }
    checked = revision;
    const waited = Date.now() - started;
    if (waited > 20_000) {
      const build = await latestBuild(BLOG).catch(() => null);
      if (build?.status === "errored" && build.commit === commitOid) throw new Error(`GitHub couldn't build the site. ${build.error?.message ?? ""}`.trim());
    }
    if (waited > 600_000) throw new Error("It's saved to the blog, but the site is taking a long time to update.");
  }
}
