import type { Node as PMNode } from "prosemirror-model";
import { parseMarkdown, type Range } from "./parse";
import { schema } from "./schema";
import { serializeBlocks } from "./serialize";

const isEmpty = (node: PMNode) => node.type === schema.nodes.paragraph && node.content.size === 0;

/** For each edited block, the original block it still equals (or -1), keeping both in order. */
function matchBlocks(before: PMNode[], after: PMNode[]): number[] {
  const matches = after.map(() => -1);
  let start = 0;
  let endBefore = before.length;
  let endAfter = after.length;
  while (start < endBefore && start < endAfter && before[start].eq(after[start])) matches[start] = start++;
  while (endBefore > start && endAfter > start && before[endBefore - 1].eq(after[endAfter - 1])) matches[--endAfter] = --endBefore;

  const rows = endAfter - start;
  const cols = endBefore - start;
  const lengths = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1));
  const same = (r: number, c: number) => before[start + c].eq(after[start + r]);
  for (let r = rows - 1; r >= 0; r--) {
    for (let c = cols - 1; c >= 0; c--) {
      lengths[r][c] = same(r, c) ? lengths[r + 1][c + 1] + 1 : Math.max(lengths[r + 1][c], lengths[r][c + 1]);
    }
  }
  for (let r = 0, c = 0; r < rows && c < cols; ) {
    if (same(r, c)) matches[start + r++] = start + c++;
    else if (lengths[r + 1][c] >= lengths[r][c + 1]) r++;
    else c++;
  }
  return matches;
}

/**
 * A Markdown body opened for editing. Saving writes the original source of every block that did not
 * change, blank lines included, so editing one paragraph shows up as one paragraph in the diff.
 */
export class SourceDocument {
  readonly doc: PMNode;
  private originals: PMNode[] = [];
  private ranges: Range[];

  constructor(readonly src: string) {
    const { doc, blocks } = parseMarkdown(src);
    this.doc = doc;
    this.ranges = blocks;
    doc.forEach((node) => this.originals.push(node));
  }

  toMarkdown(doc: PMNode): string {
    if (doc.eq(this.doc)) return this.src;
    const { src, ranges } = this;
    const blocks: PMNode[] = [];
    doc.forEach((node) => {
      if (!isEmpty(node)) blocks.push(node);
    });
    const matches = matchBlocks(this.originals, blocks);

    let out = "";
    let previous = -1;
    for (let i = 0; i < blocks.length; ) {
      const original = matches[i];
      if (out) out += original > 0 && previous === original - 1 ? src.slice(ranges[previous].to, ranges[original].from) : "\n\n";
      if (original >= 0) {
        out += src.slice(ranges[original].from, ranges[original].to);
        previous = original;
        i++;
      } else {
        const changed: PMNode[] = [];
        while (i < blocks.length && matches[i] < 0) changed.push(blocks[i++]);
        out += serializeBlocks(changed);
        previous = -1;
      }
    }
    const tail = previous === ranges.length - 1 ? src.slice(ranges[previous].to) : "\n";
    return src.slice(0, ranges[0].from) + (out ? out + tail : "");
  }
}
