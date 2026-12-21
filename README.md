# PDL: Promotion Description Language

**Un formato abierto para publicar promociones como datos con reglas, y un servidor MCP que calcula el ahorro neto real de una compra.**

Las promos de bancos, billeteras y comercios viven en PDFs, banners y letra chica: medio de pago, tope, mínimo, día, plazo de acreditación, si se acumulan o no. PDL las convierte en un JSON que cualquiera puede publicar en una URL (como RSS) y que cualquier agente de IA puede leer, sin cuentas, hub ni masa crítica.

> Estado: **v0.2 borrador**. Lee también feeds v0.1. Feedback bienvenido en Issues.

```
"Compro $80.000 en Día el lunes. Tengo Visa crédito de Banco Columbia y Cuenta DNI."
  → Mejor opción: Visa Columbia. 20% con tope $10.000 → ahorrás $10.000 (12,5% efectivo). Pagás $70.000.
    Es reintegro: pagás el total y se acredita después.
    Alternativa: Cuenta DNI, 10% → $8.000.
```

## Qué hay en el repo

| Ruta | Qué es |
|---|---|
| [`spec/pdl-0.2.md`](spec/pdl-0.2.md) | Especificación v0.2 (la [v0.1](spec/pdl-0.1.md) queda como referencia) |
| [`schema/pdl-0.2.schema.json`](schema/pdl-0.2.schema.json) | JSON Schema (draft 2020-12) |
| [`conformance/cases.json`](conformance/cases.json) | Suite de conformidad con códigos de error |
| [`examples/banco-ejemplo-v0.2.json`](examples/banco-ejemplo-v0.2.json) | Feed ficticio que usa todo lo nuevo de v0.2 |
| [`GOVERNANCE.md`](GOVERNANCE.md) | Cómo cambia el estándar |
| [`feeds/`](feeds/) | Feeds de ejemplo con 7 promos argentinas reales de diciembre 2026 |
| [`examples/plantilla.json`](examples/plantilla.json) | Plantilla para tu primer feed |
| [`src/`](src/) | Motor de cálculo + servidor MCP (TypeScript) |
| [`test/`](test/) | Casos de prueba (promos reales y el ejemplo v0.2) y runner de conformidad |
| [`docs/mapeo-ucp-schemaorg.md`](docs/mapeo-ucp-schemaorg.md) | Cómo encaja con UCP y schema.org |

## Publicar tu feed (menos de 30 minutos)

1. **Copiá la plantilla.** Descargá [`examples/plantilla.json`](examples/plantilla.json).
2. **Completá el feed.** Cambiá `feed.id` (ej. `ar.tu-marca.promos`), `title`, `publisher` (con `domain`: el dominio donde lo vas a publicar) y `updated`.
3. **Cargá cada promo.** Lo mínimo: `id`, `title`, `issuer`, `validity` (desde/hasta), `paymentMethods`, `benefits` y `provenance: { "type": "declared" }` con `termsUrl` (link a tus bases) si sos el emisor. Agregá `caps`, `minPurchase` y `validity.daysOfWeek` si la promo los tiene. Montos como texto: `"8000"`. Tabla completa en la [spec](spec/pdl-0.2.md#3-promo).
4. **Validalo.**
   ```bash
   git clone https://github.com/mdenicoladesign/pdl && cd pdl
   npm install
   npx tsx src/validate-cli.ts ruta/a/tu-feed.json
   ```
   También podés validarlo con cualquier validador de JSON Schema contra `schema/pdl-0.2.schema.json`.
5. **Publicalo** en tu dominio, idealmente en `https://tu-dominio/.well-known/pdl.json` con `Content-Type: application/pdl+json`. El dominio tiene que coincidir con `publisher.domain`: si no, los lectores lo rechazan.
6. **Avisá.** Abrí un issue con la etiqueta `feed` y la URL. Lo sumamos a la lista de feeds conocidos.

### Ejemplo mínimo de promo

```json
{
  "id": "mi-comercio-jueves-visa",
  "title": "15% los jueves con Visa crédito",
  "issuer": { "name": "Mi Comercio", "role": "merchant" },
  "validity": { "from": "2026-12-01", "to": "2026-12-31", "daysOfWeek": ["TH"] },
  "merchants": [{ "name": "Mi Comercio" }],
  "paymentMethods": [{ "type": "credit_card", "network": "visa" }],
  "benefits": [{ "kind": "percent", "value": 15, "delivery": "immediate" }],
  "caps": [{ "amount": "8000", "period": "transaction" }],
  "minPurchase": { "amount": "20000" },
  "provenance": { "type": "declared" },
  "termsUrl": "https://mi-comercio.com.ar/promos/bases"
}
```

## Usar el servidor MCP

```bash
npm install && npm run build
```

Configuración para Claude Desktop, Claude Code u otro cliente MCP:

```json
{
  "mcpServers": {
    "pdl": {
      "command": "node",
      "args": ["/ruta/a/pdl/dist/server.js"],
      "env": { "PDL_FEEDS": "https://ejemplo.com/pdl.json,./feeds/modo.json" }
    }
  }
}
```

Sin `PDL_FEEDS` usa los feeds de ejemplo de `feeds/`.

| Tool | Qué hace |
|---|---|
| `best_promo` | Dada una compra (comercio, precio, descuento del comercio, fecha, medios de pago, segmentos, tope ya usado) devuelve la mejor opción, el ahorro neto, alternativas, avisos, promos descartadas con código y un aviso que el cliente debe mostrar |
| `list_promos` | Lista promos vigentes, filtrando por comercio |
| `validate_feed` | Valida un feed (JSON o URL https) y devuelve errores con código `ERR_*` |
| `add_feed` | Suma un feed por URL https pública o dominio (busca `/.well-known/pdl.json`). Rechaza http, rutas locales, IPs privadas, más de 2 MB, más de 10 s, dominio que no coincide e ids ya cargados desde otra fuente |

## Cómo decide

1. Aplica las correcciones (fe de erratas) según el momento de la compra: nunca hacia atrás.
2. Descarta promos pausadas o agotadas, vencidas, de otro día, comercio, canal o segmento, o bajo el mínimo.
3. Para cada medio de pago, busca las promos que coinciden (tipo, red, banco, billetera).
4. Calcula el ahorro en centavos: primero el descuento del comercio, después el del banco sobre lo cobrado (o sobre el precio de lista si la promo lo dice), cortado en el menor de sus topes y de los topes compartidos.
5. Combina como máximo una promo exclusiva más los adicionales compatibles, y redondea una sola vez.
6. Ordena por ahorro; en empate gana el descuento inmediato sobre el reintegro.

## Desarrollo

```bash
npm test          # casos de prueba
npm run validate  # valida los feeds de ejemplo
npm run dev       # servidor MCP con tsx
```

## Sobre los datos de ejemplo

Las promos de `feeds/` se cargaron a mano desde notas periodísticas de diciembre 2026 (`provenance.type: "derived"`, con link a la fuente). Sirven para probar el formato: **no son un listado oficial** y pueden tener diferencias con las bases de cada promoción.

## Hoja de ruta

- **v0.2 (este borrador):** varios beneficios y topes por promo, cuotas y puntos, topes compartidos, orden de cálculo, dominio como identidad con regla de origen, montos decimales, fe de erratas, estado, cupo, suite de conformidad.
- **v0.3:** firma de feeds y atestaciones de verificadores, franjas horarias, mínimos acumulados por período.
- Directorio simple de feeds conocidos.
- Extensión propuesta para UCP (`x-pdl-id` en descuentos aplicados).

## Licencia

[Apache 2.0](LICENSE). Spec, schema y código son libres de usar, implementar y extender.
