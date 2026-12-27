import { DOMParser, DOMSerializer, Fragment, Slice, type Node as PMNode } from "prosemirror-model";
import { Plugin, TextSelection, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { isUrl, normalizeHref, youtubeId, youtubeInclude } from "../markdown/links";
import { parseMarkdown } from "../markdown/parse";
import { schema } from "../markdown/schema";

const BLOCK_START = /^\s{0,3}(?:#{1,6}\s|[-*+]\s|>|\d+[.)]\s|```|~~~|\|)/;
const INLINE = /\[[^\]]*\]\([^)]*\)|\*\*[^*\n]+\*\*|!\[[^\]]*\]\(/;

function looksLikeMarkdown(text: string): boolean {
  const lines = text.split("\n");
  return lines.length > 1 && lines.some((line) => BLOCK_START.test(line) || INLINE.test(line));
}

/** Cells copied from a spreadsheet, as a Markdown table. */
export function tableFromTabs(text: string): string | null {
  const rows = text.replace(/\n+$/, "").split("\n").map((line) => line.split("\t"));
  if (rows.length < 2 || rows[0].length < 2 || rows.some((row) => row.length !== rows[0].length)) return null;
  const line = (cells: string[]) => `| ${cells.map((cell) => cell.trim().replace(/[\\|]/g, "\\$&")).join(" | ")} |`;
  return [line(rows[0]), line(rows[0].map(() => "---")), ...rows.slice(1).map(line)].join("\n");
}

/** Whether a slice is only lines of text, without any styles or structure. */
function isPlain(slice: Slice): boolean {
  let plain = true;
  slice.content.descendants((node) => {
    if (node.isText ? node.marks.length : node.type !== schema.nodes.paragraph && node.type !== schema.nodes.hard_break) plain = false;
    return plain;
  });
  return plain;
}

const paste = (view: EditorView, tr: Transaction) => view.dispatch(tr.setMeta("paste", true).setMeta("uiEvent", "paste").scrollIntoView());

/** Puts a block in place of the empty paragraph the caret is in, or after the current block. */
export function insertBlock(view: EditorView, node: PMNode) {
  const { tr, selection } = view.state;
  const { $from } = selection;
  const empty = $from.depth > 0 && $from.parent.type === schema.nodes.paragraph && !$from.parent.content.size;
  const at = empty ? $from.before() : $from.depth ? $from.after() : selection.to;
  tr.replaceWith(at, empty ? $from.after() : at, node);
  const end = at + node.nodeSize;
  if (end >= tr.doc.content.size) tr.insert(end, schema.nodes.paragraph.create());
  tr.setSelection(TextSelection.near(tr.doc.resolve(end), 1));
  view.dispatch(tr.scrollIntoView());
}

export const videoBlock = (id: string) => schema.nodes.raw.create({ src: youtubeInclude(id) });

/** Puts links on the bare addresses in pasted plain text. */
function linkAddresses(fragment: Fragment): Fragment {
  const nodes: PMNode[] = [];
  fragment.forEach((node) => {
    if (!node.isText) return void nodes.push(node.copy(linkAddresses(node.content)));
    let at = 0;
    for (const match of node.text!.matchAll(/https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]]/g)) {
      if (match.index > at) nodes.push(node.cut(at, match.index));
      at = match.index + match[0].length;
      nodes.push(node.cut(match.index, at).mark(schema.marks.link.create({ href: match[0] }).addToSet(node.marks)));
    }
    if (at < node.text!.length) nodes.push(node.cut(at));
  });
  return Fragment.fromArray(nodes);
}

/**
 * HTML and Liquid keep their exact source when copied within the editor. A copy is signed with a key only
 * this browser knows, so another site cannot put hidden code in what is pasted here.
 */
const KEY = "blog-admin-paste-key";
if (!localStorage.getItem(KEY)) localStorage.setItem(KEY, crypto.randomUUID());
const pasteKey = localStorage.getItem(KEY)!;

const { raw, html_inline } = schema.nodes;
export const clipboardSerializer = new DOMSerializer(
  {
    ...DOMSerializer.nodesFromSchema(schema),
    raw: (node) => ["div", { "data-raw": node.attrs.src, "data-key": pasteKey }],
    html_inline: (node) => ["span", { "data-html": node.attrs.html, "data-key": pasteKey }, node.attrs.html],
  },
  DOMSerializer.marksFromSchema(schema),
);
export const clipboardParser = new DOMParser(schema, [
  { tag: `div[data-raw][data-key="${pasteKey}"]`, node: raw.name, getAttrs: (dom) => ({ src: dom.getAttribute("data-raw") }) },
  { tag: `span[data-html][data-key="${pasteKey}"]`, node: html_inline.name, getAttrs: (dom) => ({ html: dom.getAttribute("data-html") }) },
  ...DOMParser.fromSchema(schema).rules.filter((rule) => !("node" in rule) || (rule.node !== raw.name && rule.node !== html_inline.name)),
]);

/** Makes what is pasted what was meant: links, videos, tables and Markdown. */
export const smartPaste = () =>
  new Plugin({
    props: {
      handlePaste(view, event, slice) {
        const { selection, tr } = view.state;
        const text = (event.clipboardData?.getData("text/plain") ?? "").replace(/\r\n?/g, "\n").trim();
        if (!text || selection.$from.parent.type.spec.code) return false;

        if (isUrl(text)) {
          const link = schema.marks.link.create({ href: normalizeHref(text) });
          if (selection instanceof TextSelection && !selection.empty) {
            if (!selection.$from.sameParent(selection.$to)) return false;
            paste(view, tr.addMark(selection.from, selection.to, link));
            return true;
          }
          const video = youtubeId(text);
          if (video && selection.$from.depth === 1 && !selection.$from.parent.content.size) {
            insertBlock(view, videoBlock(video));
            return true;
          }
          paste(view, tr.replaceSelectionWith(schema.text(text, link.addToSet(selection.$from.marks())), false));
          return true;
        }

        if (event.clipboardData?.getData("text/html") && !isPlain(slice)) return false;
        const table = tableFromTabs(text);
        if (table || looksLikeMarkdown(text)) {
          paste(view, tr.replaceSelection(Slice.maxOpen(parseMarkdown(table ?? text).doc.content)));
          return true;
        }
        if (!/https?:\/\//.test(text) || !isPlain(slice)) return false;
        paste(view, tr.replaceSelection(new Slice(linkAddresses(slice.content), slice.openStart, slice.openEnd)));
        return true;
      },
    },
  });
