import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import type { Command, EditorView } from "@codemirror/view";
import { expect, it } from "vitest";
import { insertBlock, link, prefix, table, tableTab, wrap } from "../../src/format";
import { extras } from "../../src/syntax";

/** ‹ i › oznaczają zaznaczenie. */
function run(cmd: Command | ((v: EditorView) => void), input: string) {
  const a = input.indexOf("‹");
  const b = input.indexOf("›") - 1;
  let state = EditorState.create({
    doc: input.replace(/[‹›]/g, ""),
    selection: { anchor: a, head: b },
    extensions: markdown({ base: markdownLanguage, extensions: extras }),
  });
  ensureSyntaxTree(state, state.doc.length, 1000);
  const view = { get state() { return state; }, dispatch: (s: any) => (state = (s.state ? s : state.update(s)).state), focus() {} };
  cmd(view as unknown as EditorView);
  const { from, to } = state.selection.main;
  const s = state.doc.toString();
  return `${s.slice(0, from)}‹${s.slice(from, to)}›${s.slice(to)}`;
}

it("włącza i wyłącza formatowanie", () => {
  expect(run(wrap("**"), "a ‹b › c")).toBe("a **‹b›**  c");
  expect(run(wrap("**"), "a **‹b›** c")).toBe("a ‹b› c");
  expect(run(wrap("=="), "==‹b›==")).toBe("‹b›");
  expect(run(wrap("*"), "‹›")).toBe("*‹›*");
});
it("zmienia początki linii", () => {
  expect(run(prefix("h2"), "# ‹›Tytuł")).toBe("## ‹›Tytuł");
  expect(run(prefix("h2"), "## ‹›Tytuł")).toBe("‹›Tytuł");
  expect(run(prefix("ordered"), "‹a\n- b›")).toBe("1. ‹a\n2. b›");
  expect(run(prefix("task"), "- ‹›a")).toBe("- [ ] ‹›a");
});
it("wstawia link i blok", () => {
  expect(run(link, "‹x›")).toBe("[x](‹https://›)");
  expect(run(link, "‹https://a.pl›")).toBe("[‹›](https://a.pl)");
  expect(run((v) => insertBlock(v, "# ‸"), "a‹›\nb")).toBe("a\n\n# ‹›\n\nb");
});
const T = "| a | b |\n| - | - |\n";
it("edytuje tabele", () => {
  expect(run(tableTab(1), "| ‹›a | b |\n| - | - |\n| c | d |")).toContain("| a   | ‹b›   |");
  expect(run(tableTab(1), `${T}| c | d‹› |`).split("\n")).toHaveLength(4);
  expect(run(table("delCol"), `${T}| ‹›c | d |`)).toBe("| b   |\n| --- |\n| ‹d›   |");
  expect(run(table("right"), `${T}| ‹›c | d |`)).toContain("| --: | --- |");
});
it("działa, zanim edytor skończy czytać składnię", () => {
  const long = "Akapit z **pogrubieniem** i [linkiem](https://a.pl).\n\n- punkt\n\n".repeat(2000);
  const fresh = (doc: string) => {
    let state = EditorState.create({ doc: long + doc.replace("‹›", ""), selection: { anchor: long.length + doc.indexOf("‹›") }, extensions: markdown({ base: markdownLanguage, extensions: extras }) });
    return { get state() { return state; }, dispatch: (s: any) => (state = (s.state ? s : state.update(s)).state) } as unknown as EditorView;
  };
  const t = fresh("| a‹› | b |\n| - | - |\n");
  expect(tableTab(1)(t)).toBe(true);
  const b = fresh("**po‹›grubione**");
  wrap("**")(b);
  expect(b.state.sliceDoc(long.length)).toBe("pogrubione");
});
