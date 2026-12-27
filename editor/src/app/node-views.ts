import type { Node as PMNode } from "prosemirror-model";
import type { EditorView, NodeView } from "prosemirror-view";
import { youtubeId } from "../markdown/links";
import { setCodeBlockLanguage } from "../pm/commands";
import { h } from "./dom";
import { showImage } from "./images";

type Position = () => number | undefined;

export function imageView(node: PMNode): NodeView {
  const dom = h("img", { alt: node.attrs.alt ?? "", "data-src": node.attrs.src, title: node.attrs.title });
  showImage(dom, node.attrs.src);
  return {
    dom,
    update(next) {
      if (next.type !== node.type || next.attrs.src !== node.attrs.src) return false;
      node = next;
      dom.alt = next.attrs.alt ?? "";
      return true;
    },
  };
}

export function codeView(node: PMNode, view: EditorView, position: Position): NodeView {
  const language = h("input", {
    class: "language",
    contenteditable: "false",
    placeholder: "language",
    "aria-label": "Language",
    spellcheck: "false",
    value: node.attrs.language ?? "",
  });
  const contentDOM = h("code");
  const dom = h("div", { class: "code" }, h("pre", {}, contentDOM), language);
  const save = () => {
    const at = position();
    const value = language.value.trim();
    if (at !== undefined && value !== (node.attrs.language ?? "")) setCodeBlockLanguage(at, value || null)(view.state, view.dispatch, view);
  };
  language.addEventListener("change", save);
  language.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== "Escape") return;
    event.preventDefault();
    save();
    view.focus();
  });
  return {
    dom,
    contentDOM,
    update(next) {
      if (next.type !== node.type) return false;
      node = next;
      if (document.activeElement !== language) language.value = next.attrs.language ?? "";
      return true;
    },
    stopEvent: (event) => event.target === language,
    ignoreMutation: (mutation) => mutation.type !== "selection" && !contentDOM.contains(mutation.target),
  };
}

/** The YouTube video a raw block shows, if that is all it does. */
export function videoId(src: string): string | null {
  return /^\{%\s*include\s+youtubePlayer\.html\s+id="([\w-]{11})"\s*%\}$/.exec(src.trim())?.[1] ?? null;
}

const REMOVED = "script, style, link, meta, base, iframe, object, embed, form, input, button, textarea, select";

function preview(src: string): Node {
  const text = src.trim();
  const frame = /<iframe[^>]*\ssrc="([^"]+)"/i.exec(text)?.[1];
  const video = videoId(text) ?? (frame ? youtubeId(frame.replace(/^\/\//, "https://")) : null);
  if (video) {
    return h("span", { class: "video" }, h("img", { src: `https://i.ytimg.com/vi/${video}/hqdefault.jpg`, alt: "YouTube video", draggable: "false" }));
  }

  const source = h("code", { class: "source" }, text);
  const centered = /^\{%\s*include\s+center\.html\s+url="([^"]+)"/.exec(text)?.[1];
  const html = centered ? `<img src="${centered}">` : text;
  if (!html.startsWith("<") || /\{[%{]/.test(html)) return source;

  const body = new DOMParser().parseFromString(html, "text/html").body;
  body.querySelectorAll(REMOVED).forEach((element) => element.remove());
  for (const element of body.querySelectorAll("*")) {
    for (const { name, value } of [...element.attributes]) {
      const unsafe = /^(on|id$|contenteditable)/i.test(name) || /^\s*javascript:/i.test(value) || (name === "style" && /position|z-index/i.test(value));
      if (unsafe) element.removeAttribute(name);
    }
  }
  if (!body.textContent!.trim() && !body.querySelector("img[src], video, svg, hr")) return source;
  const result = h("div", {}, ...body.childNodes);
  result.querySelectorAll("img").forEach((image) => showImage(image, image.getAttribute("src") ?? ""));
  result.addEventListener("click", (event) => event.preventDefault());
  return result;
}

/** HTML, Liquid and videos, shown the way the site shows them. "edit-source" swaps in their source. */
export function rawView(node: PMNode, view: EditorView, position: Position): NodeView {
  const dom = h("div", { class: "raw" }, preview(node.attrs.src));
  let editing = false;

  const edit = () => {
    if (editing || !view.editable) return;
    editing = true;
    const area = h("textarea", { spellcheck: "false", "aria-label": "Source" });
    area.value = node.attrs.src;
    const fit = () => {
      area.style.height = "auto";
      area.style.height = `${area.scrollHeight + 2}px`;
    };
    const done = (refocus: boolean) => {
      if (!editing) return;
      editing = false;
      const at = position();
      const src = area.value.trim();
      dom.replaceChildren(preview(node.attrs.src));
      if (at !== undefined && src !== node.attrs.src.trim()) {
        const { tr } = view.state;
        view.dispatch(src ? tr.setNodeMarkup(at, undefined, { src }) : tr.delete(at, at + node.nodeSize));
      }
      if (refocus) view.focus();
    };
    area.addEventListener("input", fit);
    area.addEventListener("blur", () => done(false));
    area.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" && !(event.key === "Enter" && (event.ctrlKey || event.metaKey))) return;
      event.preventDefault();
      event.stopPropagation();
      done(true);
    });
    dom.replaceChildren(area);
    fit();
    area.focus();
  };
  dom.addEventListener("dblclick", edit);
  dom.addEventListener("edit-source", edit);

  return {
    dom,
    update(next) {
      if (next.type !== node.type) return false;
      const changed = next.attrs.src !== node.attrs.src;
      node = next;
      if (changed && !editing) dom.replaceChildren(preview(next.attrs.src));
      return true;
    },
    stopEvent: () => editing,
    ignoreMutation: () => true,
  };
}
