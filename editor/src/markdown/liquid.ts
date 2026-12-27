/**
 * Jekyll runs Liquid before Markdown, so `{% ... %}` and `{{ ... }}` are not Markdown at all. Before the
 * Markdown parser runs, each tag is swapped for a same-length run of private-use characters. Every
 * source position stays valid and the tag can be put back wherever it lands.
 */
const START = "\uE000";
const PAD = "\uE001";
const FIRST_INDEX = 0xe100;
const LAST_INDEX = 0xf8ff;

const BLOCK_TAG =
  /^([ \t]*)(\{%-?\s*(highlight|raw|comment|if|unless|for|case|capture)\b[^\n]*?%\}[\s\S]*?\{%-?\s*end\3\s*-?%\}[ \t]*)$/gm;
const INLINE_RAW = /\{%-?\s*raw\s*-?%\}[^\n]*?\{%-?\s*endraw\s*-?%\}/g;
const TAG = /\{%[^\n]*?%\}|\{\{[^\n]*?\}\}/g;

const TOKEN = /\uE000([\uE100-\uF8FF])\uE001*/g;

export interface MaskedSource {
  text: string;
  tokens: string[];
}

export function maskLiquid(src: string): MaskedSource {
  const tokens: string[] = [];
  const swap = (match: string) => {
    const index = FIRST_INDEX + tokens.length;
    if (index > LAST_INDEX || match.includes(START)) return match;
    tokens.push(match);
    return START + String.fromCharCode(index) + PAD.repeat(match.length - 2);
  };
  const text = src
    .replace(BLOCK_TAG, (_m, indent: string, tag: string) => indent + swap(tag))
    .replace(INLINE_RAW, swap)
    .replace(TAG, swap);
  return { text, tokens };
}

export function unmask(text: string, tokens: string[]): string {
  return text.includes(START) ? text.replace(TOKEN, (m, index: string) => tokens[index.charCodeAt(0) - FIRST_INDEX] ?? m) : text;
}

/** Text and tags in the order they appear. */
export function splitTokens(text: string, tokens: string[]): { value: string; liquid: boolean }[] {
  const parts: { value: string; liquid: boolean }[] = [];
  let at = 0;
  for (const match of text.matchAll(TOKEN)) {
    if (match.index > at) parts.push({ value: text.slice(at, match.index), liquid: false });
    parts.push({ value: unmask(match[0], tokens), liquid: true });
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push({ value: text.slice(at), liquid: false });
  return parts;
}

export const hasLiquid = (text: string): boolean => /\{\{|\{%/.test(text);

const ENDRAW = /\{%-?\s*endraw/;

/** Code that Liquid would try to run has to sit between `raw` tags to show up as written. */
export const needsRaw = (text: string): boolean => hasLiquid(text) && !ENDRAW.test(text) && !text.includes(PRINTED);

const PRINTED = '{{ "{%" }}';

/** `raw` cannot hold its own closing tag, so code about `endraw` has Liquid print each opening brace pair. */
export const printBraces = (text: string): string =>
  ENDRAW.test(text) ? text.replace(/\{\{|\{%/g, (open) => `{{ "${open}" }}`) : text;
