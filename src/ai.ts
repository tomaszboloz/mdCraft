/** Okno AI. Modele działają w programach zalogowanych na subskrypcję użytkownika, a wynik nigdy nie wchodzi do tekstu sam. */
import { api, type Model } from "./api";
import { t } from "./i18n";
import type { Settings } from "./settings";
import { dialog, h, toast } from "./ui";

export type Agent = "chatgpt" | "claude" | "gemini";
const AGENTS: Record<Agent, { name: string; firm: string; program: string; login: string }> = {
  chatgpt: { name: "ChatGPT", firm: "OpenAI", program: "codex", login: "codex login" },
  claude: { name: "Claude", firm: "Anthropic", program: "claude", login: "claude auth login" },
  gemini: { name: "Gemini", firm: "Google", program: "agy", login: "agy login" },
};
const IDS = Object.keys(AGENTS) as Agent[];
export const MAX_AI = 200_000;

const tasks = (): [string, string][] => [
  [t("Popraw błędy", "Fix mistakes"), "Correct spelling, grammar and punctuation. Change nothing else."],
  [t("Uprość", "Simplify"), "Rewrite in plain, clear language. Keep every fact."],
  [t("Skróć", "Shorten"), "Shorten to about half the length. Keep the key facts."],
  [t("Rozwiń", "Expand"), "Expand with more explanation. Do not invent facts, numbers or quotes."],
  [t("Streść w punktach", "Summarize as bullets"), "Summarize as a short Markdown bullet list."],
  [t("Przetłumacz na angielski", "Translate to English"), "Translate into natural English."],
  [t("Przetłumacz na polski", "Translate to Polish"), "Translate into natural Polish."],
  [t("Własne polecenie", "Custom request"), ""],
];

const known = new Map<Agent, Promise<Model[]>>();
const detect = (a: Agent) => {
  let p = known.get(a);
  if (!p) {
    p = api.aiModels(a);
    p.catch(() => {});
    known.set(a, p);
  }
  return p;
};

function explain(a: Agent, e: unknown) {
  const { name, program, login } = AGENTS[a];
  const s = String(e);
  return (
    {
      missing: t(`Nie ma programu ${program}. Zainstaluj go i uruchom w terminalu: ${login}`, `The ${program} program isn’t installed. Install it and run in a terminal: ${login}`),
      login: t(`Zaloguj się w terminalu poleceniem: ${login}`, `Sign in from a terminal with: ${login}`),
      timeout: t(`${name} nie odpowiada od 5 minut. Spróbuj z krótszym tekstem.`, `${name} hasn’t answered for 5 minutes. Try a shorter text.`),
      cancelled: t("Anulowano", "Cancelled"),
      empty: t(`${name} nie zwrócił tekstu. Sprawdź limit konta.`, `${name} returned no text. Check your account limit.`),
      model: t("Wybierz model.", "Choose a model."),
    }[s] ?? `${name}: ${s}`
  );
}

export interface AiInput {
  text: string;
  whole: boolean;
  prefs: Settings["ai"];
  remember: (p: Settings["ai"]) => void;
}
export type AiResult = { text: string; how: "replace" | "below" };

export function openAi(o: AiInput): Promise<AiResult | null> {
  let prefs = o.prefs;
  let busy = false;
  let open = true;
  return dialog<AiResult>(
    (done) => {
      const agent = h("select", { "aria-label": t("Usługa", "Service") }, ...IDS.map((a) => h("option", { value: a }, AGENTS[a].name)));
      const model = h("select", { "aria-label": "Model" });
      const again = h("button", { type: "button" }, t("Wykryj ponownie", "Detect again"));
      const all = tasks();
      const task = h("select", { "aria-label": t("Polecenie", "Task") }, ...all.map(([l], i) => h("option", { value: i }, l)));
      const own = h("textarea", { rows: 2, placeholder: t("Na przykład: zamień na uprzejmy e-mail", "For example: turn this into a polite email"), "aria-label": t("Własne polecenie", "Custom request"), hidden: true });
      const note = h("p", { class: "ai-note" });
      const status = h("p", { class: "ai-status", role: "status" });
      const out = h("textarea", { rows: 10, class: "ai-out", "aria-label": t("Odpowiedź", "Answer"), hidden: true });
      const send = h("button", { type: "button", class: "primary" });
      const act = (label: string, how: AiResult["how"]) => h("button", { type: "button", hidden: true, onclick: () => done({ text: out.value, how }) }, label);
      const swap = act(o.whole ? t("Zastąp dokument", "Replace document") : t("Zastąp zaznaczenie", "Replace selection"), "replace");
      const below = act(t("Wstaw poniżej", "Insert below"), "below");
      const copy = h("button", { type: "button", hidden: true, onclick: () => navigator.clipboard.writeText(out.value).then(() => toast(t("Skopiowano", "Copied")), (e) => toast(String(e), true)) }, t("Kopiuj", "Copy"));

      const now = () => agent.value as Agent;
      const say = (s: string, bad = false) => {
        status.textContent = s;
        status.classList.toggle("error", bad);
      };
      const draw = () => {
        const { firm, program } = AGENTS[now()];
        note.textContent = o.whole
          ? t(`Cały dokument trafi do ${firm} przez program ${program}, na Twoje konto.`, `The whole document goes to ${firm} through the ${program} program, on your account.`)
          : t(`Zaznaczony tekst trafi do ${firm} przez program ${program}, na Twoje konto.`, `The selected text goes to ${firm} through the ${program} program, on your account.`);
        send.textContent = busy ? t("Przerwij", "Stop") : out.hidden ? t("Wyślij", "Send") : t("Wyślij ponownie", "Send again");
        send.disabled = !busy && (!model.value || (!all[+task.value][1] && !own.value.trim()));
        for (const e of [agent, model, task, again]) e.disabled = busy;
        for (const e of [swap, below, copy]) e.hidden = out.hidden || busy;
      };
      const load = async () => {
        const a = now();
        model.replaceChildren(h("option", { value: "" }, "…"));
        say(t("Wykrywam modele…", "Detecting models…"));
        draw();
        try {
          const list = await detect(a);
          if (now() !== a || !open) return;
          model.replaceChildren(...list.map((m) => h("option", { value: m.id }, m.name)));
          const last = prefs.models[a];
          if (last && list.some((m) => m.id === last)) model.value = last;
          say("");
        } catch (e) {
          if (now() !== a || !open) return;
          model.replaceChildren(h("option", { value: "" }, "—"));
          say(explain(a, e), true);
        }
        draw();
      };
      const remember = () => {
        prefs = { agent: now(), models: { ...prefs.models, ...(model.value ? { [now()]: model.value } : {}) } };
        o.remember(prefs);
      };
      agent.onchange = () => void load();
      again.onclick = () => {
        known.delete(now());
        void load();
      };
      model.onchange = remember;
      task.onchange = () => {
        own.hidden = !!all[+task.value][1];
        if (!own.hidden) own.focus();
        draw();
      };
      own.oninput = draw;
      send.onclick = async () => {
        if (busy) return void api.aiCancel();
        const a = now();
        remember();
        busy = true;
        out.hidden = true;
        say(t("Czekam na odpowiedź…", "Waiting for the answer…"));
        draw();
        try {
          out.value = await api.aiAsk(a, model.value, all[+task.value][1] || own.value.trim(), o.text);
          out.hidden = false;
          say(t("Sprawdź odpowiedź. Możesz ją poprawić przed wstawieniem.", "Check the answer. You can edit it before inserting."));
        } catch (e) {
          say(explain(a, e), e !== "cancelled");
        }
        busy = false;
        if (open) draw();
      };
      // Wszystkie usługi naraz: pierwsze użycie samo wybiera tę, na którą użytkownik jest zalogowany.
      if (prefs.agent) agent.value = prefs.agent;
      else
        void Promise.allSettled(IDS.map(detect)).then((r) => {
          const i = r.findIndex((x) => x.status === "fulfilled");
          if (open && i > 0 && r[IDS.indexOf(now())].status === "rejected") {
            agent.value = IDS[i];
            void load();
          }
        });
      void load();
      return [
        h("h2", {}, "AI"),
        h("div", { class: "ai-row" }, agent, model, again),
        h("div", { class: "ai-row" }, task),
        own,
        note,
        status,
        out,
        h("div", { class: "actions" }, h("button", { type: "button", onclick: () => done(null) }, t("Zamknij", "Close")), copy, below, swap, send),
      ];
    },
    "modal ai",
    "AI",
  ).finally(() => {
    open = false;
    if (busy) void api.aiCancel();
  });
}
