import type { Mark, Node as PMNode } from "prosemirror-model";
import { fenceFor } from "./code-fence";
import { needsRaw, printBraces } from "./liquid";
import { schema } from "./schema";
import { MarkdownSerializerState } from "./to-markdown";

/**
 * Writes Markdown for the parser the site actually uses (kramdown, after Liquid) in a form the editor's
 * own parser reads the same way. Characters are only escaped where they would change the meaning.
 */

type NodeSerializer = (state: State, node: PMNode, parent: PMNode, index: number) => void;

const ENTITY = /&(?=[a-zA-Z][a-zA-Z0-9]*;|#\d+;|#[xX][0-9a-fA-F]+;)/g;

const escapeTitle = (title: string): string => title.replace(ENTITY, "&amp;").replace(/\\/g, "\\\\").replace(/"/g, "&quot;");

/** Percent-encodes what would end the address early, leaving Liquid like `{{ site.baseurl }}` alone. */
function destination(href: string): string {
  const encode = (c: string) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0");
  return href
    .split(/(\{\{.*?\}\}|\{%.*?%\})/)
    .map((part, i) => (i % 2 ? part : part.replace(/[\s()"<>|\\]/g, encode)))
    .join("");
}

const target = (href: unknown, title: unknown): string =>
  `(${destination(String(href))}${title ? ` "${escapeTitle(String(title))}"` : ""})`;

class State extends MarkdownSerializerState {
  inLink = false;
  inTable = false;

  constructor() {
    super(nodes as never, marks, { tightLists: true });
  }

  alt(text: string): string {
    const { inLink } = this;
    this.inLink = true;
    const out = this.esc(text);
    this.inLink = inLink;
    return out;
  }

  verbatim(node: PMNode): string {
    return isTableCode(this, node) ? escapeHtml(node.text!) : printBraces(node.text!);
  }

  text(text: string, escape = true) {
    if (!escape && !this.inTable && this.delim.trim() === "") text = text.replace(/\n[ \t]+(?=\n)/g, "\n");
    // What follows a hard break sits at the start of a line, where `-` or `#` would mean something.
    if (this.out.endsWith("  \n")) this.atBlockStart = true;
    super.text(this.inTable && !escape ? text.replace(/(?<!\\)\|/g, "\\|") : text, escape);
  }

  esc(str: string, startOfLine = false): string {
    str = str
      .replace(/[`*\\|]/g, "\\$&")
      .replace(/_/g, (_c, i: number, s: string) => (/\w/.test(s[i - 1] ?? "") && /\w/.test(s[i + 1] ?? "") ? "_" : "\\_"))
      .replace(/~~/g, "\\~\\~")
      .replace(/\$\$/g, "\\$\\$")
      .replace(/\[/g, "\\[")
      .replace(/<(?=[a-zA-Z/!?])/g, "\\<")
      .replace(ENTITY, "&amp;")
      .replace(/\{(?=[:#])/g, "\\{")
      .replace(/\{(?=\{)/g, "&#123;")
      .replace(/\{%/g, "{&#37;");
    if (this.inLink) str = str.replace(/\]/g, "\\]");
    if (startOfLine) {
      str = str
        .replace(/^[ \t]+/, "")
        .replace(/^\^\s*$/, "&#94;")
        .replace(/^(?:[+:-](?=[ \t]|$)|[>=]|-(?=-))/, "\\$&")
        .replace(/^#{1,6}(?=\s|$)/, "\\$&")
        .replace(/^(\d+)([.)])(?=\s|$)/, "$1\\$2");
    }
    return str;
  }
}

const isEmpty = (node: PMNode) => node.type === schema.nodes.paragraph && node.content.size === 0;

const taskPrefix = (item: PMNode): string => (item.attrs.checked === null ? "" : item.attrs.checked ? "[x] " : "[ ] ");

function renderCell(cell: PMNode): string {
  const state = new State();
  state.inTable = true;
  state.renderInline(cell, false);
  return state.out.replace(/\n/g, "<br>").trim();
}

function renderTable(table: PMNode): string {
  const rows: string[][] = [];
  const aligns: (string | null)[] = [];
  table.forEach((row, _, rowIndex) => {
    const cells: string[] = [];
    row.forEach((cell, __, col) => {
      cells.push(renderCell(cell));
      if (rowIndex === 0) aligns[col] = cell.attrs.align;
    });
    rows.push(cells);
  });
  const widths = rows[0].map((_, col) => Math.max(3, ...rows.map((row) => (row[col] ?? "").length)));
  const line = (cells: string[]) => `| ${widths.map((width, col) => (cells[col] ?? "").padEnd(width)).join(" | ")} |`;
  const rule = widths.map((width, col) => {
    const left = aligns[col] === "left" || aligns[col] === "center" ? ":" : "-";
    const right = aligns[col] === "right" || aligns[col] === "center" ? ":" : "-";
    return left + "-".repeat(width - 2) + right;
  });
  return [line(rows[0]), line(rule), ...rows.slice(1).map(line)].join("\n");
}

const nodes: Record<string, NodeSerializer> = {
  paragraph(state, node) {
    state.renderInline(node);
    state.closeBlock(node);
  },
  heading(state, node) {
    state.write("#".repeat(node.attrs.level) + " ");
    const start = state.out.length;
    state.renderInline(node, false);
    // A run of hashes at the end would be taken for the closing half of the heading marker.
    state.out = state.out.slice(0, start) + state.out.slice(start).replace(/(^|[ \t])(#+[ \t]*)$/, "$1\\$2");
    state.closeBlock(node);
  },
  blockquote(state, node) {
    state.wrapBlock("> ", null, node, () => {
      node.forEach((child, _, i) => {
        if (!isEmpty(child)) state.render(child, node, i);
      });
    });
  },
  code_block(state, node) {
    // A blank line before the code would make every item in the list loose.
    if (state.inTightList) state.flushClose(1);
    const text = printBraces(node.textContent);
    const fence = fenceFor(text);
    const code = `${fence}${node.attrs.language ?? ""}\n${text ? text + "\n" : ""}${fence}`;
    state.text(needsRaw(text) ? `{% raw %}\n${code}\n{% endraw %}` : code, false);
    state.closeBlock(node);
  },
  horizontal_rule(state, node) {
    state.write("---");
    state.closeBlock(node);
  },
  bullet_list(state, node) {
    state.renderList(node, "  ", (i) => `${node.attrs.bullet} ${taskPrefix(node.child(i))}`);
  },
  ordered_list(state, node) {
    const { start } = node.attrs;
    const width = String(start + node.childCount - 1).length;
    state.renderList(node, " ".repeat(width + 2), (i) => `${String(start + i)}. ${taskPrefix(node.child(i))}`.padEnd(width + 2));
  },
  list_item(state, node) {
    node.forEach((child, _, i) => {
      if (i === 0 || !isEmpty(child)) state.render(child, node, i);
    });
  },
  table(state, node) {
    state.text(renderTable(node), false);
    state.closeBlock(node);
  },
  raw(state, node) {
    state.text(node.attrs.src, false);
    state.closeBlock(node);
  },
  text(state, node) {
    state.text(node.text!, !state.inAutolink);
  },
  image(state, node) {
    state.write(`![${state.alt(node.attrs.alt ?? "")}]${target(node.attrs.src, node.attrs.title)}`);
  },
  html_inline(state, node) {
    state.write(node.attrs.html);
  },
  /** Two spaces rather than a backslash: kramdown reads both, other Markdown tools read this one. */
  hard_break(state, node, parent, index) {
    if (state.inTable) return state.write("<br>");
    const blank = (other: PMNode) => other.type === node.type || (other.isText && !/\S/.test(other.text!));
    const siblings: PMNode[] = [];
    parent.forEach((child) => siblings.push(child));
    if (siblings.slice(0, index).every(blank)) return;
    if (!siblings.slice(index + 1).every(blank)) state.write("  \n");
    else if (parent.child(index - 1).type !== node.type) state.write("<br>");
  },
};

/** A link whose text is its own address is written `<address>`. */
function isPlainUrl(link: Mark, parent: PMNode, index: number): boolean {
  if (link.attrs.title || !/^(https?|mailto):[^\s<>|]+$/.test(link.attrs.href)) return false;
  const content = parent.child(index);
  if (!content.isText || content.text !== link.attrs.href || content.marks[content.marks.length - 1] !== link) return false;
  return index === parent.childCount - 1 || !link.isInSet(parent.child(index + 1).marks);
}

/** The backticks around a code span, with the space that keeps them apart from backticks in the code. */
function codeEdge(code: PMNode): { ticks: string; pad: string; raw: boolean } {
  const text = printBraces(code.text ?? "");
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((run) => run[0].length));
  return { ticks: "`".repeat(longest + 1), pad: longest > 0 || /^ .*[^ ].* $/.test(text) ? " " : "", raw: needsRaw(text) };
}

/** In a table kramdown shows the backslash of `a\\|b`, so code with a pipe is written as a tag there. */
const isTableCode = (state: MarkdownSerializerState, code: PMNode) => (state as State).inTable && !!code.text?.includes("|");

const escapeHtml = (text: string) => text.replace(/[&<>|*_`\\~[\]{}$]/g, (c) => `&#${c.charCodeAt(0)};`);

const emphasis = (mark: Mark) => mark.type === schema.marks.em || mark.type === schema.marks.strong;

/**
 * `mid*“x”*dle` is not emphasis to the editor's parser: a marker between a letter and punctuation does not
 * count. Those spots get a tag instead, and so do two emphasized runs that touch.
 */
function needsTag(mark: Mark, parent: PMNode, index: number): boolean {
  while (index > 0 && !mark.isInSet(parent.child(index).marks)) index--;
  let first = index;
  while (first > 0 && mark.isInSet(parent.child(first - 1).marks)) first--;
  let last = index;
  while (last < parent.childCount - 1 && mark.isInSet(parent.child(last + 1).marks)) last++;

  const stuck = (inner: PMNode, outer: PMNode | null, pick: (text: string) => string) => {
    if (!outer) return false;
    const extra = outer.marks.filter((other) => !other.isInSet(inner.marks));
    if (extra.some(emphasis)) return emphasis(mark);
    if (extra.length || !outer.isText || !/[\p{L}\p{N}]/u.test(pick(outer.text!))) return false;
    const delimited = inner.marks.some((other) => !other.eq(mark) && !(emphasis(other) && emphasis(mark)) && !other.isInSet(outer.marks));
    return !inner.isText || delimited;
  };
  const start = parent.child(first);
  const end = parent.child(last);
  const before = first > 0 ? parent.child(first - 1) : null;
  const after = last < parent.childCount - 1 ? parent.child(last + 1) : null;
  const left = (text: string) => [...text].pop() ?? "";
  const right = (text: string) => [...text][0] ?? "";
  const punctuation = (node: PMNode, pick: (text: string) => string) => node.isText && /[^\p{L}\p{N}\s]/u.test(pick(node.text!));
  const word = (node: PMNode | null, pick: (text: string) => string) => !!node?.isText && /[\p{L}\p{N}]/u.test(pick(node.text!));

  if (mark.type === schema.marks.strikethrough && (right(start.text ?? "") === "~" || left(end.text ?? "") === "~")) return true;
  return (
    stuck(start, before, left) ||
    stuck(end, after, right) ||
    (word(before, left) && punctuation(start, right)) ||
    (word(after, right) && punctuation(end, left))
  );
}

const delimiter = (marker: string, tag: string) => ({
  open: (_state: MarkdownSerializerState, mark: Mark, parent: PMNode, index: number) =>
    needsTag(mark, parent, index) ? `<${tag}>` : marker,
  close: (_state: MarkdownSerializerState, mark: Mark, parent: PMNode, index: number) =>
    needsTag(mark, parent, index - 1) ? `</${tag}>` : marker,
  mixable: true,
  expelEnclosingWhitespace: true,
});

const marks = {
  em: delimiter("*", "em"),
  strong: delimiter("**", "strong"),
  strikethrough: delimiter("~~", "del"),
  link: {
    open(state: MarkdownSerializerState, mark: Mark, parent: PMNode, index: number) {
      state.inAutolink = isPlainUrl(mark, parent, index);
      if (!state.inAutolink) (state as State).inLink = true;
      return state.inAutolink ? "<" : "[";
    },
    close(state: MarkdownSerializerState, mark: Mark) {
      const { inAutolink } = state;
      state.inAutolink = undefined;
      (state as State).inLink = false;
      return inAutolink ? ">" : `]${target(mark.attrs.href, mark.attrs.title)}`;
    },
    mixable: true,
  },
  code: {
    open(state: MarkdownSerializerState, _mark: Mark, parent: PMNode, index: number) {
      if (isTableCode(state, parent.child(index))) return "<code>";
      const { ticks, pad, raw } = codeEdge(parent.child(index));
      return (raw ? "{% raw %}" : "") + ticks + pad;
    },
    close(state: MarkdownSerializerState, _mark: Mark, parent: PMNode, index: number) {
      if (isTableCode(state, parent.child(index - 1))) return "</code>";
      const { ticks, pad, raw } = codeEdge(parent.child(index - 1));
      return pad + ticks + (raw ? "{% endraw %}" : "");
    },
    escape: false,
  },
};

export function serializeBlocks(blocks: PMNode[]): string {
  if (blocks.length === 0) return "";
  const state = new State();
  state.renderContent(schema.nodes.doc.create(null, blocks));
  return state.out;
}
