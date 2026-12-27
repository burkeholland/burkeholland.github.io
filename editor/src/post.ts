/** A post file: front matter edited line by line, so fields the editor does not know about stay as they are. */
export class PostFile {
  private constructor(
    private lines: string[],
    public body: string,
    private crlf = false,
  ) {}

  static parse(source: string): PostFile {
    const crlf = source.includes("\r\n");
    const text = source.replace(/\r\n/g, "\n");
    const match = /^---[ \t]*\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/.exec(text);
    return match ? new PostFile(match[1] ? match[1].split("\n") : [], text.slice(match[0].length), crlf) : new PostFile([], text, crlf);
  }

  static create(): PostFile {
    return new PostFile(['title: ""', "categories: posts"], "\n");
  }

  toString(): string {
    const text = `---\n${this.lines.map((line) => line + "\n").join("")}---\n${this.body}`;
    return this.crlf ? text.replace(/\n/g, "\r\n") : text;
  }

  /** The lines a field spans: its own, plus the indented ones of a multi-line value. */
  private find(key: string): { at: number; length: number } | null {
    const at = this.lines.findIndex((line) => line.startsWith(`${key}:`));
    if (at < 0) return null;
    let length = 1;
    while (at + length < this.lines.length && /^\s+\S/.test(this.lines[at + length])) length++;
    return { at, length };
  }

  get(key: string): string | null {
    const found = this.find(key);
    if (!found) return null;
    const value = this.lines[found.at].slice(key.length + 1).trim();
    const double = /^"((?:[^"\\]|\\.)*)"/.exec(value);
    if (double) {
      try {
        return JSON.parse(double[0]);
      } catch {
        return double[1];
      }
    }
    const single = /^'((?:[^']|'')*)'/.exec(value);
    if (single) return single[1].replace(/''/g, "'");
    return value.replace(/\s+#.*$/, "");
  }

  /** Writes `value` exactly as given; use `quote` for free text. */
  set(key: string, value: string) {
    const found = this.find(key);
    if (found) this.lines.splice(found.at, found.length, `${key}: ${value}`);
    else this.lines.push(`${key}: ${value}`);
  }

  remove(key: string) {
    const found = this.find(key);
    if (found) this.lines.splice(found.at, found.length);
  }

  get title(): string {
    return this.get("title") ?? "";
  }

  set title(value: string) {
    if (value !== this.title) this.set("title", quote(value));
  }

  get published(): boolean {
    return this.get("published") !== "false";
  }
}

export const quote = (value: string): string => JSON.stringify(value);

export function slugify(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f'\u2018\u2019"\u201c\u201d]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug.length <= 80 ? slug : slug.slice(0, 80).replace(/-[^-]*$/, "");
}

const two = (value: number) => String(value).padStart(2, "0");

/**
 * The site shows and sorts dates in UTC and hides posts dated in the future. In the evening in the US it
 * is already tomorrow in UTC, so the post gets the end of the writer's own day instead.
 */
export function publishDate(now = new Date()): string {
  const local = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const utc = now.toISOString();
  return local < utc.slice(0, 10) ? `${local} 23:59:00 +0000` : `${utc.slice(0, 10)} ${utc.slice(11, 19)} +0000`;
}

export const postPath = (date: string, slug: string): string => `_posts/${date.slice(0, 10)}-${slug}.md`;

/** `_posts/2026-07-05-some-post.md` is `some-post`; the stamp check expects this name for the stamp file. */
export const slugFromPath = (path: string): string => path.replace(/^.*\//, "").replace(/^\d+-\d+-\d+-/, "").replace(/\.\w+$/, "");

/** The date part of a post's file name or `date` field, as the site prints it. */
export function displayDate(value: string): string {
  const match = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(value);
  if (!match) return "";
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
  return date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** The start of the post as plain text, for describing its stamp. */
export function excerpt(body: string, length = 1500): string {
  return body
    .replace(/```[\s\S]*?```|\{%[\s\S]*?%\}|<[^>]+>|!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, length);
}
