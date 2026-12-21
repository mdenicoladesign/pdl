import type { AppliedPromo, Benefit, CapGroup, Feed, Instrument, Money, Option, Promo, Purchase, Rejection, Result, Warning, Weekday } from "./types.js";

const WEEKDAYS: Weekday[] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const DEFAULT_TZ = "America/Argentina/Buenos_Aires";

export const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function todayInBuenosAires(now = new Date(), tz = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function weekdayOf(date: string): Weekday {
  const [y, m, d] = date.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/* ---------- montos: se trabaja en centavos y se redondea una sola vez al final ---------- */

/** Convierte un monto (texto decimal o número) a centavos enteros, sin pasar por punto flotante si es texto. */
export function toCents(m: Money | undefined): number {
  if (m == null) return 0;
  if (typeof m === "number") return Math.round(m * 100);
  const [i, f = ""] = String(m).trim().split(".");
  return Number(i) * 100 + Number((f + "00").slice(0, 2));
}
const fromCents = (c: number) => Math.round(c) / 100;
const pct2 = (n: number) => Math.round(n * 100) / 100;

/* ---------- fecha y hora de la compra, para comparar con erratas ---------- */

function tzOffset(date: string, tz: string): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" })
      .formatToParts(new Date(`${date}T12:00:00Z`))
      .find((p) => p.type === "timeZoneName")?.value;
    const m = part?.match(/GMT([+-]\d{2}:\d{2})/);
    return m ? m[1] : "Z";
  } catch {
    return "-03:00";
  }
}
export function purchaseInstant(date: string, time = "12:00", tz = DEFAULT_TZ): number {
  return Date.parse(`${date}T${time}:00${tzOffset(date, tz)}`);
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const own = (o: unknown, k: string) => o !== null && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k);

/** Asigna solo sobre propiedades propias de la promo: nunca recorre ni toca prototipos. */
export function setPath(obj: any, path: string, value: unknown): boolean {
  const keys = path.split(".");
  if (keys.some((k) => FORBIDDEN_KEYS.has(k))) return false;
  let o = obj;
  for (const k of keys.slice(0, -1)) {
    if (!own(o, k) || o[k] === null || typeof o[k] !== "object") return false;
    o = o[k];
  }
  const last = keys[keys.length - 1];
  if (Array.isArray(o) ? !/^[0-9]+$/.test(last) : typeof o !== "object") return false;
  Object.defineProperty(o, last, { value, writable: true, enumerable: true, configurable: true });
  return true;
}

/**
 * La promo tal como regía en el momento de la compra. Una errata nunca rige hacia atrás:
 * si la compra es anterior a effectiveFrom, se usa el valor previo.
 */
export function promoAsOf(p: Promo, instant: number): { promo: Promo; warnings: Warning[] } {
  const warnings: Warning[] = [];
  if (!p.errata?.length) return { promo: p, warnings };
  const promo: Promo = JSON.parse(JSON.stringify(p));
  const sorted = [...p.errata].sort((a, b) => Date.parse(b.effectiveFrom) - Date.parse(a.effectiveFrom));
  for (const e of sorted) {
    const label = e.type === "errata" ? "Fe de erratas" : "Cambio de condiciones";
    if (Date.parse(e.effectiveFrom) > instant) {
      for (const f of e.fields) setPath(promo, f.path, f.previous);
      warnings.push({ code: "ERRATA", promoId: p.id, message: `${label} desde ${e.effectiveFrom.slice(0, 10)}: para esta compra rige el dato anterior.` });
    } else {
      warnings.push({ code: "ERRATA", promoId: p.id, message: `${label} (${e.effectiveFrom.slice(0, 10)}): ${e.notice ?? e.reason}` });
    }
  }
  return { promo, warnings };
}

/* ---------- coincidencias ---------- */

export function merchantMatches(promo: Promo, merchant: string, category?: string, merchantId?: string): boolean {
  if (!promo.merchants?.length) {
    // Promo sin comercios: aplica por categoría, o es un adicional que depende de otra promo.
    if (!promo.categories?.length) return true;
    return !!category && promo.categories.map(norm).includes(norm(category));
  }
  if (merchantId && promo.merchants.some((m) => m.id && m.id === merchantId)) return true;
  const q = ` ${norm(merchant)} `;
  return promo.merchants.some((m) =>
    [m.name, ...(m.aliases ?? [])].some((n) => {
      const k = norm(n);
      return norm(merchant) === k || q.includes(` ${k} `);
    }),
  );
}

export function instrumentMatches(promo: Promo, ins: Instrument, via?: string): boolean {
  return promo.paymentMethods.some((pm) => {
    if (pm.via && via && pm.via !== via) return false;
    if (pm.type && pm.type !== ins.type) return false;
    if (pm.network && norm(pm.network) !== norm(ins.network ?? "")) return false;
    if (pm.issuer && norm(pm.issuer) !== norm(ins.issuer ?? "")) return false;
    if (pm.wallet && !(ins.wallets ?? []).some((w) => norm(w) === norm(pm.wallet!))) return false;
    return true;
  });
}

const VIA_LABEL: Record<string, string> = { nfc: "por NFC (celular o tarjeta sin contacto)", qr: "con QR", card_present: "con la tarjeta en el posnet", online: "online" };
const STATUS_REASON: Record<string, string> = { paused: "pausada por el emisor", exhausted: "cupo agotado", cancelled: "cancelada" };

interface Ctx {
  date: string;
  wd: Weekday;
  gross: number; // centavos
  merchantOff: number; // centavos
  charged: number; // centavos
  pur: Purchase;
}

/** Chequeos que no dependen del instrumento. Devuelve [código, motivo] o null. */
function baseCheck(p: Promo, c: Ctx): [string, string] | null {
  if (p.status && p.status !== "active") return ["R_NOT_ACTIVE", STATUS_REASON[p.status] ?? p.status];
  if (c.date < p.validity.from) return ["R_NOT_YET", `todavía no vigente (desde ${p.validity.from})`];
  if (c.date > p.validity.to) return ["R_EXPIRED", `vencida (hasta ${p.validity.to})`];
  if (p.validity.daysOfWeek?.length && !p.validity.daysOfWeek.includes(c.wd))
    return ["R_DAY", `no aplica ese día (${c.wd}; válida ${p.validity.daysOfWeek.join(", ")})`];
  if (!merchantMatches(p, c.pur.merchant, c.pur.category, c.pur.merchantId)) return ["R_MERCHANT", "otro comercio o rubro"];
  if (c.pur.channel && p.channels?.length && !p.channels.includes(c.pur.channel)) return ["R_CHANNEL", `canal no válido (${c.pur.channel})`];
  if (p.minPurchase && c.charged < toCents(p.minPurchase.amount))
    return ["R_MIN", `no llega al mínimo de compra (${fromCents(toCents(p.minPurchase.amount))})`];
  const reg = p.region, loc = c.pur.location;
  if (reg && loc) {
    if (reg.country && loc.country && reg.country.toUpperCase() !== loc.country.toUpperCase())
      return ["R_REGION", `solo en ${reg.country}`];
    if (reg.subdivisions?.length && loc.subdivision && !reg.subdivisions.map((s) => s.toUpperCase()).includes(loc.subdivision.toUpperCase()))
      return ["R_REGION", `solo en ${reg.subdivisions.join(", ")}`];
  }
  const segs = p.eligibility?.segments;
  if (segs?.length && !segs.some((s) => (c.pur.segments ?? []).map(norm).includes(norm(s))))
    return ["R_SEGMENT", `requiere segmento: ${segs.join(", ")}`];
  const scope = p.stacking?.scope;
  if ((p.stacking?.mode ?? "exclusive") === "exclusive" && (scope === "merchant_offers" || scope === "any") && c.merchantOff > 0)
    return ["R_MERCHANT_OFFER", "no acumulable con ofertas del comercio"];
  return null;
}

const isMoney = (b: Benefit) => b.kind === "percent" || b.kind === "fixed";

interface Calc {
  raw: number; // centavos, sin redondear
  capped: boolean;
  warnings: Warning[];
}

function calc(p: Promo, c: Ctx, groups: Map<string, CapGroup>, spentInCombo: Map<string, number>): Calc {
  const warnings: Warning[] = [];
  let raw = 0;
  for (const b of p.benefits) {
    const base = (b.base ?? "net") === "gross" ? c.gross : c.charged;
    if (b.kind === "percent") raw += (base * b.value) / 100;
    else if (b.kind === "fixed") raw += toCents(b.amount);
  }
  raw = Math.min(raw, c.charged);
  const used = (k: string) => toCents(c.pur.usedCap?.[k]);
  let room = Infinity;
  let periodic = false;
  for (const cap of p.caps ?? []) {
    const isTx = cap.period === "transaction";
    if (!isTx) periodic = periodic || c.pur.usedCap?.[p.id] == null;
    room = Math.min(room, toCents(cap.amount) - (isTx ? 0 : used(p.id)));
  }
  const g = p.capGroup ? groups.get(p.capGroup) : undefined;
  if (g) {
    const isTx = g.period === "transaction";
    if (!isTx) periodic = periodic || c.pur.usedCap?.[g.id] == null;
    room = Math.min(room, toCents(g.amount) - (isTx ? 0 : used(g.id)) - (spentInCombo.get(g.id) ?? 0));
  }
  room = Math.max(0, room);
  if (periodic && raw > 0)
    warnings.push({ code: "USED_CAP_UNKNOWN", promoId: p.id, message: "Si ya usaste parte del tope en este período, el ahorro puede ser menor." });
  return raw > room ? { raw: room, capped: true, warnings } : { raw, capped: false, warnings };
}

function applied(p: Promo, k: Calc): AppliedPromo {
  const money = p.benefits.filter(isMoney);
  return {
    promoId: p.id,
    title: p.title,
    issuer: p.issuer.name,
    saving: fromCents(k.raw),
    capped: k.capped,
    delivery: money.length && money.every((b) => b.delivery === "immediate") ? "immediate" : "rebate",
    base: money.some((b) => b.base === "gross") ? "gross" : "net",
    creditingMaxDays: p.crediting?.maxDays,
    provenance: p.provenance.type,
    source: p.provenance.source,
    termsUrl: p.termsUrl,
    otherBenefits: p.benefits.filter((b) => !isMoney(b)),
  };
}

export function evaluate(feeds: Feed[], purchase: Purchase): Result {
  const tz = feeds[0]?.feed.timezone ?? DEFAULT_TZ;
  const date = purchase.date ?? todayInBuenosAires(new Date(), tz);
  const wd = weekdayOf(date);
  const gross = toCents(purchase.amount);
  const merchantOff = Math.min(toCents(purchase.merchantDiscount), gross);
  const c: Ctx = { date, wd, gross, merchantOff, charged: gross - merchantOff, pur: purchase };
  const instant = purchaseInstant(date, purchase.time, tz);
  const groups = new Map<string, CapGroup>();
  for (const f of feeds) for (const g of f.capGroups ?? []) groups.set(g.id, g);

  const rejected: Rejection[] = [];
  const eligible: Promo[] = [];
  const promoWarnings = new Map<string, Warning[]>();
  // 1) La promo como regía al momento de la compra, y filtro por reglas generales.
  for (const original of feeds.flatMap((f) => f.promos)) {
    const { promo: p, warnings } = promoAsOf(original, instant);
    const w = [...warnings];
    if (p.quota?.limited) w.push({ code: "QUOTA_LIMITED", promoId: p.id, message: p.quota.description ?? "Sujeta a cupo: puede agotarse antes de la fecha de fin.", url: p.quota.url ?? p.termsUrl });
    if (p.provenance.type !== "declared")
      w.push({ code: "NOT_DECLARED", promoId: p.id, message: p.provenance.type === "derived" ? "Dato tomado de una fuente secundaria, no publicado por el emisor." : "Dato aportado por la comunidad." });
    const vias = [...new Set(p.paymentMethods.map((pm) => pm.via).filter(Boolean))];
    if (vias.length && !purchase.via)
      w.push({ code: "VIA_UNKNOWN", promoId: p.id, message: `Válida solo pagando ${vias.map((v) => VIA_LABEL[v as string] ?? v).join(" o ")}.` });
    promoWarnings.set(p.id, w);
    const why = baseCheck(p, c);
    if (why) rejected.push({ promoId: p.id, code: why[0], reason: why[1] });
    else eligible.push(p);
  }

  // 2) Por cada instrumento: mejor promo exclusiva + adicionales compatibles.
  const options: Option[] = [];
  for (const ins of purchase.instruments) {
    const fits = eligible.filter((p) => {
      const ok = instrumentMatches(p, ins, purchase.via);
      if (!ok) rejected.push({ promoId: p.id, instrumentId: ins.id, code: "R_PAYMENT", reason: "medio de pago no coincide" });
      return ok;
    });
    const exclusives = fits.filter((p) => (p.stacking?.mode ?? "exclusive") === "exclusive");
    const additives = fits.filter((p) => p.stacking?.mode === "additive");

    let best: { combo: AppliedPromo[]; raw: number; warnings: Warning[] } = { combo: [], raw: -1, warnings: [] };
    for (const base of [null, ...exclusives]) {
      const chosen: Promo[] = base ? [base] : [];
      if (base && base.stacking?.scope !== "any") {
        for (const a of additives) {
          const req = a.stacking?.requires;
          if (req?.length && !(base && req.includes(base.id))) continue;
          const sw = a.stacking?.stacksWith;
          if (base && sw?.length && !(base.issuer.role && sw.includes(base.issuer.role))) continue;
          chosen.push(a);
        }
      }
      // Topes compartidos: lo que consume una promo del grupo achica a las siguientes.
      const spent = new Map<string, number>();
      let left = c.charged;
      const combo: AppliedPromo[] = [];
      const warnings: Warning[] = [];
      let raw = 0;
      for (const p of chosen) {
        const k = calc(p, c, groups, spent);
        if (k.raw > left) {
          k.raw = left;
          k.capped = true;
        }
        if (k.raw <= 0 && !p.benefits.some((b) => !isMoney(b))) continue;
        left -= k.raw;
        raw += k.raw;
        if (p.capGroup) spent.set(p.capGroup, (spent.get(p.capGroup) ?? 0) + k.raw);
        combo.push(applied(p, k));
        warnings.push(...k.warnings, ...(promoWarnings.get(p.id) ?? []));
      }
      if (raw > best.raw || (raw === best.raw && !best.combo.length && combo.length)) best = { combo, raw, warnings };
    }
    for (const a of additives) {
      if (!best.combo.some((x) => x.promoId === a.id))
        rejected.push({ promoId: a.id, instrumentId: ins.id, code: "R_ADDITIVE_NO_BASE", reason: "adicional sin promo base compatible" });
    }
    if (!best.combo.length) continue;

    const notes: string[] = [];
    for (const a of best.combo) {
      if (a.capped) notes.push(`${a.promoId}: llega al tope, el ahorro queda limitado.`);
      if (a.saving > 0 && a.delivery === "rebate")
        notes.push(`${a.promoId}: es reintegro, pagás el total y se acredita después${a.creditingMaxDays != null ? ` (hasta ${a.creditingMaxDays} días)` : ""}.`);
      // Varias entradas de cuotas son opciones: "3, 6 o 12 cuotas".
      const inst = a.otherBenefits.filter((b) => b.kind === "installments") as Extract<Benefit, { kind: "installments" }>[];
      if (inst.length) {
        const counts = [...new Set(inst.map((b) => b.count))].sort((x, y) => x - y);
        const list = counts.length > 1 ? `${counts.slice(0, -1).join(", ")} o ${counts.at(-1)}` : String(counts[0]);
        const cft = inst.every((b) => b.cftPercent === 0) ? " sin interés" : inst.length === 1 && inst[0].cftPercent != null ? ` (CFT ${inst[0].cftPercent}%)` : "";
        notes.push(`${a.promoId}: ${list} cuotas${cft}. No se suma al ahorro.`);
      }
      for (const b of a.otherBenefits) {
        if (b.kind === "free_shipping") notes.push(`${a.promoId}: envío gratis${b.maxAmount != null ? ` hasta ${fromCents(toCents(b.maxAmount))}` : ""}${b.region ? ` en ${b.region}` : ""}. No se suma al ahorro.`);
        if (b.kind === "points") notes.push(`${a.promoId}: ${b.points} puntos${b.program ? ` ${b.program}` : ""} cada ${fromCents(toCents(b.perAmount))}. No se suma al ahorro.`);
      }
    }
    const total = fromCents(best.raw);
    options.push({
      instrumentId: ins.id,
      instrumentLabel: ins.label ?? ins.id,
      promos: best.combo,
      totalSaving: total,
      netAmount: fromCents(c.charged - Math.round(best.raw)),
      effectiveRate: c.charged ? pct2((best.raw / c.charged) * 100) : 0,
      notes,
      warnings: best.warnings,
    });
  }

  // Desempate: más ahorro; luego descuento inmediato antes que reintegro.
  const immediate = (o: Option) => o.promos.every((p) => p.delivery === "immediate");
  options.sort((a, b) => b.totalSaving - a.totalSaving || Number(immediate(b)) - Number(immediate(a)));

  return {
    purchase: {
      merchant: purchase.merchant,
      amount: fromCents(gross),
      merchantDiscount: fromCents(merchantOff),
      charged: fromCents(c.charged),
      date,
      weekday: wd,
      currency: feeds[0]?.feed.currency ?? "ARS",
    },
    best: options[0] ?? null,
    options,
    rejected,
  };
}

/** Aviso mínimo que acompaña cada recomendación y que el cliente debe mostrar. */
export function noticeFor(r: Result, feeds: Feed[]): string {
  const ids = new Set(r.best?.promos.map((p) => p.promoId) ?? []);
  const when = feeds.filter((f) => f.promos.some((p) => ids.has(p.id))).map((f) => f.feed.updated.slice(0, 16).replace("T", " ")).sort().pop();
  return r.best
    ? `Cálculo orientativo con datos PDL${when ? ` actualizados el ${when}` : ""}. El beneficio está sujeto a las bases del emisor; en caso de diferencia, mandan las bases.`
    : "Ninguna promo cargada aplica a esta compra con los medios de pago indicados.";
}
