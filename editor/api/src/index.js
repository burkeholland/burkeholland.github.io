import { app } from "@azure/functions";
import { exchangeCode, isOwner } from "./github.js";
import { describeScene, drawScene } from "./stamp.js";

const reply = (status, jsonBody) => ({ status, jsonBody, headers: { "Cache-Control": "no-store" } });

async function readJson(request) {
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" ? body : {};
}

const text = (value, length) => (typeof value === "string" ? value.trim().slice(0, length) : "");

/** Finishes the GitHub sign-in. Only the blog's owner gets a token back. */
app.http("auth", {
  route: "auth",
  methods: ["POST"],
  authLevel: "anonymous",
  async handler(request) {
    const { code, verifier } = await readJson(request);
    if (typeof code !== "string" || typeof verifier !== "string") return reply(400, { error: "Missing sign-in code." });
    const granted = await exchangeCode(code, verifier);
    if (!granted) return reply(401, { error: "GitHub didn't accept that sign-in. Try again." });
    if (!(await isOwner(granted.token))) return reply(403, { error: "This editor is only for the owner of this blog." });
    return reply(200, granted);
  },
});

/** Draws the picture for a post's stamp. The page adds the paper and the frame. */
app.http("stamp", {
  route: "stamp",
  methods: ["POST"],
  authLevel: "anonymous",
  async handler(request, context) {
    const token = /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
    if (!token || !(await isOwner(token))) return reply(401, { error: "Sign in again." });
    const body = await readJson(request);
    try {
      const wanted = text(body.scene, 400);
      const avoid = Array.isArray(body.avoid) ? body.avoid.map((scene) => text(scene, 300)).slice(-5) : [];
      const scene = wanted || (await describeScene(text(body.title, 300), text(body.text, 2000), avoid));
      return reply(200, { scene, image: await drawScene(scene) });
    } catch (error) {
      context.error(error);
      return reply(502, { error: "Couldn't draw a stamp just now." });
    }
  },
});
