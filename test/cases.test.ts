import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../src/engine.js";
import { loadExampleFeeds, validateFeed } from "../src/feeds.js";
import type { Instrument } from "../src/types.js";

const feeds = await loadExampleFeeds();

const COLUMBIA: Instrument = { id: "visa-columbia", type: "credit_card", network: "visa", issuer: "Banco Columbia" };
const CUENTA_DNI: Instrument = { id: "cuenta-dni", type: "account_money", issuer: "Banco Provincia", wallets: ["Cuenta DNI"] };
const MODO_DEBITO: Instrument = { id: "debito-galicia-modo", type: "debit_card", network: "visa", issuer: "Banco Galicia", wallets: ["MODO"] };
const MERCADO_PAGO: Instrument = { id: "mp", type: "account_money", wallets: ["Mercado Pago"] };

const LUNES = "2026-12-14";
const MIERCOLES = "2026-12-16";
const VIERNES = "2026-12-18";

const reasonFor = (r: ReturnType<typeof evaluate>, id: string) => r.rejected.filter((x) => x.promoId === id).map((x) => x.reason).join(" | ");

test("1. Tope: 20% Columbia limitado a $10.000 por compra le gana igual al 10% de Cuenta DNI", () => {
  const r = evaluate(feeds, { merchant: "Día", amount: 80000, date: LUNES, instruments: [COLUMBIA, CUENTA_DNI] });
  assert.equal(r.best?.instrumentId, "visa-columbia");
  assert.equal(r.best?.totalSaving, 10000);
  assert.equal(r.best?.netAmount, 70000);
  assert.equal(r.best?.promos[0].capped, true);
  assert.equal(r.options[1].instrumentId, "cuenta-dni");
  assert.equal(r.options[1].totalSaving, 8000);
});

test("1b. Tope por compra no se acumula: uso previo informado no reduce el tope de Columbia", () => {
  const r = evaluate(feeds, {
    merchant: "Supermercados Día", amount: 80000, date: LUNES, instruments: [COLUMBIA, CUENTA_DNI],
    usedCap: { "columbia-dia-lunes-viernes": 10000 },
  });
  assert.equal(r.best?.instrumentId, "visa-columbia");
  assert.equal(r.best?.totalSaving, 10000);
});

test("2. Mínimo: MODO exige $35.000; con $30.000 no aplica, con $50.000 sí", () => {
  const low = evaluate(feeds, { merchant: "Día", amount: 30000, date: VIERNES, instruments: [MODO_DEBITO] });
  assert.equal(low.best, null);
  assert.match(reasonFor(low, "modo-dia-finde-2026-12"), /mínimo/);

  const ok = evaluate(feeds, { merchant: "Día", amount: 50000, date: VIERNES, instruments: [MODO_DEBITO] });
  assert.equal(ok.best?.totalSaving, 10000);
  assert.equal(ok.best?.netAmount, 40000);
});

test("3. Dos medios de pago: MODO gana por tope más alto; si el tope mensual ya está casi usado, gana Columbia", () => {
  const a = evaluate(feeds, { merchant: "Día", amount: 60000, date: VIERNES, instruments: [COLUMBIA, MODO_DEBITO] });
  assert.equal(a.best?.instrumentId, "debito-galicia-modo");
  assert.equal(a.best?.totalSaving, 12000);
  assert.equal(a.options.find((o) => o.instrumentId === "visa-columbia")?.totalSaving, 10000);

  const b = evaluate(feeds, {
    merchant: "Día", amount: 60000, date: VIERNES, instruments: [COLUMBIA, MODO_DEBITO],
    usedCap: { "modo-dia-finde-2026-12": 15000 },
  });
  assert.equal(b.best?.instrumentId, "visa-columbia");
  assert.equal(b.best?.totalSaving, 10000);
});

test("4. Apilamiento: jubilado suma 5% adicional sobre Cuenta DNI en Carrefour, con su propio tope", () => {
  const sin = evaluate(feeds, { merchant: "Carrefour Market", amount: 50000, date: MIERCOLES, instruments: [CUENTA_DNI] });
  assert.equal(sin.best?.totalSaving, 5000);
  assert.match(reasonFor(sin, "cuentadni-jubilados-adicional-2026-12"), /segmento/);

  const con = evaluate(feeds, { merchant: "Carrefour Market", amount: 50000, date: MIERCOLES, instruments: [CUENTA_DNI], segments: ["jubilado"] });
  assert.deepEqual(con.best?.promos.map((p) => p.promoId), ["cuentadni-carrefour-miercoles-2026-12", "cuentadni-jubilados-adicional-2026-12"]);
  assert.equal(con.best?.totalSaving, 7500);

  const grande = evaluate(feeds, { merchant: "Carrefour", amount: 120000, date: MIERCOLES, instruments: [CUENTA_DNI], segments: ["jubilado"] });
  assert.equal(grande.best?.totalSaving, 17000); // 12.000 + tope 5.000
});

test("4b. El adicional no aplica solo: Día miércoles con Cuenta DNI no tiene promo base", () => {
  const r = evaluate(feeds, { merchant: "Día", amount: 50000, date: MIERCOLES, instruments: [CUENTA_DNI], segments: ["jubilado"] });
  assert.equal(r.best, null);
  assert.match(reasonFor(r, "cuentadni-jubilados-adicional-2026-12"), /base/);
});

test("5. Promo vencida: Columbia vence el 31/03/2027; un lunes de abril no aplica", () => {
  const r = evaluate(feeds, { merchant: "Día", amount: 40000, date: "2027-04-05", instruments: [COLUMBIA, CUENTA_DNI] });
  assert.equal(r.best, null);
  assert.match(reasonFor(r, "columbia-dia-lunes-viernes"), /vencida/);
  assert.match(reasonFor(r, "cuentadni-dia-lunes-2026-12"), /vencida/);
});

test("6. Día de la semana: Cuenta DNI en Día solo los lunes; el miércoles gana Mercado Pago", () => {
  const r = evaluate(feeds, { merchant: "Día", amount: 25000, date: MIERCOLES, instruments: [CUENTA_DNI, MERCADO_PAGO] });
  assert.equal(r.best?.instrumentId, "mp");
  assert.equal(r.best?.totalSaving, 2500);
  assert.match(reasonFor(r, "cuentadni-dia-lunes-2026-12"), /día/);
});

test("7. Validador: detecta feed mal formado", async () => {
  const bad = { promofeed: "0.1", feed: { id: "x", title: "x", publisher: { name: "x" }, updated: "ayer", currency: "pesos" }, promos: [{ id: "p" }] };
  const r = await validateFeed(bad);
  assert.equal(r.valid, false);
  assert.ok(r.errors.length >= 3);
});
