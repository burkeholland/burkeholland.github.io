import { API } from "./config";
import { token } from "./auth";
import { SignedOutError } from "./github";
import { slugify } from "../post";

const LONGEST_SIDE = 2000;

const EXTENSIONS: Record<string, string> = {
  "image/webp": "webp",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/svg+xml": "svg",
};

export const extension = (blob: Blob) => EXTENSIONS[blob.type] ?? "png";

async function fingerprint(blob: Blob): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  return [...hash.slice(0, 4)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't save that picture."))), "image/webp", 0.85));
}

async function decode(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob);
  } catch {
    throw new Error("This browser can't open that picture. Try a PNG or JPEG.");
  }
}

/** Makes a picture ready for the web and gives it its address on the site. */
export async function prepareImage(file: File): Promise<{ src: string; name: string; blob: Blob }> {
  let blob: Blob = file;
  if (file.type !== "image/gif" && file.type !== "image/svg+xml") {
    const picture = await decode(file);
    const scale = Math.min(1, LONGEST_SIDE / Math.max(picture.width, picture.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(picture.width * scale);
    canvas.height = Math.round(picture.height * scale);
    const context = canvas.getContext("2d")!;
    context.imageSmoothingQuality = "high";
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const encoded = await encode(canvas);
    if (scale < 1 || encoded.size < file.size || !(file.type in EXTENSIONS)) blob = encoded;
  }
  const stem = slugify(file.name.replace(/\.\w+$/, "")).slice(0, 40).replace(/-$/, "") || "image";
  const name = `${stem}-${await fingerprint(blob)}.${extension(blob)}`;
  return { src: `/assets/posts/${name}`, name, blob };
}

const WIDTH = 280;
const HEIGHT = 322;
const SCALE = 3;

/** Puts a picture on the blog's stamp: white paper, perforated edge, navy double frame. */
export async function frameStamp(picture: Blob): Promise<{ name: string; blob: Blob }> {
  const art = await decode(picture);
  const large = document.createElement("canvas");
  large.width = WIDTH * SCALE;
  large.height = HEIGHT * SCALE;
  const c = large.getContext("2d")!;
  c.scale(SCALE, SCALE);
  c.imageSmoothingQuality = "high";

  c.fillStyle = "#fdfcf7";
  c.fillRect(1, 1, WIDTH - 2, HEIGHT - 2);
  const holes: [number, number][] = [];
  const across = 16;
  const down = 18;
  for (let i = 0; i < across; i++) for (const y of [0, HEIGHT]) holes.push([((i + 0.5) * WIDTH) / across, y]);
  for (let i = 0; i < down; i++) for (const x of [0, WIDTH]) holes.push([x, ((i + 0.5) * HEIGHT) / down]);
  for (const [x, y] of holes) {
    c.globalCompositeOperation = "destination-out";
    c.beginPath();
    c.arc(x, y, 5.2, 0, Math.PI * 2);
    c.fill();
    c.globalCompositeOperation = "source-atop";
    c.strokeStyle = "rgba(96, 84, 52, .2)";
    c.lineWidth = 1.2;
    c.beginPath();
    c.arc(x, y, 5.6, 0, Math.PI * 2);
    c.stroke();
  }
  c.globalCompositeOperation = "source-over";

  c.fillStyle = "#1c3866";
  c.fillRect(17, 17, WIDTH - 34, HEIGHT - 34);
  c.fillStyle = "#fdfcf7";
  c.fillRect(19.4, 19.4, WIDTH - 38.8, HEIGHT - 38.8);
  const inset = 21.4;
  const width = WIDTH - inset * 2;
  const height = HEIGHT - inset * 2;
  const fit = Math.max(width / art.width, height / art.height);
  const cropWidth = width / fit;
  const cropHeight = height / fit;
  c.drawImage(art, (art.width - cropWidth) / 2, (art.height - cropHeight) / 2, cropWidth, cropHeight, inset, inset, width, height);

  const small = document.createElement("canvas");
  small.width = WIDTH;
  small.height = HEIGHT;
  const out = small.getContext("2d")!;
  out.imageSmoothingQuality = "high";
  out.drawImage(large, 0, 0, WIDTH, HEIGHT);
  const blob = await encode(small);
  return { name: `stamp-${await fingerprint(blob)}.${extension(blob)}`, blob };
}

/** Has a stamp drawn for a post. `scene` describes the picture; without one, the post decides. */
export async function drawStamp(post: { title: string; text: string; scene: string; avoid: string[] }) {
  const response = await fetch(`${API}/stamp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` },
    body: JSON.stringify(post),
  }).catch(() => null);
  if (response?.status === 401) throw new SignedOutError("Sign in again.");
  if (!response?.ok) throw new Error("Couldn't draw a stamp just now.");
  const { image, scene } = await response.json();
  const bytes = Uint8Array.from(atob(image), (char) => char.charCodeAt(0));
  return { ...(await frameStamp(new Blob([bytes], { type: "image/jpeg" }))), scene: scene as string };
}
