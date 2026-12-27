import { Schema, type DOMOutputSpec, type MarkSpec, type NodeSpec } from "prosemirror-model";
import { tableNodes } from "prosemirror-tables";
import { safeHref } from "./links";

/** The Markdown the blog uses. Anything else is a `raw` block or `html_inline`, which keep their source as written. */

const tables = tableNodes({
  tableGroup: "block",
  cellContent: "inline*",
  cellAttributes: {
    align: {
      default: null,
      getFromDOM: (dom) => (dom as HTMLElement).style.textAlign || null,
      setDOMAttr(value, attrs) {
        if (value) attrs.style = `text-align: ${value}`;
      },
    },
  },
});

const nodes: Record<string, NodeSpec> = {
  doc: { content: "block+" },

  paragraph: {
    content: "inline*",
    group: "block",
    parseDOM: [{ tag: "p" }],
    toDOM: () => ["p", 0],
  },

  heading: {
    attrs: { level: { default: 2 } },
    content: "inline*",
    group: "block",
    defining: true,
    parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
    toDOM: (node) => [`h${node.attrs.level}`, 0],
  },

  blockquote: {
    content: "block+",
    group: "block",
    defining: true,
    parseDOM: [{ tag: "blockquote" }],
    toDOM: () => ["blockquote", 0],
  },

  code_block: {
    attrs: { language: { default: null } },
    content: "text*",
    marks: "",
    group: "block",
    code: true,
    defining: true,
    parseDOM: [
      {
        tag: "pre",
        preserveWhitespace: "full",
        getAttrs: (dom) => ({ language: (dom as HTMLElement).getAttribute("data-language") || null }),
      },
    ],
    toDOM: (node) => ["pre", { "data-language": node.attrs.language ?? "" }, ["code", 0]] as DOMOutputSpec,
  },

  bullet_list: {
    attrs: { bullet: { default: "-" }, tight: { default: true } },
    content: "list_item+",
    group: "block",
    parseDOM: [{ tag: "ul" }],
    toDOM: (node) => ["ul", { "data-tight": node.attrs.tight ? "true" : "false" }, 0],
  },

  ordered_list: {
    attrs: { start: { default: 1 }, tight: { default: true } },
    content: "list_item+",
    group: "block",
    parseDOM: [{ tag: "ol", getAttrs: (dom) => ({ start: Number((dom as HTMLElement).getAttribute("start") ?? 1) }) }],
    toDOM: (node) =>
      [
        "ol",
        { start: node.attrs.start === 1 ? undefined : node.attrs.start, "data-tight": node.attrs.tight ? "true" : "false" },
        0,
      ] as DOMOutputSpec,
  },

  list_item: {
    attrs: { checked: { default: null } },
    content: "paragraph block*",
    defining: true,
    parseDOM: [
      {
        tag: "li",
        getAttrs: (dom) => {
          const checked = (dom as HTMLElement).getAttribute("data-checked");
          return { checked: checked === null ? null : checked === "true" };
        },
      },
    ],
    toDOM: (node) =>
      node.attrs.checked === null
        ? ["li", 0]
        : ["li", { "data-checked": node.attrs.checked ? "true" : "false", class: "task-item" }, 0],
  },

  horizontal_rule: {
    group: "block",
    parseDOM: [{ tag: "hr" }],
    toDOM: () => ["hr"],
  },

  raw: {
    attrs: { src: {} },
    group: "block",
    atom: true,
    selectable: true,
    draggable: true,
    parseDOM: [{ tag: "div[data-raw]", getAttrs: (dom) => ({ src: (dom as HTMLElement).getAttribute("data-raw") }) }],
    toDOM: (node) => ["div", { "data-raw": node.attrs.src }],
  },

  ...tables,

  text: { group: "inline" },

  image: {
    inline: true,
    group: "inline",
    draggable: true,
    attrs: { src: {}, alt: { default: null }, title: { default: null } },
    parseDOM: [
      {
        tag: "img[src]",
        getAttrs: (dom) => {
          const el = dom as HTMLElement;
          return {
            src: el.getAttribute("data-src") ?? el.getAttribute("src"),
            alt: el.getAttribute("alt") || null,
            title: el.getAttribute("title"),
          };
        },
      },
    ],
    toDOM: (node) => ["img", { src: node.attrs.src, alt: node.attrs.alt ?? "", title: node.attrs.title ?? undefined }],
  },

  hard_break: {
    inline: true,
    group: "inline",
    selectable: false,
    parseDOM: [{ tag: "br" }],
    toDOM: () => ["br"],
  },

  /** Inline HTML, Liquid tags and footnote references. */
  html_inline: {
    inline: true,
    group: "inline",
    atom: true,
    attrs: { html: {} },
    parseDOM: [{ tag: "span[data-html]", getAttrs: (dom) => ({ html: (dom as HTMLElement).getAttribute("data-html") }) }],
    toDOM: (node) => ["span", { class: "raw-inline", "data-html": node.attrs.html, contenteditable: "false" }, node.attrs.html],
  },
};

const marks: Record<string, MarkSpec> = {
  link: {
    attrs: { href: {}, title: { default: null } },
    inclusive: false,
    parseDOM: [
      {
        tag: "a[href]",
        getAttrs: (dom) => {
          const href = (dom as HTMLElement).getAttribute("href")!;
          // A pasted link that runs code is only text here.
          return safeHref(href) === "#" && href !== "#" ? false : { href, title: (dom as HTMLElement).getAttribute("title") };
        },
      },
    ],
    toDOM: (mark) => ["a", { href: safeHref(mark.attrs.href), title: mark.attrs.title ?? undefined, rel: "noopener" }, 0],
  },
  em: {
    parseDOM: [{ tag: "i" }, { tag: "em" }, { style: "font-style=italic" }],
    toDOM: () => ["em", 0],
  },
  strong: {
    parseDOM: [
      { tag: "strong" },
      { tag: "b", getAttrs: (node) => (node as HTMLElement).style.fontWeight !== "normal" && null },
      { style: "font-weight", getAttrs: (value) => /^(bold(er)?|[5-9]\d{2,})$/.test(value as string) && null },
    ],
    toDOM: () => ["strong", 0],
  },
  strikethrough: {
    parseDOM: [{ tag: "s" }, { tag: "del" }, { tag: "strike" }, { style: "text-decoration=line-through" }],
    toDOM: () => ["s", 0],
  },
  code: {
    code: true,
    parseDOM: [{ tag: "code" }],
    toDOM: () => ["code", 0],
  },
};

export const schema = new Schema({ nodes, marks });
