import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate, noticeFor, promoAsOf } from "../src/engine.js";
import { FeedError, FeedRegistry, loadFeed, validateFeed } from "../src/feeds.js";
import { isPrivateAddress, normalizeFeedUrl, safeFetch, FetchError } from "../src/net.js";
import { checkOrigin, upgrade } from "../src/validate.js";
import type { Instrument } from "../src/types.js";

const E = await loadFeed(new URL("../examples/banco-ejemplo-v0.2.json", import.meta.url).pathname);
const VISA: Instrument = { id: "visa-ej", type: "credit_card", network: "visa", issuer: "Banco Ejemplo", wallets: ["Billetera Ejemplo"] };
const JUEVES = "2026-12-17";
const JUEVES_24 = "2026-12-24";
const ev = (p: Partial<Parameters<typeof evaluate>[1]>) => evaluate([E], { merchant: "Día", amount: "100000", date: JUEVES, instruments: [VISA], ...p });
const codes = (r: ReturnType<typeof ev>, id: string) => r.rejected.filter((x) => x.promoId === id).map((x) => x.code);
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

test("v0.2-1 benefits[] y caps[]: 20% cortado en el menor tope ($8.000) + adicional de billetera; las cuotas se informan, no se suman", () => {
  const r = ev({});
  assert.equal(r.best?.totalSaving, 10000);
  const dia = r.best!.promos.find((p) => p.promoId === "dia-jueves")!;
  assert.equal(dia.saving, 8000);
  assert.equal(dia.capped, true);
  assert.equal(dia.otherBenefits[0].kind, "installments");
  assert.ok(r.best!.notes.some((n) => /3 cuotas sin interés/.test(n)));
  assert.equal(r.best!.promos.find((p) => p.promoId === "billetera-extra-dia")?.saving, 2000);
});

test("v0.2-2 usedCap por promo y por capGroup; sin usedCap avisa que el ahorro puede ser menor", () => {
  const w = ev({}).best!.warnings.map((x) => x.code);
  assert.ok(w.includes("USED_CAP_UNKNOWN"));
  assert.ok(w.includes("QUOTA_LIMITED"));
  assert.equal(ev({ usedCap: { "dia-jueves": "12000", "super-mensual": "0" } }).best?.totalSaving, 5000);
  const g = ev({ usedCap: { "dia-jueves": "0", "super-mensual": "19000" } });
  assert.equal(g.best?.totalSaving, 3000);
  assert.ok(!g.best!.warnings.some((x) => x.code === "USED_CAP_UNKNOWN"));
});

test("v0.2-3 Tope compartido: dos promos del mismo capGroup en una compra no superan el grupo", () => {
  const f = clone(E);
  f.promos.find((p) => p.id === "billetera-extra-dia")!.capGroup = "super-mensual";
  const r = evaluate([f], { merchant: "Día", amount: "100000", date: JUEVES, instruments: [VISA], usedCap: { "dia-jueves": "0", "super-mensual": "9000" } });
  // Quedan $11.000 de grupo: Día usa 8.000, la billetera solo 2.000 de sus 2.000 (entra), total 10.000.
  assert.equal(r.best?.totalSaving, 10000);
  const r2 = evaluate([f], { merchant: "Día", amount: "100000", date: JUEVES, instruments: [VISA], usedCap: { "dia-jueves": "0", "super-mensual": "11000" } });
  // Quedan $9.000: Día 8.000 y la billetera solo 1.000.
  assert.equal(r2.best?.totalSaving, 9000);
});

test("v0.2-4 Orden de cálculo: base gross vs net y alcance merchant_offers", () => {
  assert.equal(ev({ merchant: "Carrefour", amount: "50000" }).best?.totalSaving, 7500);
  const off = ev({ merchant: "Carrefour", amount: "50000", merchantDiscount: "5000" });
  assert.equal(off.best, null);
  assert.deepEqual(codes(off, "carrefour-jueves"), ["R_MERCHANT_OFFER"]);
  const coto = ev({ merchant: "Coto", amount: "50000", merchantDiscount: "10000" });
  assert.equal(coto.purchase.charged, 40000);
  assert.equal(coto.best?.totalSaving, 4000);
});

test("v0.2-5 Fe de erratas: nunca rige hacia atrás", () => {
  const antes = ev({ merchant: "Coto", amount: "100000", date: JUEVES });
  assert.equal(antes.best?.totalSaving, 10000);
  assert.ok(antes.best!.warnings.some((w) => w.code === "ERRATA" && /rige el dato anterior/.test(w.message)));
  const despues = ev({ merchant: "Coto", amount: "100000", date: JUEVES_24 });
  assert.equal(despues.best?.totalSaving, 6000);
  assert.ok(despues.best!.warnings.some((w) => /baja de \$10.000 a \$6.000/.test(w.message)));
});

test("v0.2-6 Estado: una promo con cupo agotado se descarta", () => {
  const r = ev({ merchant: "Vea" });
  assert.equal(r.best, null);
  assert.deepEqual(codes(r, "vea-agotada"), ["R_NOT_ACTIVE"]);
});

test("v0.2-7 Puntos: aplican sin ahorro en plata", () => {
  const r = ev({ merchant: "Jumbo", amount: "10000" });
  assert.equal(r.best?.totalSaving, 0);
  assert.equal(r.best?.promos[0].otherBenefits[0].kind, "points");
});

test("v0.2-8 Montos decimales exactos y un solo redondeo al final (mitad hacia arriba)", () => {
  assert.equal(ev({ merchant: "Coto", amount: "10000.10" }).best?.totalSaving, 1000.01);
  assert.equal(ev({ merchant: "Coto", amount: "10000.05" }).best?.totalSaving, 1000.01);
  assert.equal(ev({ merchant: "Coto", amount: 10000.1 }).best?.totalSaving, 1000.01);
});

test("v0.2-9 Validador: códigos de error", async () => {
  const bad = clone(E) as any;
  bad.promos[2].errata[1].effectiveFrom = "2026-12-01T00:00:00-03:00";
  delete bad.promos[0].termsUrl;
  bad.promos[1].capGroup = "no-existe";
  bad.promos[4].id = bad.promos[3].id;
  const r = await validateFeed(bad);
  const c = r.errors.map((e) => e.code).sort();
  assert.deepEqual(c, ["ERR_DECLARED_WITHOUT_TERMS", "ERR_DUPLICATE_PROMO_ID", "ERR_ERRATA_RETROACTIVE", "ERR_UNKNOWN_CAPGROUP"]);
  const money = clone(E) as any;
  money.capGroups[0].amount = "20.000,50";
  assert.equal((await validateFeed(money)).errors[0].code, "ERR_SCHEMA");
  assert.equal((await validateFeed({ pdl: "9", feed: {}, promos: [] })).errors[0].code, "ERR_VERSION");
});

test("v0.2-10 Regla de origen por dominio", () => {
  assert.equal(checkOrigin(E, "https://banco.ejemplo/.well-known/pdl.json"), null);
  assert.equal(checkOrigin(E, "https://promos.banco.ejemplo/pdl.json"), null);
  assert.equal(checkOrigin(E, "https://banco.ejemplo.otro.com/pdl.json")?.code, "ERR_ORIGIN_MISMATCH");
  assert.equal(checkOrigin(E, "https://falsobanco.ejemplo/pdl.json")?.code, "ERR_ORIGIN_MISMATCH");
});

test("v0.2-11 Feeds v0.1 se aceptan y se convierten; lo declared pasa a derived", () => {
  const v01: any = { pdl: "0.1", feed: { id: "x", title: "x", publisher: { name: "x" }, updated: "2026-12-01T00:00:00Z", currency: "ARS" },
    promos: [{ id: "p", title: "p", issuer: { name: "x" }, validity: { from: "2026-12-01", to: "2026-12-31" }, paymentMethods: [{}],
      benefit: { kind: "fixed", value: 500 }, cap: { amount: 500, period: "transaction" }, provenance: { type: "declared" } }] };
  const f = upgrade(v01);
  assert.equal(f.pdl, "0.2");
  assert.deepEqual(f.promos[0].benefits[0], { kind: "fixed", amount: 500 });
  assert.equal(f.promos[0].provenance.type, "derived");
  assert.equal(evaluate([f], { merchant: "Cualquiera", amount: "1000", date: "2026-12-10", instruments: [VISA] }).best?.totalSaving, 500);
});

test("add_feed seguro: solo https público, sin rutas locales ni credenciales; descubre /.well-known/pdl.json", async () => {
  const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return (e as FetchError).detail.code; } };
  assert.equal(code(() => normalizeFeedUrl("http://banco.com/pdl.json")), "ERR_INSECURE_URL");
  assert.equal(code(() => normalizeFeedUrl("file:///etc/passwd")), "ERR_INSECURE_URL");
  assert.equal(code(() => normalizeFeedUrl("/etc/passwd")), "ERR_INSECURE_URL");
  assert.equal(code(() => normalizeFeedUrl("../secretos.json")), "ERR_INSECURE_URL");
  assert.equal(code(() => normalizeFeedUrl("https://u:p@banco.com/pdl.json")), "ERR_INSECURE_URL");
  assert.equal(code(() => normalizeFeedUrl("https://banco.com:8080/pdl.json")), "ERR_INSECURE_URL");
  assert.equal(normalizeFeedUrl("banco.com.ar").toString(), "https://banco.com.ar/.well-known/pdl.json");
  for (const ip of ["127.0.0.1", "10.0.0.5", "192.168.1.1", "172.20.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "::ffff:127.0.0.1"])
    assert.equal(isPrivateAddress(ip), true, ip);
  assert.equal(isPrivateAddress("200.45.1.1"), false);
  for (const u of ["https://127.0.0.1/pdl.json", "https://localhost/pdl.json", "https://[::1]/pdl.json"]) {
    await assert.rejects(safeFetch(u), (e: FetchError) => e.detail.code === "ERR_PRIVATE_ADDRESS", u);
  }
});

test("add_feed no pisa un feed con el mismo id que vino de otra fuente", () => {
  const reg = new FeedRegistry([E]);
  assert.throws(() => reg.add({ feed: E, source: "https://otro.ejemplo/pdl.json", warnings: [] }), (e: FeedError) => e.errors[0].code === "ERR_DUPLICATE_FEED_ID");
  const reg2 = new FeedRegistry();
  reg2.add({ feed: E, source: "https://banco.ejemplo/pdl.json", warnings: [] });
  assert.equal(reg2.add({ feed: E, source: "https://banco.ejemplo/pdl.json", warnings: [] }).refreshed, true);
});

test("El servidor acompaña cada recomendación con el aviso de que mandan las bases", () => {
  const r = ev({});
  assert.match(noticeFor(r, [E]), /mandan las bases/);
});

test("errata: una ruta hacia el prototipo no toca Object.prototype", () => {
  const p: any = JSON.parse(JSON.stringify(E.promos.find((x: any) => x.id === "coto-jueves")));
  p.errata = [{ type: "errata", published: "2026-12-30T00:00:00-03:00", effectiveFrom: "2026-12-31T00:00:00-03:00", reason: "x",
    fields: [{ path: "constructor.prototype.toString", previous: "pwned", current: "y" }, { path: "__proto__.polluted", previous: 1, current: 2 }] }];
  promoAsOf(p, Date.parse("2026-12-17T12:00:00-03:00"));
  assert.equal(typeof ({} as any).toString, "function");
  assert.equal(({} as any).polluted, undefined);
});

test("IPv6 con IPv4 embebida privada se rechaza", () => {
  for (const ip of ["::ffff:7f00:1", "::ffff:127.0.0.1", "::ffff:a9fe:a9fe", "::ffff:0a00:0001", "64:ff9b::7f00:1", "2002:7f00:1::"])
    assert.equal(isPrivateAddress(ip), true, ip);
  assert.equal(isPrivateAddress("::ffff:808:808"), false);
});

test("dos feeds configurados con el mismo id: error", () => {
  assert.throws(() => new FeedRegistry([E as any, E as any]), /ERR_DUPLICATE_FEED_ID/);
});

test("una adicional sola no se aplica sin promo base", () => {
  const feed: any = { pdl: "0.2", feed: { id: "t", title: "t", publisher: { name: "t", domain: "t.ejemplo" }, updated: "2026-12-01T00:00:00-03:00" },
    promos: [{ id: "solo-adicional", title: "x", issuer: { name: "B", role: "wallet" }, status: "active", validity: { from: "2026-12-01", to: "2026-12-31" },
      merchants: [{ name: "Dia" }], paymentMethods: [{ wallet: "MODO" }], benefits: [{ kind: "percent", value: 5 }],
      stacking: { mode: "additive" }, provenance: { type: "derived" } }] };
  const r = evaluate([feed], { merchant: "Dia", amount: "10000", date: "2026-12-17", instruments: [{ id: "i", type: "debit_card", wallets: ["MODO"] }] });
  assert.equal(r.best, null);
  assert.ok(r.rejected.some((x) => x.code === "R_ADDITIVE_NO_BASE"));
});

test("via: una promo solo QR no aplica pagando con NFC, y avisa si no se informa", () => {
  const feed: any = { pdl: "0.2", feed: { id: "t", title: "t", publisher: { name: "t", domain: "t.ejemplo" }, updated: "2026-12-01T00:00:00-03:00" },
    promos: [{ id: "qr", title: "x", issuer: { name: "B", role: "wallet" }, status: "active", validity: { from: "2026-12-01", to: "2026-12-31" },
      merchants: [{ name: "Dia" }], paymentMethods: [{ wallet: "MODO", via: "qr" }], benefits: [{ kind: "percent", value: 10 }], provenance: { type: "derived" } }] };
  const base = { merchant: "Dia", amount: "10000", date: "2026-12-17", instruments: [{ id: "i", type: "debit_card" as const, wallets: ["MODO"] }] };
  assert.equal(evaluate([feed], { ...base, via: "nfc" }).best, null);
  assert.equal(evaluate([feed], { ...base, via: "qr" }).best?.totalSaving, 1000);
  const r = evaluate([feed], base);
  assert.ok(r.best?.warnings.some((w) => w.code === "VIA_UNKNOWN"));
});

test("cuotas como opciones y envío gratis: se informan, no suman", async () => {
  const feed: any = { pdl: "0.2", feed: { id: "t", title: "t", publisher: { name: "t", domain: "t.ejemplo" }, updated: "2026-12-01T00:00:00-03:00", currency: "ARS" },
    promos: [{ id: "electro", title: "x", issuer: { name: "B", role: "bank" }, validity: { from: "2026-12-01", to: "2026-12-31" },
      merchants: [{ name: "Electro A" }], paymentMethods: [{ type: "credit_card" }],
      benefits: [{ kind: "installments", count: 12, cftPercent: 0 }, { kind: "installments", count: 3, cftPercent: 0 }, { kind: "installments", count: 6, cftPercent: 0 }, { kind: "free_shipping" }],
      provenance: { type: "derived" } }] };
  const v = await validateFeed(feed);
  assert.equal(v.valid, true, JSON.stringify(v.errors));
  const r = evaluate([feed], { merchant: "Electro A", amount: "100000", date: "2026-12-17", instruments: [{ id: "c", type: "credit_card" }] });
  assert.equal(r.best?.totalSaving, 0);
  assert.ok(r.best?.notes.some((n) => n.includes("3, 6 o 12 cuotas sin interés")));
  assert.ok(r.best?.notes.some((n) => n.includes("envío gratis")));
});

test("pausa como modificación de status: rige desde la fecha, no hacia atrás", async () => {
  const feed: any = clone(E);
  const p = feed.promos.find((x: any) => x.id === "dia-jueves");
  p.status = "paused";
  p.errata = [...(p.errata || []), { type: "modification", published: "2026-12-20T10:00:00-03:00", effectiveFrom: "2026-12-20T10:00:00-03:00", ref: "chg-0001",
    reason: "Se agotó el stock", fields: [{ path: "status", previous: "active", current: "paused" }] }];
  const v = await validateFeed(feed);
  assert.equal(v.valid, true, JSON.stringify(v.errors));
  const before = evaluate([feed], { merchant: "Día", amount: "100000", date: JUEVES, instruments: [VISA] });
  assert.ok(before.best?.promos.some((x) => x.promoId === "dia-jueves"));
  const after = evaluate([feed], { merchant: "Día", amount: "100000", date: JUEVES_24, instruments: [VISA] });
  assert.ok(after.rejected.some((x) => x.promoId === "dia-jueves" && x.code === "R_NOT_ACTIVE"));
});

test("región: se descarta fuera de la zona y se evalúa sin ubicación", async () => {
  const feed: any = clone(E);
  const p = feed.promos.find((x: any) => x.id === "dia-jueves");
  p.region = { country: "AR", subdivisions: ["AR-B"] };
  const v = await validateFeed(feed);
  assert.equal(v.valid, true, JSON.stringify(v.errors));
  const fuera = evaluate([feed], { merchant: "Día", amount: "100000", date: JUEVES, instruments: [VISA], location: { country: "AR", subdivision: "AR-X" } });
  assert.ok(fuera.rejected.some((x) => x.promoId === "dia-jueves" && x.code === "R_REGION"));
  const dentro = evaluate([feed], { merchant: "Día", amount: "100000", date: JUEVES, instruments: [VISA], location: { country: "AR", subdivision: "ar-b" } });
  assert.ok(dentro.best?.promos.some((x) => x.promoId === "dia-jueves"));
  const sin = evaluate([feed], { merchant: "Día", amount: "100000", date: JUEVES, instruments: [VISA] });
  assert.ok(sin.best?.promos.some((x) => x.promoId === "dia-jueves"));
});
