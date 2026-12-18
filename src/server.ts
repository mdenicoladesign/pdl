#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { evaluate, merchantMatches, todayInBuenosAires } from "./engine.js";
import { loadConfiguredFeeds, loadFeed, validateFeed } from "./feeds.js";
import type { Feed } from "./types.js";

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
  let feeds: Feed[] = await loadConfiguredFeeds();
  const server = new McpServer({ name: "promofeed", version: "0.1.0" });

  server.registerTool(
    "best_promo",
    {
      title: "Mejor promo para una compra",
      description:
        "Dada una compra (comercio, monto, fecha) y los medios de pago del usuario, devuelve la mejor opción y el ahorro neto contando topes, mínimos, días, vigencia y apilamiento. También lista las promos descartadas y por qué.",
      inputSchema: {
        merchant: z.string().describe("Comercio, ej. 'Día', 'Carrefour'"),
        amount: z.number().positive().describe("Monto de la compra en la moneda del feed (ARS)"),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD. Por defecto hoy en Buenos Aires"),
        category: z.string().optional(),
        channel: z.enum(["in_store", "online"]).optional(),
        instruments: z.array(instrument).min(1),
        segments: z.array(z.string()).optional().describe("Ej. ['jubilado']"),
        usedCap: z.record(z.string(), z.number()).optional().describe("Reintegro ya usado en el período, por id de promo"),
      },
    },
    async (args) => json(evaluate(feeds, args)),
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
      const out = feeds.flatMap((f) =>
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
      description: "Valida un feed PromoFeed v0.1 (JSON inline o URL/ruta) contra el JSON Schema y reglas semánticas.",
      inputSchema: { feed: z.string().describe("JSON del feed, o URL https / ruta local") },
    },
    async ({ feed }) => {
      const t = feed.trim();
      try {
        if (t.startsWith("{")) return json(await validateFeed(JSON.parse(t)));
        await loadFeed(t);
        return json({ valid: true, errors: [] });
      } catch (e) {
        return json({ valid: false, errors: [(e as Error).message] });
      }
    },
  );

  server.registerTool(
    "add_feed",
    {
      title: "Agregar feed",
      description: "Carga un feed adicional (URL https o ruta) para esta sesión.",
      inputSchema: { source: z.string() },
    },
    async ({ source }) => {
      const f = await loadFeed(source);
      feeds = [...feeds.filter((x) => x.feed.id !== f.feed.id), f];
      return json({ loaded: f.feed.id, promos: f.promos.length, totalFeeds: feeds.length });
    },
  );

  await server.connect(new StdioServerTransport());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
