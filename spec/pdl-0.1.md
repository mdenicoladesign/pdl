# PDL v0.1: Promotion Description Language (borrador)

Formato abierto para publicar promociones como **datos con reglas**, de modo que cualquier agente pueda calcular el ahorro neto real de una compra. Pensado como RSS: cada emisor publica un archivo JSON en una URL pública; no hay cuentas, hub ni registro central.

JSON Schema normativo: [`schema/pdl-0.1.schema.json`](../schema/pdl-0.1.schema.json).

## 1. Principios

1. **Núcleo mínimo.** Solo lo necesario para decidir "¿aplica?" y "¿cuánto ahorro?". Todo lo demás va en extensiones `x-*`.
2. **Campos ausentes no restringen.** Si una promo no dice `network`, aplica a cualquier red.
3. **Procedencia explícita.** Cada promo dice si la declaró el emisor, si se derivó de una fuente secundaria o si la aportó la comunidad.
4. **Determinista.** Dos implementaciones con el mismo feed y la misma compra deben dar el mismo resultado (sección 5).

## 2. Documento

| Campo | Req. | Descripción |
|---|---|---|
| `pdl` | sí | Versión: `"0.1"` |
| `feed.id` | sí | Id estable, estilo dominio invertido (`ar.banco.supermercados`) |
| `feed.title`, `feed.publisher.name` | sí | Quién publica |
| `feed.updated` | sí | Fecha-hora ISO 8601 de la última modificación |
| `feed.currency` | sí | ISO 4217 (`ARS`). Todos los montos del feed están en esta moneda |
| `feed.timezone` | no | IANA. Por defecto `America/Argentina/Buenos_Aires` |
| `promos[]` | sí | Lista de promos |

## 3. Promo

| Campo | Req. | Descripción |
|---|---|---|
| `id` | sí | Único dentro del feed |
| `title` | sí | Texto humano |
| `issuer.name` | sí | Quién otorga y financia el beneficio (banco, billetera, comercio) |
| `validity.from` / `.to` | sí | Fechas `YYYY-MM-DD`, inclusivas, en la zona del feed |
| `validity.daysOfWeek` | no | `MO TU WE TH FR SA SU`. Ausente = todos los días |
| `merchants[]` | no | `name` + `aliases`. Ausente = cualquier comercio de `categories` |
| `categories[]` | no | Rubros en texto libre (`supermercado`, `combustible`) |
| `channels[]` | no | `in_store`, `online` |
| `region` | no | `country` (ISO 3166-1) y `subdivisions` (ISO 3166-2, ej. `AR-C`) |
| `paymentMethods[]` | sí | Medios que habilitan la promo. Alcanza con coincidir con uno |
| `benefit` | sí | `kind` (`percent` o `fixed`), `value`, `delivery` (`immediate` o `rebate`, por defecto `rebate`) |
| `cap` | no | Tope del beneficio: `amount`, `period` (`transaction`, `day`, `week`, `month`, `promo`), `scope` (`account`, `person`, `card`, `issuer`) |
| `minPurchase` | no | Monto mínimo de compra |
| `crediting.maxDays` | no | Plazo máximo de acreditación del reintegro |
| `stacking` | no | `mode`: `exclusive` (por defecto) o `additive`. `requires`: ids de promos base para un adicional |
| `eligibility.segments[]` | no | Segmentos requeridos (`jubilado`, `cliente_nuevo`) |
| `provenance` | sí | `type` (`declared`, `derived`, `community`), `source` (URL), `retrieved` (fecha), `note` |
| `terms` | no | Letra chica en texto libre |

### 3.1 Medio de pago (`paymentMethods[]`)

Cada regla puede combinar: `type` (`account_money`, `debit_card`, `credit_card`, `prepaid_card`), `network`, `issuer` (banco del instrumento), `wallet` (billetera por la que se paga: `MODO`, `Cuenta DNI`, `Mercado Pago`) y `via` (`nfc`, `qr`, `card_present`, `online`). Todos los campos presentes deben coincidir.

## 4. Extensiones

Cualquier objeto `feed` o `promo` acepta claves que empiecen con `x-` (ej. `x-gangasale-campaign`). Los consumidores deben ignorar las que no conocen. Lo que se use en varias implementaciones puede subir al núcleo en una versión siguiente.

## 5. Algoritmo de referencia

Entrada: comercio, monto, fecha, medios de pago del usuario, segmentos opcionales y tope ya consumido por promo (`usedCap`).

1. Descartar promos fuera de vigencia, de otro día, comercio, canal o segmento, o bajo el mínimo.
2. Para cada medio de pago, quedarse con las promos cuyo `paymentMethods` coincide.
3. Ahorro de cada promo = `monto × value / 100` (o `value` si es fijo), limitado por `cap.amount − usedCap` (para `period: transaction` no se resta `usedCap`).
4. Combinación por medio de pago: a lo sumo **una** promo `exclusive` más todas las `additive` cuyo `requires` esté vacío o incluya la exclusiva elegida. Se elige la combinación de mayor ahorro.
5. Ordenar opciones por ahorro; en empate, primero la de descuento inmediato.
6. Devolver la mejor, el resto de opciones y cada promo descartada con su motivo.

## 6. Fuera de alcance en v0.1

Firma criptográfica y verificación de feeds, cuotas sin interés como beneficio, topes compartidos entre promos distintas, mínimos acumulados por período, cupones con código, descubrimiento de feeds (directorio). Ver la [hoja de ruta](../README.md#hoja-de-ruta).
