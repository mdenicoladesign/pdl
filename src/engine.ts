import type { AppliedPromo, Feed, Instrument, Option, Promo, Purchase, Rejection, Result, Weekday } from "./types.js";

const WEEKDAYS: Weekday[] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const TZ = "America/Argentina/Buenos_Aires";

export const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function todayInBuenosAires(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function weekdayOf(date: string): Weekday {
  const [y, m, d] = date.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function merchantMatches(promo: Promo, merchant: string, category?: string): boolean {
  if (!promo.merchants?.length) {
    // Promo sin comercios: aplica por categoría, o es un adicional que depende de otra promo.
    if (!promo.categories?.length) return true;
    return !!category && promo.categories.map(norm).includes(norm(category));
  }
  const q = ` ${norm(merchant)} `;
  return promo.merchants.some((m) =>
    [m.name, ...(m.aliases ?? [])].some((n) => {
      const k = norm(n);
      return norm(merchant) === k || q.includes(` ${k} `);
    }),
  );
}

export function instrumentMatches(promo: Promo, ins: Instrument): boolean {
  return promo.paymentMethods.some((pm) => {
    if (pm.type && pm.type !== ins.type) return false;
    if (pm.network && norm(pm.network) !== norm(ins.network ?? "")) return false;
    if (pm.issuer && norm(pm.issuer) !== norm(ins.issuer ?? "")) return false;
    if (pm.wallet && !(ins.wallets ?? []).some((w) => norm(w) === norm(pm.wallet!))) return false;
    return true;
  });
}

/** Chequeos que no dependen del instrumento. Devuelve el motivo de rechazo o null. */
function baseCheck(p: Promo, pur: Required<Pick<Purchase, "merchant" | "amount" | "date">> & Purchase, wd: Weekday): string | null {
  if (pur.date < p.validity.from) return `todavía no vigente (desde ${p.validity.from})`;
  if (pur.date > p.validity.to) return `vencida (hasta ${p.validity.to})`;
  if (p.validity.daysOfWeek?.length && !p.validity.daysOfWeek.includes(wd))
    return `no aplica ese día (${wd}; válida ${p.validity.daysOfWeek.join(", ")})`;
  if (!merchantMatches(p, pur.merchant, pur.category)) return "otro comercio o rubro";
  if (pur.channel && p.channels?.length && !p.channels.includes(pur.channel)) return `canal no válido (${pur.channel})`;
  if (p.minPurchase && pur.amount < p.minPurchase.amount)
    return `no llega al mínimo de compra (${p.minPurchase.amount})`;
  const segs = p.eligibility?.segments;
  if (segs?.length && !segs.some((s) => (pur.segments ?? []).map(norm).includes(norm(s))))
    return `requiere segmento: ${segs.join(", ")}`;
  return null;
}

function saving(p: Promo, amount: number, used: number): { value: number; capped: boolean } {
  const raw = p.benefit.kind === "percent" ? (amount * p.benefit.value) / 100 : Math.min(p.benefit.value, amount);
  if (!p.cap) return { value: round2(raw), capped: false };
  // Un tope por compra no se consume entre compras.
  const room = Math.max(0, p.cap.amount - (p.cap.period === "transaction" ? 0 : used));
  return raw > room ? { value: round2(room), capped: true } : { value: round2(raw), capped: false };
}

function applied(p: Promo, s: { value: number; capped: boolean }): AppliedPromo {
  return {
    promoId: p.id,
    title: p.title,
    issuer: p.issuer.name,
    saving: s.value,
    capped: s.capped,
    delivery: p.benefit.delivery ?? "rebate",
    creditingMaxDays: p.crediting?.maxDays,
    provenance: p.provenance.type,
    source: p.provenance.source,
  };
}

export function evaluate(feeds: Feed[], purchase: Purchase): Result {
  const date = purchase.date ?? todayInBuenosAires();
  const wd = weekdayOf(date);
  const pur = { ...purchase, date };
  const promos = feeds.flatMap((f) => f.promos);
  const rejected: Rejection[] = [];

  // 1) Filtro por reglas generales.
  const eligible: Promo[] = [];
  for (const p of promos) {
    const why = baseCheck(p, pur, wd);
    if (why) rejected.push({ promoId: p.id, reason: why });
    else eligible.push(p);
  }

  // 2) Por cada instrumento: mejor promo exclusiva + adicionales compatibles.
  const options: Option[] = [];
  for (const ins of purchase.instruments) {
    const fits = eligible.filter((p) => {
      const ok = instrumentMatches(p, ins);
      if (!ok) rejected.push({ promoId: p.id, instrumentId: ins.id, reason: "medio de pago no coincide" });
      return ok;
    });
    const used = (id: string) => purchase.usedCap?.[id] ?? 0;
    const exclusives = fits.filter((p) => (p.stacking?.mode ?? "exclusive") === "exclusive");
    const additives = fits.filter((p) => p.stacking?.mode === "additive");

    const combos: AppliedPromo[][] = [[], ...exclusives.map((e) => [applied(e, saving(e, purchase.amount, used(e.id)))])];
    let bestCombo: AppliedPromo[] = [];
    let bestTotal = -1;
    for (const base of combos) {
      const baseIds = base.map((a) => a.promoId);
      const extras = additives
        .filter((a) => !a.stacking?.requires?.length || a.stacking.requires.some((r) => baseIds.includes(r)))
        .map((a) => applied(a, saving(a, purchase.amount, used(a.id))));
      const combo = [...base, ...extras].filter((a) => a.saving > 0);
      const total = combo.reduce((s, a) => s + a.saving, 0);
      if (total > bestTotal) {
        bestTotal = total;
        bestCombo = combo;
      }
    }
    for (const a of additives) {
      if (!bestCombo.some((c) => c.promoId === a.id))
        rejected.push({ promoId: a.id, instrumentId: ins.id, reason: "adicional sin promo base compatible" });
    }
    if (!bestCombo.length) continue;

    const total = round2(bestCombo.reduce((s, a) => s + a.saving, 0));
    const notes: string[] = [];
    for (const a of bestCombo) {
      if (a.capped) notes.push(`${a.promoId}: llega al tope, el ahorro queda limitado.`);
      if (a.delivery === "rebate")
        notes.push(`${a.promoId}: es reintegro, pagás el total y se acredita después${a.creditingMaxDays != null ? ` (hasta ${a.creditingMaxDays} días)` : ""}.`);
      if (a.provenance !== "declared") notes.push(`${a.promoId}: dato ${a.provenance === "derived" ? "derivado de una fuente secundaria" : "aportado por la comunidad"}, verificar bases.`);
    }
    options.push({
      instrumentId: ins.id,
      instrumentLabel: ins.label ?? ins.id,
      promos: bestCombo,
      totalSaving: total,
      netAmount: round2(purchase.amount - total),
      effectiveRate: round2((total / purchase.amount) * 100),
      notes,
    });
  }

  // Desempate: más ahorro; luego descuento inmediato antes que reintegro.
  const immediate = (o: Option) => o.promos.every((p) => p.delivery === "immediate");
  options.sort((a, b) => b.totalSaving - a.totalSaving || Number(immediate(b)) - Number(immediate(a)));

  return {
    purchase: { merchant: purchase.merchant, amount: purchase.amount, date, weekday: wd, currency: feeds[0]?.feed.currency ?? "ARS" },
    best: options[0] ?? null,
    options,
    rejected,
  };
}
