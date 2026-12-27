import { excerpt } from "../post";
import { h, pickFile } from "./dom";
import { showImage } from "./images";
import { drawStamp, frameStamp } from "./pictures";
import type { Draft } from "./store";

type State = { kind: "idle" } | { kind: "drawing" } | { kind: "failed"; message: string };

/**
 * The post's stamp: the one by its title, and the controls to draw another. The work goes on when the
 * panel is closed.
 */
export function stampEditor(options: {
  current: () => string | null;
  draft: () => Draft | null;
  post: () => { title: string; body: string };
  save: (stamp: { name: string; blob: Blob }) => void;
  open: (button: HTMLElement) => void;
}) {
  let state: State = { kind: "idle" };
  let run = 0;
  let scene = "";
  const seen: string[] = [];
  const watchers = new Set<() => void>();
  const button = h("button", { type: "button", class: "stamp-button", title: "Change the stamp", "aria-label": "Change the stamp" });
  button.addEventListener("click", () => options.open(button));

  let shown: Blob | undefined;
  let shownUrl = "";
  function picture(className: string): HTMLElement {
    const image = h("img", { class: className, alt: "", width: 120, height: 138 });
    const blob = options.draft()?.files.stamp?.blob;
    const src = options.current();
    if (blob) {
      if (blob !== shown) {
        URL.revokeObjectURL(shownUrl);
        shown = blob;
        shownUrl = URL.createObjectURL(blob);
      }
      image.src = shownUrl;
    } else if (src) showImage(image, src);
    else return h("span", { class: `${className} blank` }, state.kind === "drawing" ? "Drawing\u2026" : "Stamp");
    if (state.kind === "drawing") image.classList.add("drawing");
    return image;
  }

  function changed(next?: State) {
    if (next) state = next;
    button.replaceChildren(picture("post-stamp"));
    watchers.forEach((watcher) => watcher());
  }

  async function make(work: () => Promise<{ name: string; blob: Blob }>) {
    const mine = ++run;
    changed({ kind: "drawing" });
    try {
      const stamp = await work();
      if (mine !== run) return;
      options.save(stamp);
      changed({ kind: "idle" });
    } catch (error) {
      if (mine === run) changed({ kind: "failed", message: error instanceof Error ? error.message : "Couldn't draw a stamp just now." });
    }
  }

  const draw = () =>
    make(async () => {
      const { title, body } = options.post();
      const drawn = await drawStamp({ title, text: excerpt(body), scene: scene.trim(), avoid: seen.slice(-5) });
      seen.push(drawn.scene);
      return drawn;
    });

  /** The stamp with its controls, for a panel. */
  function controls(): { element: HTMLElement; stop: () => void } {
    const preview = h("div", { class: "stamp-preview" });
    const problem = h("p", { class: "problem", role: "alert" });
    const input = h("input", { type: "text", placeholder: "What should it show?", "aria-label": "What should it show?", value: scene, maxlength: 300 });
    const again = h("button", { type: "button", onclick: () => void draw() });
    const own = h("button", { type: "button", onclick: () => pickFile("image/png,image/jpeg,image/webp", (file) => void make(() => frameStamp(file))) }, "Use my own");
    input.addEventListener("input", () => (scene = input.value));
    input.addEventListener("keydown", (event) => event.key === "Enter" && state.kind !== "drawing" && void draw());
    const update = () => {
      preview.replaceChildren(picture("post-stamp"));
      again.textContent = state.kind === "failed" ? "Try again" : has() ? "Draw another" : "Draw it";
      again.disabled = state.kind === "drawing";
      problem.textContent = state.kind === "failed" ? state.message : "";
    };
    update();
    watchers.add(update);
    return {
      element: h("div", { class: "stamp-controls" }, preview, h("div", {}, input, h("div", { class: "row" }, again, own), problem)),
      stop: () => watchers.delete(update),
    };
  }

  const has = () => !!(options.draft()?.files.stamp || options.current());
  return {
    button,
    controls,
    draw,
    has,
    changed: () => changed(),
    drawing: () => state.kind === "drawing",
    failed: () => state.kind === "failed",
    watch(watcher: () => void) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    destroy() {
      run++;
      URL.revokeObjectURL(shownUrl);
    },
  };
}
