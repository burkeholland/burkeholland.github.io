import { Mark, type Node as PMNode } from "prosemirror-model";
import type * as Md from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFootnoteFromMarkdown } from "mdast-util-gfm-footnote";
import { gfmStrikethroughFromMarkdown } from "mdast-util-gfm-strikethrough";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemFromMarkdown } from "mdast-util-gfm-task-list-item";
import { gfmFootnote } from "micromark-extension-gfm-footnote";
import { gfmStrikethrough } from "micromark-extension-gfm-strikethrough";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTaskListItem } from "micromark-extension-gfm-task-list-item";
import { schema } from "./schema";
import { maskLiquid, splitTokens, unmask } from "./liquid";

export interface Range {
  from: number;
  to: number;
}

export interface Parsed {
  doc: PMNode;
  /** Where each top-level block sits in the source. */
  blocks: Range[];
}

/** No autolink extension on purpose: kramdown leaves a bare address as text, so the editor has to as well. */
function toTree(text: string): Md.Root {
  return fromMarkdown(text, {
    extensions: [gfmTable(), gfmStrikethrough({ singleTilde: false }), gfmTaskListItem(), gfmFootnote()],
    mdastExtensions: [
      gfmTableFromMarkdown(),
      gfmStrikethroughFromMarkdown(),
      gfmTaskListItemFromMarkdown(),
      gfmFootnoteFromMarkdown(),
    ],
  });
}

function offsets(node: Md.Node): Range {
  return { from: node.position?.start.offset ?? 0, to: node.position?.end.offset ?? 0 };
}

const n = schema.nodes;
const m = schema.marks;

const TAG_MARKS: Record<string, typeof m.em> = {
  em: m.em,
  i: m.em,
  strong: m.strong,
  b: m.strong,
  del: m.strikethrough,
  s: m.strikethrough,
  code: m.code,
};

class Converter {
  private definitions = new Map<string, Md.Definition>();

  constructor(
    private src: string,
    private tokens: string[],
  ) {}

  private restore(text: string): string {
    return unmask(text, this.tokens);
  }

  root(root: Md.Root): Parsed {
    this.collectDefinitions(root);
    const nodes: PMNode[] = [];
    const blocks: Range[] = [];
    for (const child of root.children) {
      nodes.push(this.block(child));
      const { from, to } = offsets(child);
      const lineStart = this.src.lastIndexOf("\n", from - 1) + 1;
      const end = from + this.src.slice(from, to).trimEnd().length;
      blocks.push({
        from: /^[ \t]*$/.test(this.src.slice(lineStart, from)) ? lineStart : from,
        to: end + /^[ \t]*/.exec(this.src.slice(end))![0].length,
      });
    }
    if (nodes.length === 0) {
      nodes.push(n.paragraph.create());
      blocks.push({ from: this.src.length, to: this.src.length });
    }
    return { doc: n.doc.create(null, nodes), blocks };
  }

  private collectDefinitions(node: Md.Node) {
    if (node.type === "definition") {
      const def = node as Md.Definition;
      if (!this.definitions.has(def.identifier)) this.definitions.set(def.identifier, def);
    }
    for (const child of (node as Md.Parent).children ?? []) this.collectDefinitions(child);
  }

  /** A block inside a list or a quote carries its container's prefix on every line after the first. */
  private unindent(text: string, node: Md.Node): string {
    const { from } = offsets(node);
    const before = this.src.slice(this.src.lastIndexOf("\n", from - 1) + 1, from);
    if (!before) return text;
    const prefix = before.includes(">") ? /\n(?:[ \t]*>[ \t]?)+/g : new RegExp(`\\n[ \\t]{0,${before.length}}`, "g");
    return text.replace(prefix, "\n");
  }

  private raw(node: Md.Node): PMNode {
    const { from, to } = offsets(node);
    return n.raw.create({ src: this.unindent(this.src.slice(from, to).trimEnd(), node) });
  }

  private blocks(children: Md.Node[]): PMNode[] {
    return children.map((child) => this.block(child as Md.RootContent));
  }

  private block(node: Md.RootContent): PMNode {
    switch (node.type) {
      case "paragraph": {
        const content = this.inlineContent(node.children);
        const only = content.length === 1 ? content[0] : null;
        if (only?.type === n.html_inline && only.attrs.html.startsWith("{")) {
          return this.liquidBlock(this.unindent(only.attrs.html, node));
        }
        return n.paragraph.create(null, content);
      }
      case "heading":
        return n.heading.create({ level: node.depth }, this.inlineContent(node.children));
      case "thematicBreak":
        return n.horizontal_rule.create();
      case "blockquote":
        return n.blockquote.create(null, node.children.length ? this.blocks(node.children) : [n.paragraph.create()]);
      case "list":
        return this.list(node);
      case "code":
        return this.code(this.restore(node.value), node.lang ?? null);
      case "table":
        return this.table(node);
      default:
        return this.raw(node);
    }
  }

  private code(text: string, language: string | null): PMNode {
    return n.code_block.create({ language }, text ? [schema.text(text)] : []);
  }

  /** `{% highlight %}` and a fence inside `{% raw %}` are both just code; other Liquid stays as written. */
  private liquidBlock(source: string): PMNode {
    const highlight = /^\{%-?\s*highlight\s+([\w+#-]+)\s*-?%\}\n?([\s\S]*?)\n?\{%-?\s*endhighlight\s*-?%\}\s*$/.exec(source);
    if (highlight) return this.code(highlight[2], highlight[1]);
    const raw = /^\{%-?\s*raw\s*-?%\}\n([\s\S]*?)\n\{%-?\s*endraw\s*-?%\}\s*$/.exec(source);
    if (raw) {
      const inner = toTree(raw[1]).children;
      if (inner.length === 1 && inner[0].type === "code") return this.code(inner[0].value, inner[0].lang ?? null);
    }
    return n.raw.create({ src: source.trimEnd() });
  }

  private list(node: Md.List): PMNode {
    const items = node.children.map((item) => this.listItem(item));
    const tight = !node.spread && !node.children.some((item) => item.spread);
    if (node.ordered) return n.ordered_list.create({ start: node.start ?? 1, tight }, items);
    const bullet = this.src[offsets(node).from];
    return n.bullet_list.create({ bullet: "-*+".includes(bullet) ? bullet : "-", tight }, items);
  }

  private listItem(item: Md.ListItem): PMNode {
    const content = this.blocks(item.children);
    if (content[0]?.type !== n.paragraph) content.unshift(n.paragraph.create());
    return n.list_item.create({ checked: item.checked ?? null }, content);
  }

  private table(node: Md.Table): PMNode {
    const align = node.align ?? [];
    const cols = node.children[0]?.children.length ?? 0;
    const rows = node.children.map((row, rowIndex) => {
      const type = rowIndex === 0 ? n.table_header : n.table_cell;
      const cells = Array.from({ length: cols }, (_, col) => {
        const cell = row.children[col];
        return type.create({ align: align[col] ?? null }, cell ? this.inlineContent(cell.children) : null);
      });
      return n.table_row.create(null, cells);
    });
    return n.table.create(null, rows);
  }

  private inlineContent(children: Md.Node[]): PMNode[] {
    const out: PMNode[] = [];
    this.sequence(children, [], out);
    return out;
  }

  /** `<em>…</em>` and friends mean the same as their Markdown, so they become the same formatting. */
  private sequence(children: Md.Node[], marks: readonly Mark[], out: PMNode[]) {
    for (let i = 0; i < children.length; i++) {
      const tag = children[i].type === "html" ? /^<(em|i|strong|b|del|s|code)>$/.exec((children[i] as Md.Html).value)?.[1] : undefined;
      const end = tag ? children.findIndex((c, at) => at > i && c.type === "html" && (c as Md.Html).value === `</${tag}>`) : -1;
      if (!tag || end < 0) {
        this.inline(children[i], marks, out);
        continue;
      }
      this.sequence(children.slice(i + 1, end), TAG_MARKS[tag].create().addToSet(marks), out);
      i = end;
    }
  }

  private text(value: string, marks: readonly Mark[], out: PMNode[]) {
    if (!value) return;
    const last = out[out.length - 1];
    if (last?.isText && Mark.sameSet(last.marks, marks)) out[out.length - 1] = schema.text(last.text! + value, marks);
    else out.push(schema.text(value, marks));
  }

  private liquid(value: string, marks: readonly Mark[], out: PMNode[]) {
    // `{% raw %}`code`{% endraw %}` only protects the code from Liquid; the serializer adds it back when needed.
    const code = /^\{%-?\s*raw\s*-?%\}(`+)(.+?)\1\{%-?\s*endraw\s*-?%\}$/.exec(value);
    if (code) this.text(code[2].replace(/^ (?=.*`)(.*) $/, "$1"), m.code.create().addToSet(marks), out);
    else out.push(n.html_inline.create({ html: value }, null, marks));
  }

  private inline(node: Md.Node, marks: readonly Mark[], out: PMNode[]) {
    const nested = (mark: Mark) => {
      this.sequence((node as Md.Parent).children, mark.addToSet(marks), out);
    };
    const link = (target: { url: string; title?: string | null }) =>
      m.link.create({ href: this.restore(target.url), title: target.title ? this.restore(target.title) : null });
    const source = () => {
      const { from, to } = offsets(node);
      return this.src.slice(from, to);
    };
    switch (node.type) {
      case "text":
        for (const part of splitTokens((node as Md.Text).value.replace(/\n/g, " "), this.tokens)) {
          if (part.liquid) this.liquid(part.value, marks, out);
          else this.text(part.value, marks, out);
        }
        return;
      case "emphasis":
        return nested(m.em.create());
      case "strong":
        return nested(m.strong.create());
      case "delete":
        return nested(m.strikethrough.create());
      case "inlineCode":
        return this.text(
          this.restore((node as Md.InlineCode).value).replace(/\n/g, " "),
          m.code.create().addToSet(marks),
          out,
        );
      case "break":
        out.push(n.hard_break.create());
        return;
      case "link":
        return nested(link(node as Md.Link));
      case "linkReference": {
        const def = this.definitions.get((node as Md.LinkReference).identifier);
        return def ? nested(link(def)) : this.text(source(), marks, out);
      }
      case "image":
      case "imageReference": {
        const img = node as Md.Image | Md.ImageReference;
        const target = img.type === "image" ? img : this.definitions.get(img.identifier);
        if (!target) return this.text(source(), marks, out);
        const title = target.title ? this.restore(target.title) : null;
        const alt = img.alt ? this.restore(img.alt) : null;
        out.push(n.image.create({ src: this.restore(target.url), alt, title }, null, marks));
        return;
      }
      case "html": {
        const html = this.restore((node as Md.Html).value);
        out.push(/^<br\s*\/?>$/i.test(html) ? n.hard_break.create() : n.html_inline.create({ html }, null, marks));
        return;
      }
      default:
        out.push(n.html_inline.create({ html: source() }, null, marks));
    }
  }
}

export function parseMarkdown(src: string): Parsed {
  const { text, tokens } = maskLiquid(src);
  return new Converter(src, tokens).root(toTree(text));
}
