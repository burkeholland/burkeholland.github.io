import { baseKeymap, chainCommands, createParagraphNear, exitCode, liftEmptyBlock, newlineInCode, splitBlock } from "prosemirror-commands";
import { dropCursor } from "prosemirror-dropcursor";
import { gapCursor } from "prosemirror-gapcursor";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import type { Node as PMNode } from "prosemirror-model";
import { EditorState, Plugin, TextSelection, type Command } from "prosemirror-state";
import { tableEditing } from "prosemirror-tables";
import { canJoin } from "prosemirror-transform";
import { Decoration, DecorationSet, EditorView } from "prosemirror-view";
import { youtubeId } from "../markdown/links";
import { schema } from "../markdown/schema";
import { SourceDocument } from "../markdown/source";
import * as pm from "../pm/commands";
import { markdownInputRules } from "../pm/inputrules";
import { h, pickFile } from "./dom";
import { codeView, imageView, rawView } from "./node-views";
import { clipboardParser, clipboardSerializer, insertBlock, smartPaste, videoBlock } from "./paste";
import { slashMenu } from "./slash";
import { toolbar } from "./toolbar";

export type Editor = ReturnType<typeof createEditor>;

const PLACEHOLDER = "Write, or type / for more";
const { marks, nodes } = schema;

function shortcuts(): Plugin[] {
  const enter = chainCommands(
    pm.addRowOnEnterAtEnd,
    pm.codeFenceOnEnter,
    pm.splitListItemUnchecked,
    pm.liftEmptyQuoteParagraph,
    pm.exitCodeBlockOnTripleEnter,
    newlineInCode,
    createParagraphNear,
    liftEmptyBlock,
    splitBlock,
  );
  const keys: Record<string, Command> = {
    "Mod-z": undo,
    "Shift-Mod-z": redo,
    "Mod-y": redo,
    "Mod-b": pm.toggleMark(marks.strong),
    "Mod-i": pm.toggleMark(marks.em),
    "Mod-`": pm.toggleMark(marks.code),
    "Mod-Shift-x": pm.toggleMark(marks.strikethrough),
    "Mod-Shift-7": pm.toggleList("ordered"),
    "Mod-Shift-8": pm.toggleList("bullet"),
    "Mod-Shift-.": pm.toggleBlockquote(),
    "Mod-Alt-c": pm.toggleCodeBlock(null),
    Enter: enter,
    "Shift-Enter": chainCommands(exitCode, pm.insertHardBreak(), enter),
    Backspace: chainCommands(
      pm.deleteEmptyTableOnBackspace,
      pm.liftFirstListItemOnBackspace,
      pm.deleteEmptyLaterListItemOnBackspace,
      pm.liftFirstQuoteParagraphOnBackspace,
      pm.codeBlockToParagraphOnBackspace,
      pm.headingToParagraphOnBackspace,
      baseKeymap.Backspace,
    ),
    Tab: chainCommands(pm.goToNextCell(1), pm.addRowOnEnterAtEnd, pm.sinkListItem(nodes.list_item)),
    "Shift-Tab": chainCommands(pm.goToNextCell(-1), pm.liftListItem(nodes.list_item)),
    ArrowDown: pm.exitTableOnArrowDown,
    Escape: (state, dispatch) => {
      if (state.selection.empty) return false;
      dispatch?.(state.tr.setSelection(TextSelection.near(state.selection.$head)));
      return true;
    },
  };
  for (let level = 0; level <= 6; level++) keys[`Mod-Alt-${level}`] = pm.setHeadingLevel(level);
  return [keymap(keys), keymap(baseKeymap)];
}

/** Whether the caret can go on writing after the last block. */
const endsInText = (doc: PMNode) => doc.lastChild!.type === nodes.paragraph || doc.lastChild!.type === nodes.heading;

/**
 * Two lists of the same kind next to each other are one list to Jekyll, so they are here too. The first
 * row of a table is its only header, also after pasting cells. And a post always ends in a line to
 * write on; it is not saved while it is empty.
 */
const tidy = () =>
  new Plugin({
    appendTransaction(transactions, _old, { doc, tr }) {
      if (!transactions.some((transaction) => transaction.docChanged)) return null;
      const joins: number[] = [];
      doc.forEach((node, offset, i) => {
        const list = node.type === nodes.bullet_list || node.type === nodes.ordered_list;
        if (i && list && doc.child(i - 1).type === node.type && canJoin(doc, offset)) joins.unshift(offset);
      });
      doc.descendants((node, pos, _parent, index) => {
        if (node.type === nodes.table_row) {
          const type = index === 0 ? nodes.table_header : nodes.table_cell;
          node.forEach((cell, offset) => void (cell.type !== type && tr.setNodeMarkup(pos + 1 + offset, type, cell.attrs)));
        }
        return !node.isTextblock && node.type !== nodes.table_row;
      });
      for (const at of joins) tr.join(at);
      if (!endsInText(tr.doc)) tr.insert(tr.doc.content.size, nodes.paragraph.create());
      return tr.docChanged ? tr : null;
    },
  });

const placeholder = () =>
  new Plugin({
    props: {
      decorations({ doc }) {
        const first = doc.firstChild!;
        if (doc.childCount > 1 || first.type !== nodes.paragraph || first.content.size) return null;
        return DecorationSet.create(doc, [Decoration.node(0, first.nodeSize, { class: "empty", "data-placeholder": PLACEHOLDER })]);
      },
    },
  });

const pictures = (data: DataTransfer | null) => [...(data?.files ?? [])].filter((file) => file.type.startsWith("image/"));

/** The post's text. `addImage` keeps a picture with the draft and gives its address on the site. */
export function createEditor(options: { markdown: string; onChange: () => void; addImage: (file: File) => Promise<string | null> }) {
  let source = new SourceDocument(options.markdown);
  let editable = true;
  let view: EditorView;
  const getView = () => view;
  const markdown = () => source.toMarkdown(view.state.doc);

  async function addImages(files: File[], at?: number) {
    for (const file of files) {
      const src = await options.addImage(file);
      if (!src || view.isDestroyed) continue;
      if (at !== undefined) {
        const { doc, tr } = view.state;
        view.dispatch(tr.setSelection(TextSelection.near(doc.resolve(Math.min(at, doc.content.size)))));
        at = undefined;
      }
      pm.insertImage(src)(view.state, view.dispatch, view);
    }
    if (!view.isDestroyed) view.focus();
  }

  function askVideo() {
    const input = h("input", { type: "text", placeholder: "YouTube link", "aria-label": "YouTube link" });
    const box = h("div", { class: "bubble" }, input);
    const { left, bottom } = view.coordsAtPos(view.state.selection.from);
    let open = true;
    const close = (add: boolean) => {
      if (!open) return;
      open = false;
      const id = add ? youtubeId(input.value.trim()) : null;
      box.remove();
      if (id) insertBlock(view, videoBlock(id));
      view.focus();
    };
    input.addEventListener("input", () => youtubeId(input.value.trim()) && close(true));
    input.addEventListener("blur", () => close(true));
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close(false);
      if (event.key === "Enter") input.select();
    });
    document.body.append(box);
    box.style.left = `${Math.max(12, Math.min(left, innerWidth - box.offsetWidth - 12))}px`;
    box.style.top = `${bottom + 8}px`;
    input.focus();
  }

  const slash = slashMenu(getView, { image: () => pickFile("image/*", (file) => void addImages([file])), video: askVideo });
  const bubble = toolbar(getView);

  const mouseAndFiles = new Plugin({
    props: {
      handlePaste(target, event) {
        const files = pictures(event.clipboardData);
        // Office adds a picture of the text to copied text; the text is what was meant.
        if (!files.length || event.clipboardData?.getData("text/plain").trim() || target.state.selection.$from.parent.type.spec.code) return false;
        void addImages(files);
        return true;
      },
      handleDrop(target, event) {
        const files = pictures(event.dataTransfer);
        if (!files.length) return false;
        event.preventDefault();
        void addImages(files, target.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
        return true;
      },
      handleClick(_view, _pos, event) {
        const link = event.target instanceof HTMLElement ? event.target.closest("a") : null;
        if (!link || !(event.ctrlKey || event.metaKey)) return false;
        window.open(link.href, "_blank", "noopener");
        return true;
      },
      handleDOMEvents: {
        mousedown(target, event) {
          const item = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("li.task-item") : null;
          if (!item || event.clientX > item.getBoundingClientRect().left) return false;
          event.preventDefault();
          return pm.toggleTaskChecked(target.posAtDOM(item, 0) - 1)(target.state, target.dispatch, target);
        },
      },
    },
  });

  const plugins = [
    slash.plugin,
    ...bubble.plugins,
    markdownInputRules(),
    mouseAndFiles,
    smartPaste(),
    ...shortcuts(),
    dropCursor({ color: "#16285e", width: 2 }),
    gapCursor(),
    tableEditing(),
    history(),
    tidy(),
    placeholder(),
  ];
  const newState = () => {
    const state = EditorState.create({ doc: source.doc, plugins });
    return endsInText(source.doc)
      ? state
      : state.apply(state.tr.insert(state.doc.content.size, nodes.paragraph.create()).setMeta("addToHistory", false));
  };

  const dom = h("div", { class: "prose" });
  view = new EditorView(
    { mount: dom },
    {
      state: newState(),
      editable: () => editable,
      // Keeps the cursor clear of the bar above and the landscape below.
      scrollThreshold: { top: 72, bottom: 110, left: 0, right: 0 },
      scrollMargin: { top: 88, bottom: 150, left: 0, right: 0 },
      attributes: { role: "textbox", "aria-multiline": "true", "aria-label": "Post", spellcheck: "true" },
      clipboardParser,
      clipboardSerializer,
      nodeViews: { image: imageView, code_block: codeView, raw: rawView },
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr));
        if (tr.docChanged) options.onChange();
      },
    },
  );

  return {
    dom,
    markdown,
    setMarkdown(text: string) {
      if (text === markdown()) return;
      source = new SourceDocument(text);
      view.updateState(newState());
    },
    focus(at?: "start" | "end") {
      const { doc, tr } = view.state;
      if (at) view.dispatch(tr.setSelection(at === "start" ? TextSelection.atStart(doc) : TextSelection.atEnd(doc)));
      view.focus();
    },
    setEditable(value: boolean) {
      editable = value;
      view.setProps({});
    },
    destroy() {
      view.destroy();
      slash.destroy();
      bubble.destroy();
    },
  };
}
