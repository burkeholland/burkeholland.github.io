import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseMarkdown } from "../src/markdown/parse";
import { schema } from "../src/markdown/schema";
import { serializeBlocks } from "../src/markdown/serialize";
import { SourceDocument } from "../src/markdown/source";
import { PostFile } from "../src/post";

const POSTS = new URL("../../_posts/", import.meta.url);
const posts = readdirSync(POSTS).map((name) => [name, readFileSync(new URL(name, POSTS), "utf8")] as const);

const blocksOf = (src: string) => {
  const blocks: ReturnType<typeof schema.text>[] = [];
  parseMarkdown(src).doc.forEach((node) => blocks.push(node));
  return blocks;
};
const paragraph = (text: string) => schema.nodes.paragraph.create(null, schema.text(text));

describe.each(posts)("%s", (_name, text) => {
  const { body } = PostFile.parse(text);
  const source = new SourceDocument(body);

  it("keeps the file as it is when nothing changed", () => {
    expect(PostFile.parse(text).toString()).toBe(text);
    expect(source.toMarkdown(schema.nodeFromJSON(source.doc.toJSON()))).toBe(body);
  });

  it("only touches the lines of an added paragraph", () => {
    const { doc } = source;
    const at = Math.floor(doc.childCount / 2);
    const nodes = Array.from({ length: doc.childCount }, (_, i) => doc.child(i));
    nodes.splice(at, 0, paragraph("Something new."));
    const saved = source.toMarkdown(doc.type.create(null, nodes));
    const kept = saved.split("\n").filter((line) => line !== "Something new.");
    const lines = (all: string[]) => all.filter((line) => line.trim());
    expect(lines(kept)).toEqual(lines(body.split("\n")));
  });

  it("reads its own Markdown back as the same document", () => {
    const written = serializeBlocks(blocksOf(body));
    const again = serializeBlocks(blocksOf(written));
    expect(again).toBe(written);
  });
});

describe("saving", () => {
  it("adds a second divider without rewriting what is between them", () => {
    const src = "* one\n* two\n\nText\n\n***\n\nEnd\n";
    const source = new SourceDocument(src);
    const nodes = Array.from({ length: source.doc.childCount }, (_, i) => source.doc.child(i));
    nodes.unshift(schema.nodes.horizontal_rule.create());
    expect(source.toMarkdown(source.doc.type.create(null, nodes))).toBe("---\n\n" + src);
  });

  it.each([
    "a | b",
    "{% include x %}",
    "{{ site.title }}",
    "{{{ three",
    "{: .class}",
    "costs $$5 and $$6",
    "&amp; & &#37;",
    "- not a list",
    "1. not a list",
    "# not a heading",
    ": not a definition",
    "> not a quote",
    "^",
    "===",
    "<div> _snake_ *star* ~~gone~~ `tick` [link](x) \\back",
  ])("keeps typed text %j literal", (text) => {
    const written = serializeBlocks([paragraph(text)]);
    expect(written).not.toMatch(/\{\{|\{%/);
    expect(parseMarkdown(written).doc.firstChild!.toJSON()).toEqual(paragraph(text).toJSON());
  });

  it("escapes the start of a line after a hard break", () => {
    const node = schema.nodes.paragraph.create(null, [schema.text("a"), schema.nodes.hard_break.create(), schema.text("- b")]);
    expect(serializeBlocks([node])).toBe("a  \n\\- b");
  });

  it.each(["{{ x }}", "a `b` {% if %}", "{% raw %}{{ x }}{% endraw %}"])("shows Liquid in code %j instead of running it", (text) => {
    const code = schema.nodes.code_block.create({ language: "html" }, schema.text(text));
    const inline = schema.nodes.paragraph.create(null, schema.text(text, [schema.marks.code.create()]));
    const written = serializeBlocks([code, inline]);
    if (text.includes("endraw")) return expect(written).toContain('{{ "{%" }} raw %}');
    expect(written).toContain("{% raw %}\n```html\n");
    const [codeAgain, inlineAgain] = blocksOf(written);
    expect(codeAgain.toJSON()).toEqual(code.toJSON());
    expect(inlineAgain.toJSON()).toEqual(inline.toJSON());
  });

  it("encodes addresses that would end a link early", () => {
    const link = schema.marks.link.create({ href: "{{ site.url }}/a b(c)|d" });
    expect(serializeBlocks([schema.nodes.paragraph.create(null, schema.text("x", [link]))])).toBe("[x]({{ site.url }}/a%20b%28c%29%7Cd)");
  });

  it("keeps bold and italics that Markdown's own markers can't express", () => {
    const node = schema.nodes.paragraph.create(null, [schema.text("mid"), schema.text("\u201cx\u201d", [schema.marks.em.create()]), schema.text("dle")]);
    const written = serializeBlocks([node]);
    expect(written).toBe("mid<em>\u201cx\u201d</em>dle");
    expect(blocksOf(written)[0].toJSON()).toEqual(node.toJSON());
  });

  it("keeps a pipe in a table's code", () => {
    const written = serializeBlocks(blocksOf("| a |\n| --- |\n| `x \\| y` |"));
    expect(blocksOf(written)[0].lastChild!.textContent).toBe("x | y");
  });
});
