import { readFile, readdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormatsMod from "ajv-formats";
import type { Feed } from "./types.js";

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(here, "..");
export const SCHEMA_PATH = join(ROOT, "schema", "promofeed-0.1.schema.json");
export const EXAMPLE_FEEDS_DIR = join(ROOT, "feeds");

const addFormats = (addFormatsMod as unknown as { default?: typeof addFormatsMod }).default ?? addFormatsMod;
let validator: ReturnType<Ajv2020["compile"]> | null = null;

async function getValidator() {
  if (validator) return validator;
  const schema = JSON.parse(await readFile(SCHEMA_PATH, "utf8"));
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  (addFormats as unknown as (a: Ajv2020) => void)(ajv);
  validator = ajv.compile(schema);
  return validator;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export async function validateFeed(data: unknown): Promise<ValidationResult> {
  const v = await getValidator();
  const errors: string[] = [];
  if (!v(data)) {
    for (const e of v.errors ?? []) errors.push(`${e.instancePath || "/"} ${e.message}${e.params ? " " + JSON.stringify(e.params) : ""}`);
  } else {
    // Reglas semánticas que JSON Schema no cubre.
    const feed = data as Feed;
    const ids = new Set<string>();
    for (const p of feed.promos) {
      if (ids.has(p.id)) errors.push(`/promos id duplicado: ${p.id}`);
      ids.add(p.id);
      if (p.validity.from > p.validity.to) errors.push(`/promos/${p.id} validity.from es posterior a validity.to`);
      if (p.benefit.kind === "percent" && p.benefit.value > 100) errors.push(`/promos/${p.id} porcentaje mayor a 100`);
      if (p.stacking?.requires?.length && p.stacking.mode !== "additive")
        errors.push(`/promos/${p.id} stacking.requires solo tiene sentido con mode "additive"`);
    }
  }
  return { valid: errors.length === 0, errors };
}

/** Carga un feed desde ruta local o URL https y lo valida. */
export async function loadFeed(src: string): Promise<Feed> {
  const text = /^https?:\/\//.test(src) ? await (await fetch(src)).text() : await readFile(src, "utf8");
  const data = JSON.parse(text);
  const r = await validateFeed(data);
  if (!r.valid) throw new Error(`Feed inválido (${src}):\n- ${r.errors.join("\n- ")}`);
  return data as Feed;
}

export async function loadExampleFeeds(): Promise<Feed[]> {
  const files = (await readdir(EXAMPLE_FEEDS_DIR)).filter((f) => f.endsWith(".json")).sort();
  return Promise.all(files.map((f) => loadFeed(join(EXAMPLE_FEEDS_DIR, f))));
}

/** Fuentes: variable PROMOFEED_FEEDS (rutas o URLs separadas por coma) o los feeds de ejemplo. */
export async function loadConfiguredFeeds(): Promise<Feed[]> {
  const env = process.env.PROMOFEED_FEEDS?.split(",").map((s) => s.trim()).filter(Boolean);
  if (!env?.length) return loadExampleFeeds();
  return Promise.all(env.map(loadFeed));
}
