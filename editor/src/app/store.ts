import { PostFile } from "../post";
import { BLOG, DRAFTS } from "./config";
import { commit, ConflictError, readBlob, readLibrary, type RemoteFolder } from "./github";

export interface Post {
  /** The file name without its extension; also the id of the post's draft. */
  id: string;
  path: string;
  oid: string;
  text: string;
  file: PostFile;
}

export interface DraftFile {
  name: string;
  /** Missing until downloaded, for a draft that came from another device. */
  blob?: Blob;
  oid?: string;
}

/** Work that is not on the blog yet. Lives in this browser first, then in the private drafts repository. */
export interface Draft {
  id: string;
  /** The post this changes, or null for a new one. */
  path: string | null;
  /** The version of that post the changes started from. */
  baseOid: string | null;
  text: string;
  /** Pictures by the address they will have on the site; the post's stamp is under `stamp`. */
  files: Record<string, DraftFile>;
  updated: number;
  /** Folder id in the drafts repository this copy is based on; null when never saved there. */
  remoteOid: string | null;
  remoteNames: string[];
  saved: boolean;
  /** The draft also changed on another device. */
  conflict?: RemoteFolder;
}

export const postId = (path: string) => path.replace(/^.*\//, "").replace(/\.\w+$/, "");

export function makePost(path: string, oid: string, text: string): Post {
  return { id: postId(path), path, oid, text, file: PostFile.parse(text) };
}

const db = new Promise<IDBDatabase>((resolve, reject) => {
  const open = indexedDB.open("blog-admin", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("drafts", { keyPath: "id" });
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(open.error);
});

async function local<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const transaction = (await db).transaction("drafts", mode);
  const request = run(transaction.objectStore("drafts"));
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

export const localDrafts = () => local<Draft[]>("readonly", (store) => store.getAll());

/** Saves in this browser only. */
export async function saveLocal(draft: Draft) {
  draft.saved = false;
  draft.updated = Date.now();
  await local("readwrite", (store) => store.put(draft));
}

const TOMBSTONES = "blog-admin-deleted";
const tombstones = (): Record<string, string> => JSON.parse(localStorage.getItem(TOMBSTONES) ?? "{}");
function bury(id: string, oid: string | null) {
  const all = tombstones();
  if (oid) all[id] = oid;
  else delete all[id];
  localStorage.setItem(TOMBSTONES, JSON.stringify(all));
}

function fromRemote(folder: RemoteFolder): Draft | null {
  const text = folder.files.find((file) => file.name === "post.md")?.text;
  const info = folder.files.find((file) => file.name === "draft.json")?.text;
  if (text == null || info == null) return null;
  const { path, baseOid, updated, files } = JSON.parse(info);
  return {
    id: folder.name,
    path,
    baseOid,
    text,
    updated,
    files: Object.fromEntries(
      Object.entries(files as Record<string, string>).map(([key, name]) => [key, { name, oid: folder.files.find((file) => file.name === name)?.oid }]),
    ),
    remoteOid: folder.oid,
    remoteNames: folder.files.map((file) => file.name),
    saved: true,
  };
}

let queue: Promise<unknown> = Promise.resolve();

/** Brings this browser's drafts and the ones on GitHub together. */
export async function loadLibrary(): Promise<{ posts: Post[]; drafts: Draft[] }> {
  await queue;
  const [remote, mine] = await Promise.all([readLibrary(BLOG, DRAFTS), localDrafts()]);
  const posts = remote.posts.map((file) => makePost(`_posts/${file.name}`, file.oid, file.text!));
  const buried = tombstones();
  const drafts: Draft[] = [];

  for (const folder of remote.drafts) {
    const theirs = fromRemote(folder);
    if (!theirs) continue;
    if (buried[folder.name] === folder.oid) {
      void removeDraft(theirs).catch(() => {});
      continue;
    }
    const own = mine.find((draft) => draft.id === folder.name);
    // GitHub can briefly list the version from before this browser's last save.
    if (own?.saved && own.updated >= theirs.updated) drafts.push(own);
    else if (own && !own.saved) {
      own.conflict = own.remoteOid === folder.oid ? undefined : folder;
      drafts.push(own);
    } else {
      await local("readwrite", (store) => store.put(theirs));
      drafts.push(theirs);
    }
  }
  for (const own of mine) {
    if (remote.drafts.some((folder) => folder.name === own.id)) continue;
    if (own.saved) await local("readwrite", (store) => store.delete(own.id));
    else drafts.push({ ...own, remoteOid: null, remoteNames: [] });
  }
  return { posts, drafts };
}

/** Takes the other device's version of a draft that changed in both places. */
export async function takeTheirs(draft: Draft): Promise<Draft> {
  const theirs = fromRemote(draft.conflict!)!;
  await local("readwrite", (store) => store.put(theirs));
  return theirs;
}

/** Keeps this device's version; the next save replaces the other one. */
export function keepMine(draft: Draft) {
  draft.remoteOid = draft.conflict!.oid;
  draft.remoteNames = draft.conflict!.files.map((file) => file.name);
  draft.conflict = undefined;
}

/** Downloads the draft's pictures that this browser does not have yet. */
export async function loadFiles(draft: Draft, only?: string) {
  const missing = Object.entries(draft.files).filter(([key, file]) => !file.blob && file.oid && (!only || key === only));
  if (!missing.length) return;
  await Promise.all(
    missing.map(async ([, file]) => {
      const blob = await readBlob(DRAFTS, file.oid!);
      const type = { webp: "image/webp", png: "image/png", jpg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml" }[file.name.split(".").pop()!];
      file.blob = new Blob([blob], { type });
    }),
  );
  await local("readwrite", (store) => store.put(draft));
}

/** Commits to the drafts repository go one at a time, so they never race each other. */
function inOrder<T>(run: () => Promise<T>): Promise<T> {
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

const folderOf = (draft: Draft) => `drafts/${draft.id}`;

export const saveRemote = (draft: Draft) =>
  inOrder(async () => {
    if (draft.saved || draft.conflict) return;
    const { text, updated } = draft;
    const files = Object.entries(draft.files);
    const names = files.map(([, file]) => file.name);
    const add: Record<string, Blob | string> = {
      "post.md": text,
      "draft.json": JSON.stringify(
        { path: draft.path, baseOid: draft.baseOid, updated, files: Object.fromEntries(files.map(([key, file]) => [key, file.name])) },
        null,
        2,
      ),
    };
    for (const [, file] of files) if (file.blob && !draft.remoteNames.includes(file.name)) add[file.name] = file.blob;
    const folder = folderOf(draft);
    const result = await commit(DRAFTS, {
      message: `Save "${PostFile.parse(text).title || "Untitled"}"`,
      add: Object.fromEntries(Object.entries(add).map(([name, content]) => [`${folder}/${name}`, content])),
      remove: draft.remoteNames.filter((name) => !(name in add) && !names.includes(name)).map((name) => `${folder}/${name}`),
      expect: { [folder]: draft.remoteOid },
      report: folder,
    });
    draft.remoteOid = result.oid;
    draft.remoteNames = ["post.md", "draft.json", ...names];
    draft.saved = draft.updated === updated;
    await local("readwrite", (store) => store.put(draft));
  });

export const removeDraft = (draft: Draft) =>
  inOrder(async () => {
    await local("readwrite", (store) => store.delete(draft.id));
    if (!draft.remoteOid) return;
    const folder = folderOf(draft);
    bury(draft.id, draft.remoteOid);
    try {
      await commit(DRAFTS, {
        message: `Remove "${PostFile.parse(draft.text).title || "Untitled"}"`,
        add: {},
        remove: draft.remoteNames.map((name) => `${folder}/${name}`),
        expect: { [folder]: draft.remoteOid },
        report: folder,
      });
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
    bury(draft.id, null);
    draft.remoteOid = null;
    draft.remoteNames = [];
  });
