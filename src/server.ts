#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { evaluate, merchantMatches, noticeFor, todayInBuenosAires } from "./engine.js";
import { FeedError, FeedRegistry, fetchFeed, loadConfiguredFeeds, validateFeed } from "./feeds.js";

const instrument = z.object({
  id: z.string().describe("Identificador corto, ej. 'visa-columbia'"),
  type: z.enum(["account_money", "debit_card", "credit_card", "prepaid_card"]),
  network: z.string().optional().describe("visa, mastercard, amex, cabal, naranja"),
  issuer: z.string().optional().describe("Banco emisor, ej. 'Banco Columbia'"),
  wallets: z.array(z.string()).optional().describe("Billeteras donde está cargado, ej. ['MODO', 'Cuenta DNI']"),
  label: z.string().optional(),
});

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });

async function main() {
  const reg = new FeedRegistry(await loadConfiguredFeeds());
  const server = new McpServer({ name: "pdl", version: "0.2.0" });

  server.registerTool(
    "best_promo",
    {
      title: "Mejor promo para una compra",
      description:
        "Dada una compra (comercio, monto, fecha) y los medios de pago del usuario, devuelve la mejor opción y el ahorro neto contando topes, mínimos, días, vigencia y apilamiento. También lista las promos descartadas y por qué.",
      inputSchema: {
        merchant: z.string().describe("Comercio, ej. 'Día', 'Carrefour'"),
        amount: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).describe("Precio de lista en la moneda del feed (ARS). Mejor como texto decimal: \"60000.00\""),
        merchantDiscount: z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).optional().describe("Descuento inmediato propio del comercio (2x1, oferta), que se aplica antes que el del banco"),
        merchantId: z.string().optional().describe("Id estable del comercio (CUIT o id de directorio), si se conoce"),
        time: z.string().regex(/^\d{2}:\d{2}$/).optional().describe("HH:MM, para aplicar correcciones (erratas) vigentes a esa hora"),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD. Por defecto hoy en Buenos Aires"),
        category: z.string().optional(),
        channel: z.enum(["in_store", "online"]).optional(),
        via: z.enum(["nfc", "qr", "card_present", "online"]).optional().describe("Cómo se paga, si la promo lo exige"),
        instruments: z.array(instrument).min(1),
        segments: z.array(z.string()).optional().describe("Ej. ['jubilado']"),
        location: z.object({ country: z.string().regex(/^[A-Z]{2}$/).optional(), subdivision: z.string().optional().describe("ISO 3166-2, ej. AR-B") }).optional().describe("Dónde compra el usuario, para promos regionales"),
        usedCap: z.record(z.string(), z.union([z.number(), z.string()])).optional().describe("Beneficio ya usado en el período, por id de promo o de capGroup. Si falta, el resultado avisa que el ahorro puede ser menor"),
      },
    },
    async (args) => {
      const r = evaluate(reg.feeds, args);
      return json({ ...r, notice: noticeFor(r, reg.feeds) });
    },
  );

  server.registerTool(
    "list_promos",
    {
      title: "Listar promos",
      description: "Lista promos cargadas, opcionalmente filtradas por comercio y vigentes en una fecha.",
      inputSchema: {
        merchant: z.string().optional(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      },
    },
    async ({ merchant, date }) => {
      const d = date ?? todayInBuenosAires();
      const out = reg.feeds.flatMap((f) =>
        f.promos
          .filter((p) => p.validity.from <= d && d <= p.validity.to)
          .filter((p) => !merchant || merchantMatches(p, merchant))
          .map((p) => ({ feed: f.feed.id, ...p })),
      );
      return json({ date: d, count: out.length, promos: out });
    },
  );

  server.registerTool(
    "validate_feed",
    {
      title: "Validar feed",
      description: "Valida un feed PDL v0.1 o v0.2 (JSON inline o URL https) contra el JSON Schema y las reglas semánticas. Devuelve errores con código (ERR_*).",
      inputSchema: { feed: z.string().describe("JSON del feed, o URL https") },
    },
    async ({ feed }) => {
      const t = feed.trim();
      try {
        if (t.startsWith("{")) return json(await validateFeed(JSON.parse(t)));
        const l = await fetchFeed(t);
        return json({ valid: true, url: l.source, errors: [], warnings: l.warnings });
      } catch (e) {
        if (e instanceof FeedError) return json({ valid: false, errors: e.errors });
        return json({ valid: false, errors: [{ code: "ERR_NOT_JSON", path: "/", message: (e as Error).message }] });
      }
    },
  );

  server.registerTool(
    "add_feed",
    {
      title: "Agregar feed",
      description:
        "Lee un feed PDL desde una URL https pública (o un dominio: se busca /.well-known/pdl.json) y lo suma a esta sesión. Rechaza http, rutas locales, direcciones privadas, archivos de más de 2 MB, respuestas lentas (10 s) y feeds cuyo dominio declarado no coincide con la URL. No reemplaza un feed con el mismo id que vino de otra fuente.",
      inputSchema: { source: z.string().describe("URL https o dominio, ej. 'banco.com.ar'") },
    },
    async ({ source }) => {
      try {
        const l = await fetchFeed(source);
        const { refreshed } = reg.add(l);
        return json({ loaded: l.feed.feed.id, url: l.source, refreshed, promos: l.feed.promos.length, totalFeeds: reg.feeds.length, warnings: l.warnings });
      } catch (e) {
        if (e instanceof FeedError) return json({ loaded: false, errors: e.errors });
        throw e;
      }
    },
  );

  await server.connect(new StdioServerTransport());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
