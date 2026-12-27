import { NodeSelection, Plugin, PluginKey, TextSelection, type Command } from "prosemirror-state";
import type { MarkType } from "prosemirror-model";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { normalizeHref, safeHref, youtubeId, youtubeInclude } from "../markdown/links";
import { schema } from "../markdown/schema";
import {
  addColumnAfter,
  addRowAfter,
  blockTypeActive,
  deleteColumn,
  deleteRow,
  deleteTable,
  isMarkActive,
  markAttrs,
  markRangeAt,
  setHeadingLevel,
  setLink,
  tableAt,
  toggleBlockquote,
  toggleMark,
} from "../pm/commands";
import { h } from "./dom";
import { videoId } from "./node-views";

type Mode = "format" | "link" | "table" | "image" | "video" | "raw";

const linkingKey = new PluginKey<boolean>("linking");

/** Keeps the selected text highlighted while its link is being typed. */
const linkingPlugin = new Plugin<boolean>({
  key: linkingKey,
  state: { init: () => false, apply: (tr, linking) => tr.getMeta(linkingKey) ?? linking },
  props: {
    decorations(state) {
      const { from, to, empty } = state.selection;
      return linkingKey.getState(state) && !empty ? DecorationSet.create(state.doc, [Decoration.inline(from, to, { class: "linking" })]) : null;
    },
  },
});

const LINK_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6.6 9.4a2.8 2.8 0 0 0 4 0l2.2-2.2a2.8 2.8 0 0 0-4-4L8 4M9.4 6.6a2.8 2.8 0 0 0-4 0L3.2 8.8a2.8 2.8 0 0 0 4 4L8 12"/></svg>';

/**
 * The small dark bar that floats by what is selected: styles for text, the address of a link or video,
 * a description for a picture, rows and columns for a table.
 */
export function toolbar(getView: () => EditorView) {
  const bar = h("div", { class: "bubble", role: "toolbar", hidden: true });
  document.body.append(bar);
  let mode: Mode | null = null;
  let shownFor = "";
  let dismissed = "";
  let pointerDown = false;

  // The bar must not take the selection away from the text; its inputs still need the click.
  bar.addEventListener("mousedown", (event) => {
    if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
  });

  const button = (label: string, title: string, onclick: () => void, style?: string, pressed?: boolean) =>
    h("button", { type: "button", title, "aria-label": title, class: style, "aria-pressed": pressed === undefined ? undefined : String(pressed), onclick }, label);
  const run = (command: Command) => () => {
    const view = getView();
    command(view.state, view.dispatch, view);
    view.focus();
  };
  const setLinking = (on: boolean) => {
    const view = getView();
    if (linkingKey.getState(view.state) !== on) view.dispatch(view.state.tr.setMeta(linkingKey, on).setMeta("addToHistory", false));
  };

  /** Saves on Enter or when leaving it; Escape leaves things as they were. */
  function field(value: string, placeholder: string, save: (value: string) => void): HTMLInputElement {
    const input = h("input", { type: "text", placeholder, "aria-label": placeholder, value });
    let settled = false;
    const finish = (keep: boolean, refocus: boolean) => {
      if (settled) return;
      settled = true;
      setLinking(false);
      if (keep && input.value.trim() !== value) save(input.value.trim());
      shownFor = "";
      if (refocus) getView().focus();
      setTimeout(update);
    };
    input.addEventListener("focus", () => (settled = false));
    input.addEventListener("blur", () => finish(true, false));
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== "Escape") return;
      event.preventDefault();
      finish(event.key === "Enter", true);
    });
    return input;
  }

  const linkField = (href: string) =>
    field(href, "Paste or type a link", (value) => {
      const view = getView();
      const { selection } = view.state;
      const link = selection.empty ? markRangeAt(view.state, schema.marks.link) : null;
      if (link) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, link.from, link.to)));
      setLink(value ? normalizeHref(value) : null)(view.state, view.dispatch, view);
      if (link) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, selection.head)));
    });

  function askLink() {
    const view = getView();
    setLinking(true);
    mode = "link";
    shownFor = "asking";
    const input = linkField(markAttrs(view.state, schema.marks.link)?.href ?? "");
    bar.replaceChildren(input);
    bar.hidden = false;
    place(view);
    input.focus();
    input.select();
  }

  function setNodeAttrs(attrs: object) {
    const { state, dispatch } = getView();
    if (!(state.selection instanceof NodeSelection)) return;
    const { from, node } = state.selection;
    const tr = state.tr.setNodeMarkup(from, undefined, { ...node.attrs, ...attrs });
    dispatch(tr.setSelection(NodeSelection.create(tr.doc, from)));
  }

  function content(view: EditorView, wanted: Mode): (Node | string)[] {
    const { state } = view;
    const { marks, nodes } = schema;
    if (wanted === "format") {
      const mark = (label: string, title: string, type: MarkType, style: string) => button(label, title, run(toggleMark(type)), style, isMarkActive(state, type));
      const heading = (level: number, title: string) => {
        const on = blockTypeActive(state, nodes.heading, { level });
        return button(`H${level}`, title, run(setHeadingLevel(on ? 0 : level)), "", on);
      };
      const link = button("", "Link", askLink, "", isMarkActive(state, marks.link));
      link.innerHTML = LINK_ICON;
      return [
        mark("B", "Bold", marks.strong, "bold"),
        mark("i", "Italic", marks.em, "italic"),
        mark("S", "Strikethrough", marks.strikethrough, "strike"),
        mark("<>", "Code", marks.code, "mono"),
        link,
        heading(2, "Heading"),
        heading(3, "Small heading"),
        button("\u201d", "Quote", run(toggleBlockquote()), "quote", blockTypeActive(state, nodes.blockquote)),
      ];
    }
    if (wanted === "link") {
      const href: string = markAttrs(state, marks.link)?.href ?? "";
      return [
        linkField(href),
        button("Open", "Open the link", () => window.open(safeHref(href), "_blank", "noopener")),
        button("Remove", "Remove the link", run(setLink(null))),
      ];
    }
    if (wanted === "table") {
      const { $from } = state.selection;
      const inHeader = Array.from({ length: $from.depth }, (_, i) => $from.node(i + 1)).some((node) => node.type === schema.nodes.table_header);
      return [
        "Row",
        button("+", "Add a row", run(addRowAfter)),
        // A Markdown table always has its header row.
        ...(inHeader ? [] : [button("\u2212", "Delete the row", run(deleteRow))]),
        "Column",
        button("+", "Add a column", run(addColumnAfter)),
        button("\u2212", "Delete the column", run(deleteColumn)),
        button("Remove", "Remove the table", run(deleteTable)),
      ];
    }
    const { node, from } = state.selection as NodeSelection;
    if (wanted === "image") return [field(node.attrs.alt ?? "", "Describe this image", (alt) => setNodeAttrs({ alt }))];
    if (wanted === "video") {
      return [
        field(`https://youtu.be/${videoId(node.attrs.src)}`, "YouTube link", (value) => {
          const id = youtubeId(value);
          if (id) setNodeAttrs({ src: youtubeInclude(id) });
        }),
      ];
    }
    return [button("Edit source", "Edit source", () => view.nodeDOM(from)?.dispatchEvent(new Event("edit-source")))];
  }

  function modeFor(view: EditorView): Mode | null {
    const { state } = view;
    const { selection } = state;
    if (selection instanceof NodeSelection) {
      if (selection.node.type === schema.nodes.image) return "image";
      if (selection.node.type === schema.nodes.raw) return videoId(selection.node.attrs.src) ? "video" : "raw";
      return null;
    }
    if (selection instanceof TextSelection) {
      if (selection.$from.parent.type.spec.code) return null;
      if (!selection.empty) return state.doc.textBetween(selection.from, selection.to).trim() ? "format" : null;
      if (markRangeAt(state, schema.marks.link)) return "link";
    }
    return tableAt(state) ? "table" : null;
  }

  function place(view: EditorView) {
    const { state } = view;
    const { selection } = state;
    const node = mode === "table" ? view.nodeDOM(tableAt(state)?.pos ?? 0) : selection instanceof NodeSelection ? view.nodeDOM(selection.from) : null;
    let box: { left: number; right: number; top: number; bottom: number };
    if (node instanceof HTMLElement) box = node.getBoundingClientRect();
    else {
      const start = view.coordsAtPos(selection.from, 1);
      const end = view.coordsAtPos(selection.to, selection.empty ? 1 : -1);
      const text = view.dom.getBoundingClientRect();
      const oneLine = Math.abs(start.top - end.top) < 4;
      box = { left: oneLine ? start.left : text.left, right: oneLine ? end.right : text.right, top: start.top, bottom: end.bottom };
    }
    const { offsetWidth: width, offsetHeight: height } = bar;
    const caret = mode === "link" && selection.empty;
    const middle = mode === "table" ? box.left + width / 2 : caret ? box.left + width / 2 - 20 : (box.left + box.right) / 2;
    const above = box.top - height - 8;
    // A touch screen's own menu sits above the selection; and at the top of the window there is no room.
    const below = mode !== "table" && (caret || above < 60 || (mode === "format" && matchMedia("(pointer: coarse)").matches));
    bar.style.left = `${Math.max(12, Math.min(middle - width / 2, document.documentElement.clientWidth - width - 12))}px`;
    bar.style.top = `${below ? Math.min(box.bottom + 8, innerHeight - height - 12) : Math.max(60, above)}px`;
    bar.style.visibility = box.bottom < 52 || box.top > innerHeight ? "hidden" : "";
  }

  function hide() {
    bar.hidden = true;
    mode = null;
    shownFor = "";
  }

  function update() {
    const view = getView();
    if (!view || view.isDestroyed || bar.contains(document.activeElement)) return;
    const wanted = view.hasFocus() && view.editable && !pointerDown ? modeFor(view) : null;
    const { from, to } = view.state.selection;
    if (dismissed !== `${from}-${to}`) dismissed = "";
    if (!wanted || dismissed) return hide();
    const key = `${wanted}:${from}-${to}`;
    if (key !== shownFor || wanted === "format") {
      mode = wanted;
      bar.replaceChildren(...content(view, wanted));
      bar.hidden = false;
      shownFor = key;
    }
    place(view);
  }

  const down = (event: PointerEvent) => {
    if (!bar.contains(event.target as Node)) pointerDown = true;
  };
  const up = () => {
    if (!pointerDown) return;
    pointerDown = false;
    setTimeout(update);
  };
  const moved = () => {
    if (!bar.hidden) place(getView());
  };
  const stop = new AbortController();
  const { signal } = stop;
  document.addEventListener("pointerdown", down, { capture: true, signal });
  document.addEventListener("pointerup", up, { capture: true, signal });
  document.addEventListener("pointercancel", up, { capture: true, signal });
  addEventListener("scroll", moved, { passive: true, signal });
  addEventListener("resize", moved, { signal });

  const plugin = new Plugin({
    props: {
      handleKeyDown(view, event) {
        const { selection } = view.state;
        if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k") {
          event.preventDefault();
          const inCode = selection.$from.parent.type.spec.code;
          if (!inCode && (!selection.empty || markRangeAt(view.state, schema.marks.link))) askLink();
          return true;
        }
        if (event.key !== "Escape" || bar.hidden) return false;
        dismissed = `${selection.from}-${selection.to}`;
        hide();
        return true;
      },
      handleDOMEvents: {
        focus: () => void setTimeout(update),
        blur: () => void setTimeout(() => !bar.contains(document.activeElement) && hide()),
      },
    },
    view: () => ({ update: () => queueMicrotask(update) }),
  });

  return {
    plugins: [linkingPlugin, plugin],
    destroy() {
      stop.abort();
      bar.remove();
    },
  };
}
