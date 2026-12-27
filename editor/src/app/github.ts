import { forgetToken, token } from "./auth";
import { OWNER, type Repo } from "./config";

export class SignedOutError extends Error {}
export class OfflineError extends Error {}
/** A file changed on GitHub since this page read it. */
export class ConflictError extends Error {}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const auth = token();
  if (!auth) throw new SignedOutError("Sign in again.");
  let response: Response;
  try {
    response = await fetch(`https://api.github.com${path}`, {
      ...init,
      cache: "no-store",
      headers: { Accept: "application/vnd.github+json", ...init.headers, Authorization: `Bearer ${auth}` },
    });
  } catch {
    throw new OfflineError("Can't reach GitHub right now.");
  }
  if (response.status === 401) {
    forgetToken();
    throw new SignedOutError("Sign in again.");
  }
  return response;
}

async function rest(path: string, accept?: string): Promise<Response> {
  const response = await request(path, accept ? { headers: { Accept: accept } } : {});
  if (!response.ok) throw new Error(`GitHub said ${response.status}.`);
  return response;
}

interface GraphQLError {
  type?: string;
  message: string;
}

async function graphql<T>(query: string, variables: object): Promise<{ data: T; errors: GraphQLError[] }> {
  const response = await request("/graphql", { method: "POST", body: JSON.stringify({ query, variables }) });
  if (!response.ok) throw response.status >= 500 ? new OfflineError("GitHub is having trouble. Try again.") : new Error(`GitHub said ${response.status}.`);
  const { data, errors = [] } = await response.json();
  return { data, errors };
}

export interface RemoteFile {
  name: string;
  oid: string;
  text: string | null;
}
export interface RemoteFolder {
  name: string;
  oid: string;
  files: RemoteFile[];
}

interface TreeEntry {
  name: string;
  oid: string;
  object: { text?: string | null; entries?: TreeEntry[] } | null;
}

/** Every post and every draft, text included, in one request. */
export async function readLibrary(blog: Repo, drafts: Repo): Promise<{ posts: RemoteFile[]; drafts: RemoteFolder[] }> {
  const { data, errors } = await graphql<Record<"blog" | "drafts", { object: { entries: TreeEntry[] } | null } | null>>(
    `query ($owner: String!, $blog: String!, $posts: String!, $draftsRepo: String!, $drafts: String!) {
      blog: repository(owner: $owner, name: $blog) {
        object(expression: $posts) { ... on Tree { entries { name oid object { ... on Blob { text } } } } }
      }
      drafts: repository(owner: $owner, name: $draftsRepo) {
        object(expression: $drafts) { ... on Tree { entries { name oid object { ... on Tree { entries { name oid object { ... on Blob { text } } } } } } } }
      }
    }`,
    { owner: OWNER, blog: blog.name, posts: `${blog.branch}:_posts`, draftsRepo: drafts.name, drafts: `${drafts.branch}:drafts` },
  );
  if (!data?.blog?.object || !data.drafts) throw new Error(errors[0]?.message ?? "Couldn't read the blog from GitHub.");
  const file = (entry: TreeEntry): RemoteFile => ({ name: entry.name, oid: entry.oid, text: entry.object?.text ?? null });
  return {
    posts: data.blog.object.entries.filter((entry) => entry.object?.text != null).map(file),
    drafts: (data.drafts.object?.entries ?? []).map((entry) => ({ name: entry.name, oid: entry.oid, files: (entry.object?.entries ?? []).map(file) })),
  };
}

export async function readBlob(repo: Repo, oid: string): Promise<Blob> {
  return (await rest(`/repos/${OWNER}/${repo.name}/git/blobs/${oid}`, "application/vnd.github.raw+json")).blob();
}

/** An image that was published but is not on the live site yet. */
export async function readFile(repo: Repo, path: string): Promise<Blob> {
  return (await rest(`/repos/${OWNER}/${repo.name}/contents/${encodeURI(path)}?ref=${repo.branch}`, "application/vnd.github.raw+json")).blob();
}

/** The object id of a file or folder at the tip of the branch, for each path; null when it does not exist. */
async function readTip(repo: Repo, paths: string[]): Promise<{ head: string; oids: (string | null)[] }> {
  const fields = paths.map((_, i) => `p${i}: object(expression: $p${i}) { oid }`).join(" ");
  const params = paths.map((_, i) => `, $p${i}: String!`).join("");
  const { data, errors } = await graphql<{ repository: Record<string, { oid?: string; target?: { oid: string } } | null> | null }>(
    `query ($owner: String!, $name: String!, $ref: String!${params}) {
      repository(owner: $owner, name: $name) { ref(qualifiedName: $ref) { target { oid } } ${fields} }
    }`,
    {
      owner: OWNER,
      name: repo.name,
      ref: `refs/heads/${repo.branch}`,
      ...Object.fromEntries(paths.map((path, i) => [`p${i}`, `${repo.branch}:${path}`])),
    },
  );
  const head = data?.repository?.ref?.target?.oid;
  if (!head) throw new Error(errors[0]?.message ?? "Couldn't read the branch from GitHub.");
  return { head, oids: paths.map((_, i) => data.repository![`p${i}`]?.oid ?? null) };
}

/** Which of these files are not on the branch. */
export async function absent(repo: Repo, paths: string[]): Promise<string[]> {
  const { oids } = await readTip(repo, paths);
  return paths.filter((_, i) => oids[i] === null);
}

async function base64(content: Blob | string): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(typeof content === "string" ? new Blob([content]) : content);
  });
  return url.slice(url.indexOf(",") + 1);
}

export interface Change {
  message: string;
  add: Record<string, Blob | string>;
  remove?: string[];
  /** What each of these paths must be right now (an object id, or null for "not there") for the commit to go ahead. */
  expect?: Record<string, string | null>;
  /** A path whose new object id to return. */
  report: string;
}

/** Makes one commit with all the changes, or none. */
export async function commit(repo: Repo, change: Change): Promise<{ commit: string; oid: string | null }> {
  const additions = await Promise.all(Object.entries(change.add).map(async ([path, content]) => ({ path, contents: await base64(content) })));
  const deletions = (change.remove ?? []).map((path) => ({ path }));
  const expected = Object.entries(change.expect ?? {});
  for (let attempt = 0; ; attempt++) {
    const tip = await readTip(repo, expected.map(([path]) => path));
    expected.forEach(([path, oid], i) => {
      if (tip.oids[i] !== oid) throw new ConflictError(`${path} changed on GitHub.`);
    });
    const { data, errors } = await graphql<{ createCommitOnBranch: { commit: { oid: string; file: { oid: string } | null } } | null }>(
      `mutation ($input: CreateCommitOnBranchInput!, $report: String!) {
        createCommitOnBranch(input: $input) { commit { oid file(path: $report) { oid } } }
      }`,
      {
        report: change.report,
        input: {
          branch: { repositoryNameWithOwner: `${OWNER}/${repo.name}`, branchName: repo.branch },
          expectedHeadOid: tip.head,
          message: { headline: change.message },
          fileChanges: { additions, deletions },
        },
      },
    );
    const made = data?.createCommitOnBranch?.commit;
    if (made) return { commit: made.oid, oid: made.file?.oid ?? null };
    const stale = errors.some((error) => error.type === "STALE_DATA" || /expected branch to point/i.test(error.message));
    if (!stale || attempt >= 4) throw new Error(errors[0]?.message ?? "GitHub didn't take the change.");
  }
}

/** Whether `later` contains `commit`. */
export async function includes(repo: Repo, commitOid: string, later: string): Promise<boolean> {
  const { status } = await (await rest(`/repos/${OWNER}/${repo.name}/compare/${commitOid}...${later}?per_page=1`)).json();
  return status === "ahead" || status === "identical";
}

export async function latestBuild(repo: Repo): Promise<{ commit: string; status: string; error: { message: string | null } }> {
  return (await rest(`/repos/${OWNER}/${repo.name}/pages/builds/latest`)).json();
}
