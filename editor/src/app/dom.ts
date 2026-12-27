type Props = Record<string, unknown>;
type Child = Node | string | null | undefined | false;

/** Makes an element: `on…` props are listeners, the rest are attributes. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith("on")) element.addEventListener(name.slice(2), value as EventListener);
    else element.setAttribute(name, value === true ? "" : String(value));
  }
  element.append(...children.filter((child): child is Node | string => child !== null && child !== undefined && child !== false));
  return element;
}

/** Lets someone pick a file. */
export function pickFile(accept: string, done: (file: File) => void) {
  const input = h("input", { type: "file", accept });
  input.addEventListener("change", () => input.files?.[0] && done(input.files[0]));
  input.click();
}

/** A panel under `anchor` that closes on Escape or a click elsewhere. Returns how to close it. */
export function popover(anchor: HTMLElement, content: HTMLElement, onClose?: () => void): () => void {
  content.setAttribute("popover", "auto");
  content.classList.add("panel");
  document.body.append(content);
  const place = () => {
    const at = anchor.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = content;
    content.style.left = `${Math.max(12, Math.min(at.right - width, innerWidth - width - 12))}px`;
    content.style.top = `${Math.max(12, Math.min(at.bottom + 10, innerHeight - height - 12))}px`;
  };
  const watch = new ResizeObserver(place);
  content.addEventListener("toggle", (event) => {
    if ((event as ToggleEvent).newState !== "closed") return;
    watch.disconnect();
    removeEventListener("resize", place);
    content.remove();
    onClose?.();
  });
  content.showPopover();
  place();
  watch.observe(content);
  addEventListener("resize", place);
  return () => {
    if (content.isConnected && content.matches(":popover-open")) content.hidePopover();
  };
}

let notice: HTMLElement | null = null;

/** One quiet line at the bottom of the window. Pass nothing to take it away. */
export function notify(...content: Child[]) {
  notice?.remove();
  notice = content.length ? h("div", { class: "notice", role: "status" }, ...content) : null;
  if (notice) document.body.append(notice);
}

export const currentNotice = () => notice;

export function notifyError(error: unknown) {
  notify(error instanceof Error ? error.message : String(error), h("button", { type: "button", onclick: () => notify() }, "OK"));
}
