import type { InlineContext, MarkdownConfig } from "@lezer/markdown";
import { Tag, tags } from "@lezer/highlight";
import { CITATION } from "./cite";

const CITE_HERE = new RegExp(`^${CITATION.source}`, "u");

export const highlightTag = Tag.define();
export const mathTag = Tag.define();
export const wikiTag = Tag.define();
export const hashTag = Tag.define();
export const HASHTAG = /^#(?=[\p{N}_/-]*\p{L})[\p{L}\p{N}_][\p{L}\p{N}_/-]*/u;

const mark = { resolve: "Highlight", mark: "HighlightMark" };

/** Składnia ponad GFM: wzory, wikilinki i zakreślenia. */
export const extras: MarkdownConfig = {
  defineNodes: [
    { name: "InlineMath", style: mathTag },
    { name: "BlockMath", style: mathTag },
    { name: "WikiLink", style: wikiTag },
    { name: "Embed", style: wikiTag },
    { name: "Citation", style: wikiTag },
    { name: "Hashtag", style: hashTag },
    { name: "Highlight", style: { "Highlight/...": highlightTag } },
    { name: "HighlightMark", style: tags.processingInstruction },
  ],
  parseInline: [
    {
      name: "Math",
      before: "Emphasis",
      parse(cx: InlineContext, next, pos) {
        if (next !== 36) return -1;
        const s = cx.slice(pos, cx.end);
        const block = /^\$\$([^$]+)\$\$/.exec(s);
        if (block) return cx.addElement(cx.elt("BlockMath", pos, pos + block[0].length));
        const m = /^\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/.exec(s);
        return m ? cx.addElement(cx.elt("InlineMath", pos, pos + m[0].length)) : -1;
      },
    },
    {
      name: "Hashtag",
      before: "Emphasis",
      parse(cx: InlineContext, next, pos) {
        if (next !== 35 || (pos > cx.offset && !/[\s([{,;]/.test(cx.slice(pos - 1, pos)))) return -1;
        const m = HASHTAG.exec(cx.slice(pos, cx.end));
        return m ? cx.addElement(cx.elt("Hashtag", pos, pos + m[0].length)) : -1;
      },
    },
    {
      name: "WikiLink",
      before: "Link",
      parse(cx: InlineContext, next, pos) {
        if (next !== 91 || cx.char(pos + 1) !== 91) return -1;
        const m = /^\[\[[^\]\n]+\]\]/.exec(cx.slice(pos, cx.end));
        return m ? cx.addElement(cx.elt("WikiLink", pos, pos + m[0].length)) : -1;
      },
    },
    {
      name: "Embed",
      before: "Image",
      parse(cx: InlineContext, next, pos) {
        if (next !== 33 || cx.char(pos + 1) !== 91 || cx.char(pos + 2) !== 91) return -1;
        const m = /^!\[\[[^[\]\n]+\]\]/.exec(cx.slice(pos, cx.end));
        if (!m) return -1;
        const end = pos + m[0].length;
        return cx.addElement(cx.elt("Embed", pos, end, [cx.elt("WikiLink", pos + 1, end)]));
      },
    },
    {
      name: "Citation",
      before: "Link",
      parse(cx: InlineContext, next, pos) {
        if (next !== 91) return -1;
        const m = CITE_HERE.exec(cx.slice(pos, cx.end));
        return m ? cx.addElement(cx.elt("Citation", pos, pos + m[0].length)) : -1;
      },
    },
    {
      name: "Highlight",
      after: "Emphasis",
      parse(cx: InlineContext, next, pos) {
        if (next !== 61 || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61) return -1;
        const before = cx.slice(Math.max(cx.offset, pos - 1), pos);
        const after = cx.slice(pos + 2, Math.min(cx.end, pos + 3));
        const open = !!after && !/\s/.test(after);
        const close = !!before && !/\s/.test(before);
        return cx.addDelimiter(mark, pos, pos + 2, open, close);
      },
    },
  ],
};
