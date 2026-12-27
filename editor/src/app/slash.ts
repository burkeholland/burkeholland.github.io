import type { Command } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { insertHorizontalRule, insertTable, setHeadingLevel, toggleBlockquote, toggleCodeBlock, toggleList } from "../pm/commands";
import { applySlashCommand, applySlashItem, slashMenuPlugin, type SlashState } from "../pm/slash-menu";
import { h } from "./dom";

interface Item {
  label: string;
  words: string;
  command?: Command;
  action?: () => void;
}

/** The menu that opens when typing `/`. */
export function slashMenu(getView: () => EditorView, actions: { image: () => void; video: () => void }) {
  const items: Item[] = [
    { label: "Heading", words: "heading h2 title section", command: setHeadingLevel(2) },
    { label: "Small heading", words: "small heading h3 subheading", command: setHeadingLevel(3) },
    { label: "Image", words: "image picture photo screenshot", action: actions.image },
    { label: "YouTube video", words: "youtube video embed", action: actions.video },
    { label: "Code", words: "code block snippet", command: toggleCodeBlock(null) },
    { label: "Quote", words: "quote blockquote", command: toggleBlockquote() },
    { label: "Bulleted list", words: "bulleted list bullet ul", command: toggleList("bullet") },
    { label: "Numbered list", words: "numbered list ol", command: toggleList("ordered") },
    { label: "Table", words: "table grid", command: insertTable(3, 3) },
    { label: "Divider", words: "divider line hr rule", command: insertHorizontalRule() },
  ];
  const menu = h("div", { class: "slash", role: "listbox", hidden: true, onmousedown: (event: Event) => event.preventDefault() });
  document.body.append(menu);
  let shown: Item[] = [];
  let active = 0;
  let query = "";

  const run = (item: Item) => {
    const view = getView();
    if (item.action) return applySlashItem(view, item.action);
    applySlashCommand(view, item.command!);
    view.focus();
  };

  const mark = () => {
    [...menu.children].forEach((child, i) => child.setAttribute("aria-selected", String(i === active)));
    menu.children[active]?.scrollIntoView({ block: "nearest" });
  };

  const option = (item: Item, i: number) =>
    h(
      "button",
      {
        type: "button",
        role: "option",
        tabindex: "-1",
        onmousemove: () => {
          if (active === i) return;
          active = i;
          mark();
        },
        onclick: () => run(item),
      },
      item.label,
    );

  const onState = (state: SlashState | null) => {
    if (!state) {
      menu.hidden = true;
      query = "";
      return;
    }
    if (state.query !== query || menu.hidden) active = 0;
    query = state.query;
    const wanted = query.trim().toLowerCase().split(/\s+/);
    shown = items.filter((item) => wanted.every((word) => item.words.split(" ").some((other) => other.startsWith(word))));
    menu.hidden = !shown.length;
    menu.replaceChildren(...shown.map(option));
    if (menu.hidden) return;
    mark();
    const { left, top, bottom } = state.coords;
    const height = menu.offsetHeight;
    const above = bottom + 8 + height > innerHeight && top - 8 - height > 0;
    menu.style.left = `${Math.max(12, Math.min(left, innerWidth - menu.offsetWidth - 12))}px`;
    menu.style.top = `${above ? top - 8 - height : bottom + 8}px`;
  };

  const plugin = slashMenuPlugin({
    onState,
    onKey(key) {
      if (menu.hidden) return false;
      const last = shown.length - 1;
      if (key === "Enter" || key === "Tab") run(shown[active]);
      else {
        if (key === "ArrowDown") active = active === last ? 0 : active + 1;
        else if (key === "ArrowUp") active = active === 0 ? last : active - 1;
        else active = key === "Home" ? 0 : last;
        mark();
      }
      return true;
    },
  });
  return { plugin, destroy: () => menu.remove() };
}
