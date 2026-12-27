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

const REMOVED = ["script", "style", "link", "meta", "base", "iframe", "object", "embed", "form", "input", "button", "textarea", "select"];
const TAGS = new RegExp(`<(${REMOVED.join("|")})\\b`, "i");

/** Whether HTML does more than its preview shows. Works on the source, so no trick of the parser can hide it. */
function hides(html: string): boolean {
  const page = new DOMParser().parseFromString(html, "text/html");
  return (
    TAGS.test(html.replace(/<iframe[^>]*><\/iframe>/i, (frame) => (frameVideo(frame) ? "" : frame))) ||
    /[\s"'/]on\w+\s*=|javascript\s*:|srcdoc/i.test(html) ||
    [...page.querySelectorAll("*")].some((element) => [...element.attributes].some(({ value }) => /javascript:/i.test(value.replace(/[\u0000-\u0020]/g, ""))))
  );
}

const frameVideo = (html: string) => {
  const src = /<iframe[^>]*\ssrc="([^"]+)"/i.exec(html)?.[1];
  return src ? youtubeId(src.replace(/^\/\//, "https://")) : null;
};

function preview(src: string): Node[] {
  const text = src.trim();
  const source = h("code", { class: "source" }, text);
  const video = videoId(text) ?? frameVideo(text);
  if (video) {
    const picture = h("img", { src: `https://i.ytimg.com/vi/${video}/hqdefault.jpg`, alt: "YouTube video", draggable: "false" });
    return [h("span", { class: "video" }, picture), ...(hides(text) ? [source] : [])];
  }

  const centered = /^\{%\s*include\s+center\.html\s+url="([^"]+)"/.exec(text)?.[1];
  const html = centered ? `<img src="${centered}">` : text;
  if (!html.startsWith("<") || /\{[%{]/.test(html)) return [source];

  const body = new DOMParser().parseFromString(html, "text/html").body;
  body.querySelectorAll(REMOVED.join()).forEach((element) => element.remove());
  for (const element of body.querySelectorAll("*")) {
    for (const { name, value } of [...element.attributes]) {
      const unsafe = /^(on|id$|contenteditable)/i.test(name) || /^\s*javascript:/i.test(value) || (name === "style" && /position|z-index/i.test(value));
      if (unsafe) element.removeAttribute(name);
    }
  }
  if (!body.textContent!.trim() && !body.querySelector("img[src], video, svg, hr")) return [source];
  const result = h("div", {}, ...body.childNodes);
  result.querySelectorAll("img").forEach((image) => showImage(image, image.getAttribute("src") ?? ""));
  result.addEventListener("click", (event) => event.preventDefault());
  return hides(text) ? [result, source] : [result];
}

/** HTML, Liquid and videos, shown the way the site shows them. "edit-source" swaps in their source. */
export function rawView(node: PMNode, view: EditorView, position: Position): NodeView {
  const dom = h("div", { class: "raw" }, ...preview(node.attrs.src));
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
      dom.replaceChildren(...preview(node.attrs.src));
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
      if (changed && !editing) dom.replaceChildren(...preview(next.attrs.src));
      return true;
    },
    stopEvent: () => editing,
    ignoreMutation: () => true,
  };
}
