import { SITE } from "./config";
import { currentNotice, h, notify, notifyError } from "./dom";
import { address, untilLive } from "./publish";
import type { Post } from "./store";

let watching: AbortController | null = null;

/** Says when a commit has reached the live site, wherever in the app its writer is by then. */
export function watchBuild(commit: string, post: Post, doing: "Publishing" | "Updating" | "Unpublishing") {
  watching?.abort();
  const { signal } = (watching = new AbortController());
  const url = SITE + address(post);
  notify(`${doing}\u2026`);
  const mine = currentNotice();
  // A question that came up in the meantime must stay until it is answered.
  const skip = () => signal.aborted || (currentNotice() !== null && currentNotice() !== mine);
  untilLive(commit, [address(post), post.file.get("stamp"), "/", "/feed.xml"], signal).then(
    () => {
      if (skip()) return;
      const close = h("button", { type: "button", "aria-label": "Close", onclick: () => notify() }, "\u00d7");
      if (doing === "Unpublishing") return notify("It's off the site.", close);
      const copy = h("button", { type: "button" }, "Copy link");
      copy.addEventListener("click", () => void navigator.clipboard.writeText(url).then(() => (copy.textContent = "Copied")));
      notify(doing === "Publishing" ? "It's live." : "The update is live.", h("a", { href: url, target: "_blank", rel: "noopener" }, "View post"), copy, close);
    },
    (error) => !skip() && notifyError(error),
  );
}
