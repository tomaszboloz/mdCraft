declare module "@plantuml/core" {
  export function renderToString(lines: string[], ok: (svg: string) => void, fail: (error: unknown) => void, options?: { dark?: boolean }): void;
}
declare module "@plantuml/core/themes.js";
