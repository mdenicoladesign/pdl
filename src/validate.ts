/**
 * Validación pura (sin Node): sirve igual para el servidor, la CLI y el navegador.
 * Cada error lleva un código estable para la suite de conformidad.
 */
import type { Feed, FeedV01, Promo } from "./types.js";

export type ErrorCode =
  | "ERR_NOT_JSON"
  | "ERR_VERSION"
  | "ERR_SCHEMA"
  | "ERR_DUPLICATE_PROMO_ID"
  | "ERR_VALIDITY_RANGE"
  | "ERR_REQUIRES_NOT_ADDITIVE"
  | "ERR_UNKNOWN_CAPGROUP"
  | "ERR_DECLARED_WITHOUT_TERMS"
  | "ERR_ERRATA_RETROACTIVE"
  | "ERR_ORIGIN_MISMATCH"
  | "ERR_INSECURE_URL"
  | "ERR_PRIVATE_ADDRESS"
  | "ERR_FETCH_FAILED"
  | "ERR_FETCH_TIMEOUT"
  | "ERR_FEED_TOO_LARGE"
  | "ERR_DUPLICATE_FEED_ID";

export interface ValidationError {
  code: ErrorCode;
  path: string;
  message: string;
}
export interface ValidationResult {
  valid: boolean;
  version?: "0.1" | "0.2";
  errors: ValidationError[];
  warnings: string[];
}

type SchemaFn = ((d: unknown) => boolean) & { errors?: { instancePath?: string; message?: string; params?: unknown }[] | null };

export const err = (code: ErrorCode, path: string, message: string): ValidationError => ({ code, path, message });

/** Valida un documento contra el schema de su versión y las reglas que JSON Schema no cubre. */
export function validateWith(schemas: { "0.1": SchemaFn; "0.2": SchemaFn }, data: any): ValidationResult {
  const version = data?.pdl;
  if (version !== "0.1" && version !== "0.2")
    return { valid: false, errors: [err("ERR_VERSION", "/pdl", `versión no soportada: ${JSON.stringify(version)}`)], warnings: [] };
  const v = schemas[version as "0.1" | "0.2"];
  if (!v(data)) {
    const errors = (v.errors ?? []).map((e) => err("ERR_SCHEMA", e.instancePath || "/", `${e.message}${e.params ? " " + JSON.stringify(e.params) : ""}`));
    return { valid: false, version, errors, warnings: [] };
  }
  const errors: ValidationError[] = [];
  const warnings: string[] = [];
  if (version === "0.1") warnings.push("Feed v0.1: sin dominio del publicador. Las promos 'declared' se tratan como 'derived'.");
  const groups = new Set((data.capGroups ?? []).map((g: { id: string }) => g.id));
  const ids = new Set<string>();
  data.promos.forEach((p: any, i: number) => {
    const at = `/promos/${i}`;
    if (ids.has(p.id)) errors.push(err("ERR_DUPLICATE_PROMO_ID", `${at}/id`, `id duplicado: ${p.id}`));
    ids.add(p.id);
    if (p.validity.from > p.validity.to) errors.push(err("ERR_VALIDITY_RANGE", `${at}/validity`, "from es posterior a to"));
    if (p.stacking?.requires?.length && p.stacking.mode !== "additive")
      errors.push(err("ERR_REQUIRES_NOT_ADDITIVE", `${at}/stacking`, "requires solo tiene sentido con mode 'additive'"));
    if (version === "0.2") {
      if (p.capGroup && !groups.has(p.capGroup)) errors.push(err("ERR_UNKNOWN_CAPGROUP", `${at}/capGroup`, `no existe el capGroup '${p.capGroup}'`));
      if (p.provenance.type === "declared" && !p.termsUrl)
        errors.push(err("ERR_DECLARED_WITHOUT_TERMS", `${at}/termsUrl`, "una promo 'declared' debe enlazar sus bases oficiales"));
      (p.errata ?? []).forEach((e: any, j: number) => {
        if (Date.parse(e.effectiveFrom) < Date.parse(e.published))
          errors.push(err("ERR_ERRATA_RETROACTIVE", `${at}/errata/${j}`, "effectiveFrom es anterior a published: una corrección nunca rige hacia atrás"));
      });
    }
  });
  return { valid: errors.length === 0, version, errors, warnings };
}

/** Convierte un feed v0.1 válido al modelo v0.2. Lo 'declared' pasa a 'derived': v0.1 no prueba el origen. */
export function upgrade(data: Feed | FeedV01): Feed {
  if (data.pdl === "0.2") return data;
  const promos: Promo[] = data.promos.map(({ benefit, cap, ...p }) => ({
    ...p,
    benefits: [
      benefit.kind === "fixed"
        ? { kind: "fixed" as const, amount: benefit.value, ...(benefit.delivery ? { delivery: benefit.delivery } : {}) }
        : { kind: "percent" as const, value: benefit.value, ...(benefit.delivery ? { delivery: benefit.delivery } : {}) },
    ],
    ...(cap ? { caps: [cap] } : {}),
    provenance:
      p.provenance.type === "declared"
        ? { ...p.provenance, type: "derived", note: [p.provenance.note, "Declarada en un feed v0.1 sin dominio verificable."].filter(Boolean).join(" ") }
        : p.provenance,
  }));
  return { pdl: "0.2", feed: { ...data.feed, publisher: { ...data.feed.publisher, domain: "" } }, promos };
}

/** Regla de origen: la URL desde la que se leyó el feed debe ser el dominio del publicador o un subdominio. */
export function checkOrigin(feed: Feed, sourceUrl: string): ValidationError | null {
  const domain = feed.feed.publisher.domain;
  if (!domain) return null; // v0.1: sin dominio, ya degradado a derived
  let host: string;
  try {
    host = new URL(sourceUrl).hostname.toLowerCase();
  } catch {
    return err("ERR_ORIGIN_MISMATCH", "/feed/publisher/domain", `URL de origen inválida: ${sourceUrl}`);
  }
  if (host === domain || host.endsWith("." + domain)) return null;
  return err("ERR_ORIGIN_MISMATCH", "/feed/publisher/domain", `el feed dice ser de ${domain} pero se leyó desde ${host}`);
}
