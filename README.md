# PromoFeed

**Un formato abierto para publicar promociones como datos con reglas, y un servidor MCP que calcula el ahorro neto real de una compra.**

Las promos de bancos, billeteras y comercios viven en PDFs, banners y letra chica: medio de pago, tope, mínimo, día, plazo de acreditación, si se acumulan o no. PromoFeed las convierte en un JSON que cualquiera puede publicar en una URL (como RSS) y que cualquier agente de IA puede leer, sin cuentas, hub ni masa crítica.

> Estado: **v0.1 borrador**. Feedback bienvenido en Issues.

```
"Compro $80.000 en Día el lunes. Tengo Visa crédito de Banco Columbia y Cuenta DNI."
  → Mejor opción: Visa Columbia. 20% con tope $10.000 → ahorrás $10.000 (12,5% efectivo). Pagás $70.000.
    Es reintegro: pagás el total y se acredita después.
    Alternativa: Cuenta DNI, 10% → $8.000.
```

## Qué hay en el repo

| Ruta | Qué es |
|---|---|
| [`spec/promofeed-0.1.md`](spec/promofeed-0.1.md) | Especificación v0.1 |
| [`schema/promofeed-0.1.schema.json`](schema/promofeed-0.1.schema.json) | JSON Schema (draft 2020-12) |
| [`feeds/`](feeds/) | Feeds de ejemplo con 7 promos argentinas reales de diciembre 2026 |
| [`examples/plantilla.json`](examples/plantilla.json) | Plantilla para tu primer feed |
| [`src/`](src/) | Motor de cálculo + servidor MCP (TypeScript) |
| [`test/`](test/) | Casos de prueba reales (tope, mínimo, dos medios, apilamiento, vencida) |
| [`docs/mapeo-ucp-schemaorg.md`](docs/mapeo-ucp-schemaorg.md) | Cómo encaja con UCP y schema.org |

## Publicar tu feed (menos de 30 minutos)

1. **Copiá la plantilla.** Descargá [`examples/plantilla.json`](examples/plantilla.json).
2. **Completá el feed.** Cambiá `feed.id` (ej. `ar.tu-marca.promos`), `title`, `publisher` y `updated`.
3. **Cargá cada promo.** Lo mínimo: `id`, `title`, `issuer`, `validity` (desde/hasta), `paymentMethods`, `benefit` y `provenance: { "type": "declared" }` si sos el emisor. Agregá `cap`, `minPurchase` y `validity.daysOfWeek` si la promo los tiene. Tabla completa de campos en la [spec](spec/promofeed-0.1.md#3-promo).
4. **Validalo.**
   ```bash
   git clone https://github.com/mdenicoladesign/promofeed && cd promofeed
   npm install
   npx tsx src/validate-cli.ts ruta/a/tu-feed.json
   ```
   También podés validarlo con cualquier validador de JSON Schema contra `schema/promofeed-0.1.schema.json`.
5. **Publicalo** en cualquier URL pública que sirva JSON: tu web (`/promofeed.json`), GitHub Pages, Vercel, Cloudflare Pages o un Gist (link "raw").
6. **Avisá.** Abrí un issue con la etiqueta `feed` y la URL. Lo sumamos a la lista de feeds conocidos.

### Ejemplo mínimo de promo

```json
{
  "id": "mi-comercio-jueves-visa",
  "title": "15% los jueves con Visa crédito",
  "issuer": { "name": "Mi Comercio" },
  "validity": { "from": "2026-12-01", "to": "2026-12-31", "daysOfWeek": ["TH"] },
  "merchants": [{ "name": "Mi Comercio" }],
  "paymentMethods": [{ "type": "credit_card", "network": "visa" }],
  "benefit": { "kind": "percent", "value": 15, "delivery": "immediate" },
  "cap": { "amount": 8000, "period": "transaction" },
  "minPurchase": { "amount": 20000 },
  "provenance": { "type": "declared" }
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
    "promofeed": {
      "command": "node",
      "args": ["/ruta/a/promofeed/dist/server.js"],
      "env": { "PROMOFEED_FEEDS": "https://ejemplo.com/promofeed.json,./feeds/modo.json" }
    }
  }
}
```

Sin `PROMOFEED_FEEDS` usa los feeds de ejemplo de `feeds/`.

| Tool | Qué hace |
|---|---|
| `best_promo` | Dada una compra (comercio, monto, fecha, medios de pago, segmentos, tope ya usado) devuelve la mejor opción, el ahorro neto, las alternativas y las promos descartadas con motivo |
| `list_promos` | Lista promos vigentes, filtrando por comercio |
| `validate_feed` | Valida un feed (JSON, URL o ruta) |
| `add_feed` | Suma un feed por URL durante la sesión |

## Cómo decide

1. Descarta promos vencidas, de otro día, comercio, canal o segmento, o bajo el mínimo.
2. Para cada medio de pago, busca las promos que coinciden (tipo, red, banco, billetera).
3. Calcula el ahorro con tope (restando lo ya usado en el período).
4. Combina como máximo una promo exclusiva más los adicionales compatibles.
5. Ordena por ahorro; en empate gana el descuento inmediato sobre el reintegro.

## Desarrollo

```bash
npm test          # casos de prueba
npm run validate  # valida los feeds de ejemplo
npm run dev       # servidor MCP con tsx
```

## Sobre los datos de ejemplo

Las promos de `feeds/` se cargaron a mano desde notas periodísticas de diciembre 2026 (`provenance.type: "derived"`, con link a la fuente). Sirven para probar el formato: **no son un listado oficial** y pueden tener diferencias con las bases de cada promoción.

## Hoja de ruta

- **v0.2:** firma de feeds (verificar que el feed lo publicó el emisor), topes compartidos entre promos, mínimos acumulados por período, cuotas sin interés.
- Directorio simple de feeds conocidos.
- Extensión propuesta para UCP (`x-promofeed-id` en descuentos aplicados).

## Licencia

[Apache 2.0](LICENSE). Spec, schema y código son libres de usar, implementar y extender.
