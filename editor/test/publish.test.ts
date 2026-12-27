import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("indexedDB", { open: () => ({}) });
  vi.stubGlobal("localStorage", { getItem: () => "key" });
  vi.stubGlobal("__BLOG_BRANCH__", "test");
  vi.stubGlobal("__DRAFTS_BRANCH__", "test");
  vi.stubGlobal("__CLIENT_ID__", "test");
});

import { tableFromTabs } from "../src/app/paste";
import { address, arrived, plan, suggestedSlug } from "../src/app/publish";
import { makePost, type Draft } from "../src/app/store";
import { parseMarkdown } from "../src/markdown/parse";
import { PostFile, publishDate, slugify } from "../src/post";

const now = new Date("2026-03-10T18:00:00Z");
const draft = (text: string, path: string | null = null, files: Draft["files"] = {}): Draft => ({
  id: "x",
  path,
  baseOid: path && "abc",
  text,
  files,
  updated: 0,
  remoteOid: null,
  remoteNames: [],
  saved: true,
});
const picture = () => ({ name: "p", blob: new Blob(["x"], { type: "image/webp" }) });

describe("publishing", () => {
  it("writes a new post with its stamp and only the pictures it still uses", () => {
    const files = { stamp: picture(), "/assets/a.webp": picture(), "/assets/removed.webp": picture() };
    const result = plan(draft('---\ntitle: "Say \\"hi\\": a test"\ncategories: posts\n---\n\n![](/assets/a.webp)\n', null, files), { slug: "say-hi", keepDate: false }, now);
    const [date] = /date: .*/.exec(result.text)!;
    expect(result.path).toBe("_posts/2026-03-10-say-hi.md");
    expect(result.text).toBe(
      `---\ntitle: "Say \\"hi\\": a test"\n${date}\ncategories: posts\npermalink: /posts/say-hi/\nstamp: /assets/images/stamps/say-hi.webp\n---\n\n![](/assets/a.webp)\n`,
    );
    expect(Object.keys(result.add).sort()).toEqual(["_posts/2026-03-10-say-hi.md", "assets/a.webp", "assets/images/stamps/say-hi.webp"]);
    expect(result.remove).toEqual([]);
  });

  it("keeps the fields and the address of a post that was removed from the site", () => {
    const kept = draft("---\ntitle: Old\ndate: 2020-01-02 03:04:05 +0000\ndescription: Words\npermalink: /posts/gone/\n---\nHi\n");
    expect(suggestedSlug(kept, "Another title")).toBe("gone");
    const { path, text } = plan(kept, { slug: "gone", keepDate: false }, now);
    expect(path).toBe("_posts/2026-03-10-gone.md");
    expect(text).toContain("description: Words\npermalink: /posts/gone/\ncategories: posts\n---\n\nHi\n");
    expect(text).toContain("date: 2026-03-10");
  });

  it("changes nothing but the text when a live post is updated", () => {
    const text = "---\ntitle: Old\ndate: 2020-01-02 03:04:05 +0000\nimage: /x.png # card\npermalink: /posts/old/\n---\nNew words\n";
    const path = "_posts/2020-01-02-old.md";
    expect(plan(draft(text, path), null, now)).toEqual({ path, text, add: { [path]: text }, remove: [] });
  });

  const hidden = "---\ntitle: Old\ndate: 2020-01-02 03:04:05 +0000\npublished: false\npermalink: /posts/kept/\n---\nWords\n";

  it("moves an unpublished post to today and keeps its address", () => {
    const result = plan(draft(hidden, "_posts/2020-01-02-old.md"), { slug: "ignored", keepDate: false }, now);
    expect(result.path).toBe("_posts/2026-03-10-old.md");
    expect(result.remove).toEqual(["_posts/2020-01-02-old.md"]);
    expect(result.text).toContain("permalink: /posts/kept/\n");
    expect(result.text).not.toContain("published");
  });

  it("can keep the date of an unpublished post", () => {
    const result = plan(draft(hidden, "_posts/2020-01-02-old.md"), { slug: "ignored", keepDate: true }, now);
    expect(result.path).toBe("_posts/2020-01-02-old.md");
    expect(result.text).toBe(hidden.replace("published: false\n", ""));
  });

  it("refuses to launch a post that is already out, because that would change its address", () => {
    const text = hidden.replace("published: false\n", "");
    expect(() => plan(draft(text, "_posts/2020-01-02-old.md"), { slug: "old", keepDate: false }, now)).toThrow("already on the site");
  });

  it("recognizes a publish that got there although the answer was lost", () => {
    const mine = draft('---\ntitle: "A"\ncategories: posts\n---\n\nWords\n');
    const launch = { slug: "a", keepDate: false };
    const out = makePost("_posts/2026-03-10-a.md", "o", plan(mine, launch, now).text);
    expect(arrived(mine, launch, [out])).toBe(out);
    expect(arrived({ ...mine, text: mine.text.replace("Words", "Other") }, launch, [out])).toBeUndefined();
    expect(arrived(mine, { slug: "b", keepDate: false }, [out])).toBeUndefined();
  });

  it("never dates a post in the future, even when it is already tomorrow in UTC", () => {
    vi.stubEnv("TZ", "America/Chicago");
    expect(publishDate(new Date("2026-03-11T01:30:00Z"))).toBe("2026-03-10 23:59:00 +0000");
    expect(publishDate(now)).toBe("2026-03-10 18:00:00 +0000");
    vi.unstubAllEnvs();
  });

  it("finds the address of a post without a permalink", () => {
    expect(address(makePost("_posts/2020-01-02-old.md", "o", "---\ncategories: posts\n---\n"))).toBe("/posts/2020/01/02/old.html");
  });
});

describe("post files", () => {
  it("leaves unknown fields and line endings alone when a field changes", () => {
    const file = PostFile.parse("---\r\ntitle: 'It''s'\r\ntags:\r\n  - a\r\nstamp: >-\r\n  /x.webp\r\n---\r\nHi\r\n");
    expect(file.title).toBe("It's");
    file.title = "New";
    file.remove("stamp");
    expect(file.toString()).toBe('---\r\ntitle: "New"\r\ntags:\r\n  - a\r\n---\r\nHi\r\n');
  });

  it.each([
    ["What\u2019s new in C#?", "whats-new-in-c"],
    ["  Caf\u00e9 & cr\u00e8me  ", "cafe-creme"],
    ["\u65e5\u672c", ""],
  ])("makes an address from %j", (title, slug) => expect(slugify(title)).toBe(slug));
});

it("turns spreadsheet cells into a table, and leaves other text with tabs alone", () => {
  const table = parseMarkdown(tableFromTabs("a\tb|c\n1\t2\n")!).doc.firstChild!;
  expect(table.type.name).toBe("table");
  expect(table.firstChild!.child(1).textContent).toBe("b|c");
  expect(tableFromTabs("if x:\n\treturn")).toBeNull();
});
