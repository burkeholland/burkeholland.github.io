import watch from "../references/apple-watch-reminders.jpg";
import cottage from "../references/best-blog-setup.jpg";

const STYLE = `Paint a new picture in exactly the same illustration style as the reference images: soft storybook countryside landscape, painterly detail, lush foliage, small wildflowers, bright natural greens, sky blue, warm ochre and dusty navy, distant blue hills, soft clouds, golden light. Do not copy the objects from the references. One clear subject, centered, seen whole with landscape around it. Full bleed, no border, no frame, no text, no letters, no numbers. The new picture shows: `;

const BRIEF = `You pick the picture for a blog post's postage stamp. Every stamp on this blog is one simple scene set in a calm, old-fashioned countryside world. The scene is a visual metaphor for the point of the post, never a literal screenshot, screen, logo or brand.

Good examples:
- A post about a scary AI graph: a storm cloud shaped like a rising chart over a village.
- A post about custom instructions: a signpost at a crossroads.
- A post about picking the first item of an array: one pug sitting on a doorstep.

Answer with one sentence of at most 30 words that describes only what is in the picture. One clear subject, large enough to read at the size of a stamp. No text or numbers in the scene, no computers, no people's faces.`;

let cached = { token: "", expires: 0 };

async function azureToken() {
  if (cached.expires > Date.now() + 120_000) return cached.token;
  const url = `${process.env.IDENTITY_ENDPOINT}?resource=https://cognitiveservices.azure.com&api-version=2019-08-01`;
  const response = await fetch(url, { headers: { "X-IDENTITY-HEADER": process.env.IDENTITY_HEADER } });
  if (!response.ok) throw new Error(`Managed identity: ${response.status} ${await response.text()}`);
  const result = await response.json();
  cached = { token: result.access_token, expires: Number(result.expires_on) * 1000 };
  return cached.token;
}

async function ask(path, body) {
  const response = await fetch(process.env.AI_ENDPOINT + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await azureToken()}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

export async function describeScene(title, text, avoid) {
  const others = avoid.length ? `\n\nThese were already tried. Pick a clearly different subject:\n${avoid.map((scene) => `- ${scene}`).join("\n")}` : "";
  const result = await ask("/openai/v1/chat/completions", {
    model: "gpt-oss-120b",
    reasoning_effort: "low",
    max_completion_tokens: 1000,
    messages: [
      { role: "system", content: BRIEF },
      { role: "user", content: `Title: ${title || "Untitled"}\n\n${text}${others}` },
    ],
  });
  const scene = result.choices?.[0]?.message?.content?.trim();
  if (!scene) throw new Error("No scene came back.");
  return scene.replace(/^["']|["']$/g, "").slice(0, 400);
}

/** The image model sometimes refuses a harmless prompt and then accepts the same one. */
export async function drawScene(scene) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await ask("/providers/blackforestlabs/v1/flux-2-pro?api-version=preview", {
      model: "FLUX.2-pro",
      prompt: STYLE + scene,
      input_image: watch,
      input_image_2: cottage,
      n: 1,
      width: 880,
      height: 1024,
      output_format: "jpeg",
    });
    const image = result.data?.[0]?.b64_json;
    if (image) return image;
  }
  throw new Error("The image model refused three times.");
}
