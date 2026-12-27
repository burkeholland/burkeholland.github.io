import { PostFile } from "../post";
import { h } from "./dom";
import { showImage } from "./images";
import { library, sortDate } from "./library";
import { loadFiles, type Draft, type Post } from "./store";

function card(post: Post | undefined, draft: Draft | undefined): HTMLElement {
  const file = draft ? PostFile.parse(draft.text) : post!.file;
  const label = draft && !draft.path ? "Draft" : draft ? "Unpublished changes" : post!.file.published ? sortDate(post!).slice(0, 4) : "Not published";
  const stamp = h("img", { class: "stamp", alt: "", width: 104, height: 120, loading: "lazy" });
  const src = file.get("stamp");
  if (draft?.files.stamp) {
    loadFiles(draft, "stamp")
      .then(() => (stamp.src = URL.createObjectURL(draft.files.stamp.blob!)))
      .catch(() => {});
  } else if (src) showImage(stamp, src);
  return h(
    "a",
    { class: draft || !post!.file.published ? "post-card unpublished" : "post-card", href: `#/post/${draft?.id ?? post!.id}` },
    (draft?.files.stamp || src) && stamp,
    h("div", {}, h("h2", {}, file.title || "Untitled"), h("span", {}, label)),
  );
}

/** The blog's own grid of posts, with what is not on the site yet first. */
export function listScreen(root: HTMLElement) {
  const { posts, drafts } = library;
  const draftOf = (post: Post) => drafts.find((draft) => draft.id === post.id);
  const waiting = [...drafts].sort((a, b) => b.updated - a.updated);
  const rest = posts.filter((post) => !draftOf(post)).sort((a, b) => sortDate(b).localeCompare(sortDate(a)));
  const hidden = rest.filter((post) => !post.file.published);
  const live = rest.filter((post) => post.file.published);

  document.title = "Posts";
  document.body.classList.remove("is-post");
  root.replaceChildren(
    h("header", { class: "bar" }, h("a", { class: "back", href: "/" }, "Burke Holland"), h("a", { class: "primary", href: "#/new" }, "New post")),
    h(
      "main",
      { id: "main-content" },
      h(
        "div",
        { class: "post-grid" },
        ...waiting.map((draft) => card(posts.find((post) => post.id === draft.id), draft)),
        ...[...hidden, ...live].map((post) => card(post, undefined)),
      ),
    ),
  );
}
