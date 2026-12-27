import "./style.css";
import { finishSignIn, signedInBefore, signIn, token } from "./auth";
import { h, notifyError } from "./dom";
import { SignedOutError } from "./github";
import { library, refresh, sendUnsaved } from "./library";
import { listScreen } from "./list";
import { editorScreen, type Screen } from "./screen";

const STALE = 30_000;
const root = document.getElementById("app")!;
let screen: Screen | null = null;
let turn = 0;

/** Reads the posts again. Returns false when the page is on its way to the sign-in. */
async function reload(): Promise<boolean> {
  try {
    await refresh();
    void sendUnsaved();
  } catch (error) {
    if (error instanceof SignedOutError) {
      await signIn();
      return false;
    }
    notifyError(error);
  }
  return true;
}

async function show(id: string | null | undefined) {
  const mine = ++turn;
  const old = screen;
  screen = null;
  await old?.close();
  if (mine !== turn) return;
  if (id === undefined) {
    listScreen(root);
    scrollTo(0, 0);
    return refreshList();
  }
  const next = await editorScreen(root, id, (other) => {
    history.replaceState(null, "", other ? `#/post/${other}` : "#/new");
    void show(other);
  });
  if (mine !== turn) return void next?.close();
  if (!next) location.hash = "#/";
  screen = next;
}

const route = () => show(location.hash === "#/new" ? null : (/^#\/post\/([\w.-]+)$/.exec(location.hash)?.[1] ?? undefined));

async function refreshList() {
  if (screen || Date.now() - library.at < STALE) return;
  library.at = Date.now();
  const mine = turn;
  if ((await reload()) && mine === turn) listScreen(root);
}

function signInScreen(problem: string | null) {
  root.replaceChildren(
    h(
      "main",
      { class: "sign-in" },
      h("div", { class: "site-title" }, "Burke Holland"),
      h("button", { type: "button", class: "primary", onclick: () => void signIn() }, "Sign in with GitHub"),
      problem && h("p", { class: "problem", role: "alert" }, problem),
    ),
  );
}

async function start() {
  // A page that puts this one in a frame could trick its writer into clicking Publish.
  if (window.top !== window.self) return;
  const problem = await finishSignIn();
  if (!token()) {
    if (!problem && signedInBefore()) return signIn();
    return signInScreen(problem);
  }
  const slow = setTimeout(() => root.replaceChildren(h("p", { class: "loading" }, "Loading\u2026")), 600);
  const ready = await reload();
  clearTimeout(slow);
  if (!ready) return;
  addEventListener("hashchange", route);
  document.addEventListener("visibilitychange", () => !document.hidden && void refreshList());
  await route();
}

void start();
