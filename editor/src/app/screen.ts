import { displayDate, PostFile, publishDate, slugFromPath, slugify } from "../post";
import { signIn } from "./auth";
import { h, notify, notifyError, popover } from "./dom";
import { createEditor } from "./editor";
import { absent, ConflictError, OfflineError, SignedOutError } from "./github";
import { remember, showImage, unpublished } from "./images";
import { dropDraft, library, lockName, putDraft, putPost, refresh, refreshAfterConflict } from "./library";
import { prepareImage } from "./pictures";
import { address, arrived, publish, suggestedSlug, unpublish, type Launch } from "./publish";
import { stampEditor } from "./stamp";
import { keepMine, loadFiles, localDrafts, removeDraft, saveLocal, saveRemote, takeTheirs, type Draft, type Post } from "./store";
import { BLOG, SITE } from "./config";
import { watchBuild } from "./watch";

const LOCAL_DELAY = 400;
const REMOTE_DELAY = 6000;

export interface Screen {
  close(): Promise<void>;
}

const rememberPictures = ({ files }: Draft) => {
  for (const [src, { name, blob }] of Object.entries(files)) {
    if (!blob || src === "stamp") continue;
    remember(src, blob);
    unpublished.set(src, { name, blob });
  }
};

const mac = /Mac|iPhone|iPad/.test(navigator.platform);

/** One post, looking the way it will on the site. Changes save by themselves; Publish puts them on the blog. */
export async function editorScreen(root: HTMLElement, id: string | null, open: (id: string | null) => void): Promise<Screen | null> {
  const stored = id ? (await localDrafts()).find((draft) => draft.id === id) : undefined;
  const known = library.drafts.find((draft) => draft.id === id);
  // Another tab may have written to this draft since the list was read.
  let draft: Draft | null = stored && (!known || stored.updated > known.updated) ? stored : (known ?? null);
  if (draft) putDraft(draft);
  const post: Post | undefined = library.posts.find((other) => other.id === id);
  if (id && !post && !draft) return null;

  const blank = PostFile.create().toString();
  const file = PostFile.parse(draft?.text ?? post?.text ?? blank);
  // The post's own fields. When GitHub couldn't be read, the draft still has them.
  const origin = post?.file ?? (draft?.path ? file : null);
  const live = !!origin?.published;
  const dated = displayDate(origin ? (origin.get("date") ?? id!) : publishDate());
  let closed = false;
  let busy = false;
  let localTimer = 0;
  let remoteTimer = 0;
  let slug = "";

  // ---- The page

  const status = h("span", { class: "status", role: "status" });
  const more = h("button", { type: "button", class: "more", "aria-label": "More", title: "More" }, "\u22ef");
  const go = h("button", { type: "button", class: "primary", title: `${mac ? "\u2318" : "Ctrl+"}Enter` }, live ? "Update" : "Publish");
  const title = h("h1", { contenteditable: "plaintext-only", role: "textbox", "aria-label": "Title", "data-placeholder": "Title", spellcheck: "true" });
  title.textContent = file.title;

  if (draft) rememberPictures(draft);
  const editor = createEditor({ markdown: file.body, onChange: () => changed(), addImage });
  const source = h("textarea", { class: "markdown", "aria-label": "Markdown", hidden: true });
  const body = () => (source.hidden ? editor.markdown() : source.value);
  const titleText = () => title.textContent!.replace(/\s+/g, " ").trim();

  const stamp = stampEditor({
    current: () => file.get("stamp"),
    draft: () => draft,
    post: () => ({ title: titleText(), body: body() }),
    save(picture) {
      ensureDraft().files.stamp = picture;
      void saveNow();
    },
    open(button) {
      if (busy) return;
      const { element, stop } = stamp.controls();
      popover(button, element, stop);
    },
  });
  stamp.changed();
  stamp.watch(updateButton);

  root.replaceChildren(
    h("header", { class: "bar" }, h("a", { class: "back", href: "#/" }, "\u2039 Posts"), status, more, go),
    h(
      "main",
      { id: "main-content" },
      h(
        "article",
        { class: "page-content" },
        h("header", { class: "article-header" }, h("div", { class: "hd" }, title, h("time", {}, dated)), stamp.button),
        editor.dom,
        source,
      ),
    ),
  );
  document.body.classList.add("is-post");
  scrollTo(0, 0);
  showTitle();
  updateButton();

  function showTitle() {
    document.title = titleText() || "New post";
  }

  function updateButton() {
    go.disabled = busy || (live && (!draft || stamp.drawing()));
  }

  function setBusy(on: boolean, label = live ? "Update" : "Publish") {
    busy = on;
    go.textContent = label;
    title.contentEditable = on ? "false" : "plaintext-only";
    source.readOnly = on;
    editor.setEditable(!on);
    updateButton();
  }

  // ---- Saving

  function ensureDraft(): Draft {
    if (!draft) {
      draft = {
        id: id ?? `new-${Date.now().toString(36)}`,
        path: post?.path ?? null,
        baseOid: post?.oid ?? null,
        text: post?.text ?? blank,
        files: {},
        updated: Date.now(),
        remoteOid: null,
        remoteNames: [],
        saved: false,
      };
      putDraft(draft);
      if (!id) {
        id = draft.id;
        history.replaceState(null, "", `#/post/${id}`);
        hold();
      }
    }
    return draft;
  }

  function compose(): string {
    file.title = titleText();
    file.body = body();
    return file.toString();
  }

  function changed() {
    if (closed) return;
    status.replaceChildren();
    clearTimeout(localTimer);
    clearTimeout(remoteTimer);
    localTimer = window.setTimeout(() => void saveNow(), LOCAL_DELAY);
  }

  /** Saves in this browser now, and on GitHub once the typing stops. */
  async function saveNow() {
    clearTimeout(localTimer);
    localTimer = 0;
    if (closed) return;
    const text = compose();
    showTitle();
    if (!draft?.files.stamp) {
      const nothingNew = post ? text === post.text && (!draft || draft.baseOid === post.oid) : !draft?.path && !titleText() && !body().trim();
      if (nothingNew) {
        const old = draft;
        draft = null;
        updateButton();
        if (old) {
          dropDraft(old.id);
          await removeDraft(old).catch(() => {});
        }
        return;
      }
    }
    const mine = ensureDraft();
    mine.text = text;
    for (const [src, picture] of unpublished) if (text.includes(src)) mine.files[src] ??= picture;
    putDraft(mine);
    updateButton();
    try {
      await saveLocal(mine);
    } catch {
      // Private windows and full disks: GitHub is then the only copy.
      return void sendNow();
    }
    clearTimeout(remoteTimer);
    remoteTimer = window.setTimeout(() => void sendNow(), REMOTE_DELAY);
  }

  async function sendNow() {
    clearTimeout(remoteTimer);
    const mine = draft;
    if (!mine || mine.saved || mine.conflict || busy) return;
    const say = (...content: (Node | string)[]) => {
      if (!closed && draft === mine && !localTimer) status.replaceChildren(...content);
    };
    say("Saving\u2026");
    try {
      await saveRemote(mine);
      if (mine.saved) say("Saved");
    } catch (error) {
      if (error instanceof ConflictError) {
        say();
        return resolveDraft(mine);
      }
      say("Saved on this device");
      if (error instanceof SignedOutError) say("Saved on this device ", h("button", { type: "button", onclick: () => void leaveToSignIn() }, "Sign in"));
      else remoteTimer = window.setTimeout(() => void sendNow(), 30_000);
    }
  }

  async function flush() {
    if (localTimer) await saveNow();
  }

  async function leaveToSignIn() {
    await flush();
    await signIn();
  }

  /** The draft was also changed on another device. */
  async function resolveDraft(mine: Draft) {
    if (!mine.conflict) {
      await flush();
      await refresh().catch(() => {});
      const read = library.drafts.find((other) => other.id === mine.id);
      if (!read || closed) return;
      Object.assign(mine, { conflict: read.conflict, remoteOid: read.remoteOid, remoteNames: read.remoteNames });
      putDraft(mine);
      if (!mine.conflict) return void sendNow();
    }
    const pick = (run: () => Promise<void>) => () => {
      notify();
      run().catch(notifyError);
    };
    notify(
      "This draft also changed on another device.",
      h("button", { type: "button", onclick: pick(async () => { putDraft(await takeTheirs(mine)); draft = null; clearTimeout(localTimer); localTimer = 0; open(mine.id); }) }, "Use that one"),
      h("button", { type: "button", onclick: pick(async () => { keepMine(mine); await saveLocal(mine); await sendNow(); }) }, "Keep this one"),
    );
  }

  // ---- Only one tab edits a post at a time

  let release = () => {};
  let held: Promise<unknown> = Promise.resolve();
  function hold(steal = false) {
    const free = new Promise<void>((resolve) => (release = resolve));
    held = navigator.locks
      .request(lockName(id!), steal ? { steal: true } : { ifAvailable: true }, (lock) => {
        if (lock) return free;
        stepAside();
      })
      .catch(() => !closed && stepAside());
  }
  function stepAside() {
    if (closed) return;
    clearTimeout(localTimer);
    clearTimeout(remoteTimer);
    localTimer = 0;
    draft = null;
    setBusy(true);
    notify(
      "This post is open in another tab.",
      h("button", { type: "button", onclick: () => { notify(); hold(true); setTimeout(() => { release(); open(id); }, 600); } }, "Edit it here"),
    );
  }

  // ---- Pictures

  async function addImage(picture: File): Promise<string | null> {
    try {
      const { src, name, blob } = await prepareImage(picture);
      if (closed) return null;
      ensureDraft().files[src] = { name, blob };
      remember(src, blob);
      unpublished.set(src, { name, blob });
      return src;
    } catch (error) {
      notifyError(error);
      return null;
    }
  }

  // ---- Publishing

  /** Whether another post already has this address. */
  const taken = (wanted: string) => library.posts.some((other) => other.id !== id && (slugFromPath(other.path) === wanted || address(other) === `/posts/${wanted}/`));

  async function openPublish() {
    if (busy || go.disabled) return;
    if (!titleText()) return title.focus();
    if (!body().trim()) return source.hidden ? editor.focus() : source.focus();
    if (live) return void send(null);
    if (document.querySelector(".publish")) return;
    // An address can only be checked against the posts that are out there.
    if (!library.loaded) {
      setBusy(true);
      try {
        await refresh();
      } catch (error) {
        return showProblem(error);
      } finally {
        if (draft) putDraft(draft);
        setBusy(false);
      }
      if (closed) return;
    }

    const fixed = origin?.get("permalink");
    const { element, stop } = stamp.controls();
    const input = h("input", { type: "text", value: slug || suggestedSlug(draft ?? ensureDraft(), titleText()), "aria-label": "Address", spellcheck: "false", autocapitalize: "off" });
    const problem = h("p", { class: "problem", role: "alert" });
    const keep = h("input", { type: "checkbox" });
    const confirm = h("button", { type: "button", class: "primary" });
    const update = () => {
      confirm.disabled = stamp.drawing();
      confirm.textContent = !stamp.has() && stamp.failed() ? "Publish without a stamp" : "Publish";
    };
    const launch = () => {
      const wanted = fixed ? slugFromPath(draft?.path ?? post!.path) : slugify(input.value);
      if (!wanted) return input.focus();
      if (!fixed && taken(wanted)) {
        problem.textContent = "Another post has that address.";
        return input.select();
      }
      slug = wanted;
      close();
      void send({ slug: wanted, keepDate: keep.checked });
    };
    input.addEventListener("input", () => {
      slug = slugify(input.value);
      problem.textContent = "";
    });
    input.addEventListener("keydown", (event) => event.key === "Enter" && !confirm.disabled && launch());
    confirm.addEventListener("click", launch);
    const unwatch = stamp.watch(update);
    update();
    const close = popover(
      go,
      h(
        "div",
        { class: "publish" },
        element,
        h("label", { class: "address" }, fixed ? fixed : "/posts/", !fixed && input, !fixed && "/"),
        problem,
        origin?.get("date") && h("label", { class: "check" }, keep, `Keep the date ${dated}`),
        confirm,
      ),
      () => {
        stop();
        unwatch();
      },
    );
    if (!stamp.has() && !stamp.drawing()) void stamp.draw();
  }

  function showProblem(error: unknown) {
    if (error instanceof SignedOutError) notify("Your sign-in ran out.", h("button", { type: "button", onclick: () => void leaveToSignIn() }, "Sign in"));
    else notifyError(error instanceof OfflineError ? new Error("Can't reach GitHub right now. Your changes are safe here.") : error);
  }

  async function send(launch: Launch | null) {
    await flush();
    const mine = draft;
    if (!mine || busy) return;
    clearTimeout(remoteTimer);
    status.replaceChildren();
    notify();
    setBusy(true, launch ? "Publishing\u2026" : "Updating\u2026");
    try {
      await loadFiles(mine);
      finish(mine, await publish(mine, launch), launch);
    } catch (error) {
      setBusy(false);
      if (error instanceof ConflictError) await resolvePost(mine, launch);
      else showProblem(error);
    }
  }

  function finish(mine: Draft, result: { commit: string; post: Post }, launch: Launch | null) {
    for (const [src, { blob }] of Object.entries(mine.files)) {
      if (blob) remember(src === "stamp" ? result.post.file.get("stamp")! : src, blob, true);
      if (result.post.text.includes(src)) unpublished.delete(src);
    }
    putPost(result.post, mine.path);
    dropDraft(mine.id);
    draft = null;
    void removeDraft(mine).catch(() => {});
    watchBuild(result.commit, result.post, launch ? "Publishing" : "Updating");
    if (!closed) open(result.post.id);
  }

  /** The post itself changed on GitHub, or something else took its place. */
  async function resolvePost(mine: Draft, launch: Launch | null) {
    try {
      await refreshAfterConflict();
    } catch (error) {
      return notifyError(error);
    }
    const out = arrived(mine, launch, library.posts);
    if (out) return finish(mine, { commit: BLOG.branch, post: out }, launch);
    putDraft(mine);
    const now = library.posts.find((other) => other.path === mine.path);
    if (now?.oid === mine.baseOid) return notifyError(new Error("Another post has that address."));
    if (!now && !mine.path) return notifyError(new Error("Another post has that address."));
    const stamped = /^\/([^/].*)$/.exec(file.get("stamp") ?? "")?.[1];
    const lostStamp = !now && !!stamped && (await absent(BLOG, [stamped]).catch(() => [])).length > 0;
    notify(
      now ? "This post changed on GitHub since you started." : "This post was removed from GitHub.",
      h("button", { type: "button", onclick: () => {
        mine.path = now?.path ?? null;
        mine.baseOid = now?.oid ?? null;
        notify();
        if (now) {
          // Whether, when and where it is out there may have changed too, and that has to stay.
          for (const key of ["published", "date", "permalink"]) {
            const value = now.file.get(key);
            if (value === null) file.remove(key);
            else file.set(key, value);
          }
          mine.text = compose();
          return void send(now.file.published ? null : launch);
        }
        // Whoever removed the post may have removed its stamp too.
        if (lostStamp) file.remove("stamp");
        mine.text = compose();
        void saveLocal(mine).then(() => open(mine.id));
      } }, now ? "Use mine anyway" : "Keep it as a draft"),
      h("button", { type: "button", onclick: () => { notify(); void discard(); } }, "Discard mine"),
    );
  }

  async function discard() {
    const old = draft;
    clearTimeout(localTimer);
    clearTimeout(remoteTimer);
    localTimer = 0;
    draft = null;
    if (old) {
      dropDraft(old.id);
      void removeDraft(old).catch(notifyError);
    }
    const still = library.posts.some((other) => other.id === id);
    if (still) open(id);
    else location.hash = "#/";
  }

  async function takeDown() {
    await flush();
    setBusy(true, "Unpublishing\u2026");
    try {
      const result = await unpublish(post!);
      putPost(result.post, null);
      if (draft) {
        file.set("published", "false");
        draft.baseOid = result.post.oid;
        draft.text = compose();
        await saveLocal(draft);
      }
      watchBuild(result.commit, result.post, "Unpublishing");
      if (!closed) open(result.post.id);
    } catch (error) {
      setBusy(false);
      notifyError(error instanceof ConflictError ? new Error("This post changed on GitHub since you opened it. Reload the page and try again.") : error);
    }
  }

  // ---- The menu

  function toggleMarkdown() {
    if (source.hidden) {
      source.value = editor.markdown().replace(/^\n+/, "");
      editor.dom.hidden = true;
      source.hidden = false;
      source.focus();
      source.setSelectionRange(0, 0);
    } else {
      const text = source.value;
      const lead = /^\n*/.exec(editor.markdown())![0];
      editor.setMarkdown(lead + text);
      source.hidden = true;
      editor.dom.hidden = false;
      editor.focus("start");
    }
  }

  function openMenu() {
    const item = (label: string, run: () => void, sure?: string) => {
      const button = h("button", { type: "button", role: "menuitem" }, label);
      button.addEventListener("click", () => {
        if (sure && button.textContent !== sure) {
          button.textContent = sure;
          button.classList.add("sure");
          return;
        }
        close();
        run();
      });
      return button;
    };
    const close = popover(
      more,
      h(
        "div",
        { class: "menu", role: "menu" },
        item(source.hidden ? "Edit as Markdown" : "Back to normal editing", toggleMarkdown),
        post && live && item("View post", () => window.open(SITE + address(post), "_blank", "noopener")),
        draft && item(draft.path ? "Discard changes" : "Delete draft", () => void discard(), draft.path ? "Discard for good?" : "Delete for good?"),
        post && live && item("Unpublish", () => void takeDown(), "Take it off the site?"),
      ),
    );
  }

  // ---- Listening

  const stop = new AbortController();
  const { signal } = stop;
  go.addEventListener("click", () => void openPublish());
  more.addEventListener("click", () => !busy && openMenu());
  title.addEventListener("input", () => {
    if (!title.textContent!.trim()) title.replaceChildren();
    changed();
  });
  title.addEventListener("keydown", (event) => {
    if (event.isComposing || (event.key !== "Enter" && event.key !== "ArrowDown") || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (source.hidden) editor.focus("start");
    else source.focus();
  });
  source.addEventListener("input", changed);
  source.addEventListener("paste", (event) => {
    const pasted = [...(event.clipboardData?.files ?? [])].filter((other) => other.type.startsWith("image/"));
    if (!pasted.length || event.clipboardData?.getData("text/plain").trim()) return;
    event.preventDefault();
    for (const picture of pasted) {
      void addImage(picture).then((src) => {
        if (!src) return;
        source.setRangeText(`![](${src})`, source.selectionStart, source.selectionEnd, "end");
        changed();
      });
    }
  });
  document.addEventListener(
    "keydown",
    (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key === "s") {
        event.preventDefault();
        void saveNow().then(sendNow);
      } else if (event.key === "Enter" && !(event.target instanceof HTMLTextAreaElement && event.target !== source)) {
        event.preventDefault();
        // A link, description or language that is still being typed counts too; leaving its field saves it.
        const active = document.activeElement;
        if (active instanceof HTMLInputElement && active.closest(".bubble, .code")) active.blur();
        void flush().then(openPublish);
      }
    },
    { signal, capture: true },
  );
  document.addEventListener("visibilitychange", () => document.hidden && void flush().then(sendNow), { signal });
  addEventListener("pagehide", () => void flush(), { signal });
  addEventListener("online", () => void sendNow(), { signal });

  if (draft) {
    const mine = draft;
    if (Object.values(mine.files).some((other) => !other.blob)) {
      loadFiles(mine)
        .then(() => {
          rememberPictures(mine);
          if (closed) return;
          stamp.changed();
          editor.dom.querySelectorAll<HTMLImageElement>("img[data-src]").forEach((image) => {
            if (mine.files[image.dataset.src!]) showImage(image, image.dataset.src!);
          });
        })
        .catch(() => {});
    }
    if (mine.conflict) void resolveDraft(mine);
    else if (!mine.saved) void sendNow();
  }
  if (id) hold();
  else title.focus();

  return {
    async close() {
      await flush();
      const mine = draft;
      if (mine && !busy) void saveRemote(mine).catch(() => {});
      closed = true;
      clearTimeout(remoteTimer);
      stop.abort();
      release();
      await held;
      stamp.destroy();
      editor.destroy();
      document.querySelectorAll<HTMLElement>(".panel").forEach((panel) => panel.hidePopover());
    },
  };
}
