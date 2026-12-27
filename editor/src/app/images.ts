import { BLOG } from "./config";
import { readFile } from "./github";
import type { DraftFile } from "./store";

/** Pictures this page has the bytes of, by their address on the site. They may not be on the live site yet. */
const urls = new Map<string, string>();

/**
 * Pictures that are not on the blog yet. Undo, redo and copying to another post can bring one
 * back after its draft is gone.
 */
export const unpublished = new Map<string, DraftFile>();

export function remember(src: string, blob: Blob, replace = false) {
  if (replace || !urls.has(src)) urls.set(src, URL.createObjectURL(blob));
}

/** Shows a picture of the site, also when it was only just published and is not live yet. */
export function showImage(image: HTMLImageElement, src: string) {
  const known = urls.get(src);
  image.src = known ?? src;
  if (known || !/^\/[^/]/.test(src)) return;
  image.addEventListener(
    "error",
    () => {
      readFile(BLOG, decodeURI(src.slice(1)))
        .then((blob) => {
          remember(src, src.endsWith(".svg") ? new Blob([blob], { type: "image/svg+xml" }) : blob);
          image.src = urls.get(src)!;
        })
        .catch(() => {});
    },
    { once: true },
  );
}
