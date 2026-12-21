/**
 * Lectura segura de feeds remotos (para add_feed y lectores en general):
 * solo https, sin direcciones privadas ni locales (también tras resolver DNS y en cada redirección),
 * tiempo máximo y tamaño máximo. Descubre /.well-known/pdl.json si se pasa solo un dominio.
 */
import https from "node:https";
import { lookup } from "node:dns";
import { isIP } from "node:net";
import { err, type ValidationError } from "./validate.js";

export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_FEED_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
export const MEDIA_TYPES = ["application/pdl+json", "application/json"];

export class FetchError extends Error {
  constructor(public detail: ValidationError) {
    super(`${detail.code}: ${detail.message}`);
  }
}

/** true si la IP es loopback, privada, link-local, CGNAT, multicast o reservada. */
export function isPrivateAddress(ip: string): boolean {
  ip = ip.toLowerCase();
  // IPv4 embebida en IPv6 (::ffff:a.b.c.d, ::ffff:7f00:1, ::a.b.c.d, 64:ff9b::, 2002::): se evalúa la IPv4.
  const m = ip.match(/^(?:::ffff:|::ffff:0:|64:ff9b::|::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (m) {
    const hi = parseInt(m[1], 16), lo = parseInt(m[2], 16);
    ip = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  } else {
    const d = ip.match(/^(?:::ffff:|::ffff:0:|64:ff9b::|::)(\d+\.\d+\.\d+\.\d+)$/);
    if (d) ip = d[1];
  }
  if (ip.startsWith("2002:")) return true; // 6to4: puede apuntar a cualquier IPv4
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const x = ip.toLowerCase();
  return x === "::" || x === "::1" || x.startsWith("fc") || x.startsWith("fd") || x.startsWith("fe8") || x.startsWith("fe9") ||
    x.startsWith("fea") || x.startsWith("feb") || x.startsWith("ff");
}

/** Normaliza lo que escribe una persona: dominio suelto -> https://dominio/.well-known/pdl.json */
export function normalizeFeedUrl(input: string): URL {
  const s = input.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^https:\/\//i.test(s))
    throw new FetchError(err("ERR_INSECURE_URL", "/source", `solo se aceptan URLs https (recibido: ${s.split(":")[0]}:)`));
  if (s.startsWith("/") || s.startsWith(".") || s.includes("\\"))
    throw new FetchError(err("ERR_INSECURE_URL", "/source", "no se aceptan rutas locales"));
  const u = new URL(/^https:\/\//i.test(s) ? s : `https://${s}`);
  if (u.username || u.password) throw new FetchError(err("ERR_INSECURE_URL", "/source", "la URL no puede llevar usuario ni contraseña"));
  if (u.port && u.port !== "443") throw new FetchError(err("ERR_INSECURE_URL", "/source", "solo el puerto 443"));
  if (u.pathname === "/" || u.pathname === "") u.pathname = "/.well-known/pdl.json";
  return u;
}

function safeLookup(hostname: string, options: any, cb: any) {
  lookup(hostname, { all: true }, (e, addrs) => {
    if (e) return cb(e);
    const list = addrs as { address: string; family: number }[];
    const bad = list.find((a) => isPrivateAddress(a.address));
    if (bad || !list.length) return cb(Object.assign(new Error(`dirección no pública: ${bad?.address ?? "ninguna"}`), { code: "PDL_PRIVATE" }));
    // Se conecta a la misma IP que se validó (evita cambiar de IP entre chequeo y conexión).
    if (options?.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

function getOnce(u: URL, deadline: number): Promise<{ status: number; location?: string; type: string; body: string }> {
  return new Promise((resolve, reject) => {
    if (isIP(u.hostname.replace(/^\[|\]$/g, "")) && isPrivateAddress(u.hostname.replace(/^\[|\]$/g, "")))
      return reject(new FetchError(err("ERR_PRIVATE_ADDRESS", "/source", `dirección no pública: ${u.hostname}`)));
    const left = deadline - Date.now();
    if (left <= 0) return reject(new FetchError(err("ERR_FETCH_TIMEOUT", "/source", "tiempo agotado")));
    const req = https.get(u, { lookup: safeLookup as any, timeout: left, headers: { accept: "application/pdl+json, application/json;q=0.9", "user-agent": "pdl-reference-reader/0.2" } }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        res.resume();
        return resolve({ status, location: res.headers.location, type: "", body: "" });
      }
      const declared = Number(res.headers["content-length"] ?? 0);
      if (declared > MAX_FEED_BYTES) {
        req.destroy();
        return reject(new FetchError(err("ERR_FEED_TOO_LARGE", "/source", `el feed pesa ${declared} bytes (máximo ${MAX_FEED_BYTES})`)));
      }
      let size = 0;
      const chunks: Buffer[] = [];
      res.on("data", (ch: Buffer) => {
        size += ch.length;
        if (size > MAX_FEED_BYTES) {
          req.destroy();
          reject(new FetchError(err("ERR_FEED_TOO_LARGE", "/source", `el feed supera ${MAX_FEED_BYTES} bytes`)));
        } else chunks.push(ch);
      });
      res.on("end", () => resolve({ status, type: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("timeout", () => {
      req.destroy();
      reject(new FetchError(err("ERR_FETCH_TIMEOUT", "/source", `sin respuesta en ${FETCH_TIMEOUT_MS / 1000} s`)));
    });
    req.on("error", (e: any) => {
      if (e instanceof FetchError) return reject(e);
      if (e?.code === "PDL_PRIVATE") return reject(new FetchError(err("ERR_PRIVATE_ADDRESS", "/source", e.message)));
      reject(new FetchError(err("ERR_FETCH_FAILED", "/source", e?.message ?? String(e))));
    });
  });
}

/** GET seguro. Devuelve el texto y la URL final (para la regla de origen). */
export async function safeFetch(input: string): Promise<{ url: string; body: string; contentType: string }> {
  let u = normalizeFeedUrl(input);
  const deadline = Date.now() + FETCH_TIMEOUT_MS;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const r = await getOnce(u, deadline);
    if (r.status >= 300 && r.status < 400 && r.location) {
      const next = new URL(r.location, u);
      if (next.protocol !== "https:") throw new FetchError(err("ERR_INSECURE_URL", "/source", "redirección a una URL que no es https"));
      u = next;
      continue;
    }
    if (r.status !== 200) throw new FetchError(err("ERR_FETCH_FAILED", "/source", `HTTP ${r.status}`));
    return { url: u.toString(), body: r.body, contentType: r.type };
  }
  throw new FetchError(err("ERR_FETCH_FAILED", "/source", "demasiadas redirecciones"));
}
