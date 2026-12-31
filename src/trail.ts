/** Historia odwiedzanych miejsc dla poleceń „Wstecz” i „Dalej”. */
export interface Place {
  id: string;
  path: string | null;
  pos: number;
}

export class Trail {
  list: Place[] = [];
  at = -1;
  get here(): Place | undefined {
    return this.list[this.at];
  }
  /** Dopisuje miejsce i kasuje drogę „Dalej”. Ten sam dokument liczy się raz, chyba że to skok wewnątrz niego. */
  visit(p: Place, jump = false) {
    const h = this.here;
    if (h && (h.id === p.id || (p.path && h.path === p.path)) && (!jump || h.pos === p.pos)) {
      h.id = p.id;
      h.path = p.path;
      return;
    }
    this.list.splice(this.at + 1);
    this.list.push(p);
    if (this.list.length > 100) this.list.shift();
    this.at = this.list.length - 1;
  }
  /** Najbliższe miejsce w danym kierunku, które `ok` uzna za dostępne. */
  step(d: 1 | -1, ok: (p: Place) => boolean): Place | null {
    for (let i = this.at + d; this.list[i]; i += d)
      if (ok(this.list[i])) {
        this.at = i;
        return this.list[i];
      }
    return null;
  }
}
