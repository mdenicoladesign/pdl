import { readFile, readdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormatsMod from "ajv-formats";
import type { Feed } from "./types.js";
import { checkOrigin, err, upgrade, validateWith, type ValidationError, type ValidationResult } from "./validate.js";
import { FetchError, MEDIA_TYPES, safeFetch } from "./net.js";

export type { ValidationResult } from "./validate.js";

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(here, "..");
export const SCHEMA_PATHS = { "0.1": join(ROOT, "schema", "pdl-0.1.schema.json"), "0.2": join(ROOT, "schema", "pdl-0.2.schema.json") };
export const EXAMPLE_FEEDS_DIR = join(ROOT, "feeds");

const addFormats = (addFormatsMod as unknown as { default?: typeof addFormatsMod }).default ?? addFormatsMod;
let schemas: Parameters<typeof validateWith>[0] | null = null;

async function getSchemas() {
  if (schemas) return schemas;
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  (addFormats as unknown as (a: Ajv2020) => void)(ajv);
  const [a, b] = await Promise.all([readFile(SCHEMA_PATHS["0.1"], "utf8"), readFile(SCHEMA_PATHS["0.2"], "utf8")]);
  schemas = { "0.1": ajv.compile(JSON.parse(a)), "0.2": ajv.compile(JSON.parse(b)) };
  return schemas;
}

export async function validateFeed(data: unknown): Promise<ValidationResult> {
  return validateWith(await getSchemas(), data);
}

export class FeedError extends Error {
  constructor(public source: string, public errors: ValidationError[]) {
    super(`Feed inválido (${source}):\n- ${errors.map((e) => `${e.code} ${e.path} ${e.message}`).join("\n- ")}`);
  }
}

export interface Loaded {
  feed: Feed;
  source: string;
  warnings: string[];
}

async function parseAndCheck(text: string, source: string, originUrl?: string): Promise<Loaded> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new FeedError(source, [err("ERR_NOT_JSON", "/", "no es JSON válido")]);
  }
  const r = await validateFeed(data);
  if (!r.valid) throw new FeedError(source, r.errors);
  const feed = upgrade(data as Feed);
  if (originUrl) {
    const o = checkOrigin(feed, originUrl);
    if (o) throw new FeedError(source, [o]);
  }
  return { feed, source, warnings: r.warnings };
}

/** Lectura remota segura (https público, tamaño y tiempo acotados, regla de origen). */
export async function fetchFeed(url: string): Promise<Loaded> {
  try {
    const r = await safeFetch(url);
    const loaded = await parseAndCheck(r.body, r.url, r.url);
    const type = r.contentType.split(";")[0].trim().toLowerCase();
    if (type && !MEDIA_TYPES.includes(type)) loaded.warnings.push(`Content-Type '${type}': debería ser application/pdl+json`);
    return loaded;
  } catch (e) {
    if (e instanceof FetchError) throw new FeedError(url, [e.detail]);
    throw e;
  }
}

/** Para el operador (CLI, PDL_FEEDS, tests): acepta rutas locales además de URLs. No usar con entradas de un agente. */
export async function loadFeed(src: string): Promise<Feed> {
  if (/^https:\/\//i.test(src)) return (await fetchFeed(src)).feed;
  return (await parseAndCheck(await readFile(src, "utf8"), src)).feed;
}

export async function loadExampleFeeds(): Promise<Feed[]> {
  const files = (await readdir(EXAMPLE_FEEDS_DIR)).filter((f) => f.endsWith(".json")).sort();
  return Promise.all(files.map((f) => loadFeed(join(EXAMPLE_FEEDS_DIR, f))));
}

/** Fuentes: variable PDL_FEEDS (rutas o URLs separadas por coma) o los feeds de ejemplo. */
export async function loadConfiguredFeeds(): Promise<Feed[]> {
  const env = process.env.PDL_FEEDS?.split(",").map((s) => s.trim()).filter(Boolean);
  if (!env?.length) return loadExampleFeeds();
  return Promise.all(env.map(loadFeed));
}

/** Feeds cargados en una sesión. Un id ya cargado desde otra fuente no se pisa (ERR_DUPLICATE_FEED_ID). */
export class FeedRegistry {
  private items = new Map<string, { feed: Feed; source: string }>();
  constructor(initial: Feed[] = [], source = "config") {
    for (const f of initial) {
      if (this.items.has(f.feed.id))
        throw new FeedError(source, [err("ERR_DUPLICATE_FEED_ID", "/feed/id", `dos feeds configurados declaran el mismo id '${f.feed.id}'`)]);
      this.items.set(f.feed.id, { feed: f, source });
    }
  }
  get feeds(): Feed[] {
    return [...this.items.values()].map((x) => x.feed);
  }
  add(l: Loaded): { refreshed: boolean } {
    const id = l.feed.feed.id;
    const prev = this.items.get(id);
    if (prev && prev.source !== l.source)
      throw new FeedError(l.source, [err("ERR_DUPLICATE_FEED_ID", "/feed/id", `ya hay un feed '${id}' cargado desde ${prev.source}; no se reemplaza con uno de ${l.source}`)]);
    this.items.set(id, { feed: l.feed, source: l.source });
    return { refreshed: !!prev };
  }
}
