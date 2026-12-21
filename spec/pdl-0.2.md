# PDL v0.2: Promotion Description Language (borrador)

Formato abierto para publicar promociones como **datos con reglas**, de modo que cualquier agente pueda calcular el ahorro neto real de una compra. Cada emisor publica un archivo JSON en su propio dominio; no hay cuentas, hub ni registro central.

- JSON Schema normativo: [`schema/pdl-0.2.schema.json`](../schema/pdl-0.2.schema.json)
- Suite de conformidad: [`conformance/cases.json`](../conformance/cases.json)
- Cambios respecto de v0.1: sección 11.

Las palabras **DEBE**, **NO DEBE**, **DEBERÍA**, **NO DEBERÍA** y **PUEDE** se usan con el sentido de MUST, MUST NOT, SHOULD, SHOULD NOT y MAY del [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119).

## 1. Principios

1. **Núcleo mínimo.** Solo lo necesario para decidir "¿aplica?" y "¿cuánto ahorro?". Lo demás va en extensiones `x-*`.
2. **Campos ausentes no restringen.** Si una promo no dice `network`, aplica a cualquier red.
3. **El dato es de quien lo publica.** El dominio desde el que se sirve el feed es la identidad del publicador (sección 6).
4. **Procedencia por promo.** Cada promo dice si la declaró el emisor, si se derivó de otra fuente o si la aportó la comunidad. Un agregador mezcla fuentes, por eso no va a nivel feed.
5. **Determinista.** Dos implementaciones con el mismo feed y la misma compra DEBEN dar el mismo resultado (sección 8). La suite de conformidad lo verifica.
6. **Mandan las bases.** El feed es la fuente para calcular. Si difiere de las bases y condiciones oficiales (`termsUrl`), mandan las bases.

## 2. Documento

| Campo | Req. | Descripción |
|---|---|---|
| `pdl` | sí | `"0.2"` |
| `feed.id` | sí | Id estable, estilo dominio invertido (`ar.banco.supermercados`) |
| `feed.title` | sí | Texto humano |
| `feed.publisher.name` | sí | Quién publica el archivo |
| `feed.publisher.domain` | sí | Dominio desde el que se sirve (`banco.com.ar`). Ver sección 6 |
| `feed.publisher.taxId` | no | Identificación fiscal (en AR, CUIT sin guiones) |
| `feed.updated` | sí | Fecha-hora ISO 8601 de la última modificación |
| `feed.currency` | sí | ISO 4217. Todos los montos del feed están en esta moneda |
| `feed.timezone` | no | IANA. Por defecto `America/Argentina/Buenos_Aires` |
| `feed.maxAgeSeconds` | no | Tiempo máximo que un lector PUEDE usar una copia sin releer |
| `capGroups[]` | no | Topes compartidos entre promos (sección 4.3) |
| `promos[]` | sí | Lista de promos |

### 2.1 Montos

Todo monto (`amount`, `perAmount`, `minPurchase.amount`) DEBERÍA escribirse como **texto decimal** con punto y hasta dos decimales: `"15000"`, `"15000.50"`. Un lector DEBE aceptar también números por compatibilidad. NO DEBE usarse separador de miles ni coma decimal.

## 3. Promo

| Campo | Req. | Descripción |
|---|---|---|
| `id` | sí | Único dentro del feed |
| `title` | sí | Texto humano |
| `status` | no | `active` (por defecto), `paused`, `exhausted` (cupo agotado), `cancelled`. Solo `active` aplica |
| `issuer` | sí | Quién otorga y financia el beneficio: `name`, `role` (`bank`, `wallet`, `card_network`, `merchant`, `club`, `other`), `domain`, `taxId` |
| `validity` | sí | `from` y `to` (`YYYY-MM-DD`, inclusivas, en la zona del feed) y `daysOfWeek` (`MO`…`SU`; ausente = todos) |
| `merchants[]` | no | `name`, `aliases`, `id` (estable: CUIT o id de directorio), `domain`. Ausente = cualquier comercio de `categories` |
| `categories[]`, `channels[]`, `region` | no | Igual que v0.1 |
| `paymentMethods[]` | sí | Medios que habilitan la promo. Alcanza con coincidir con uno (3.1) |
| `benefits[]` | sí | Uno o más beneficios (3.2) |
| `caps[]` | no | Topes propios; aplican todos y gana el menor (4.2) |
| `capGroup` | no | Id de un `capGroups[]` del feed (4.3) |
| `minPurchase` | no | Monto mínimo, comparado contra lo cobrado (después de descuentos del comercio) |
| `crediting.maxDays` | no | Plazo máximo de acreditación del reintegro |
| `stacking` | no | `mode`, `scope`, `stacksWith`, `requires` (4.4) |
| `eligibility.segments[]` | no | Segmentos requeridos (`jubilado`, `sueldo en el banco`) |
| `quota` | no | Cupo global: `limited`, `description`, `url` (ej. "hasta agotar 10.000 reintegros") |
| `provenance` | sí | `type` (`declared`, `derived`, `community`), `source`, `retrieved`, `note` |
| `terms` | no | Letra chica en texto libre |
| `termsUrl` | cond. | Bases oficiales. DEBE estar si `provenance.type` es `declared` |
| `errata[]` | no | Correcciones publicadas (sección 5) |

### 3.1 Medio de pago

Cada regla puede combinar `type` (`account_money`, `debit_card`, `credit_card`, `prepaid_card`), `network`, `issuer` (banco del instrumento), `wallet` (billetera por la que se paga) y `via` (`nfc`, `qr`, `card_present`, `online`). Todos los campos presentes DEBEN coincidir. Billetera y canal van separados a propósito: una billetera nueva no exige un valor nuevo de canal. Si la compra informa `via` y no coincide, la regla no aplica; si no lo informa, el motor PUEDE aplicarla pero DEBE avisar (`VIA_UNKNOWN`).

### 3.2 Beneficios

| `kind` | Campos | Suma ahorro |
|---|---|---|
| `percent` | `value` (0 a 100) | sí |
| `fixed` | `amount` | sí |
| `installments` | `count`, `cftPercent` (0 = sin interés) | no: se informa |
| `points` | `points`, `perAmount`, `program` | no: se informa |
| `free_shipping` | `maxAmount` (opcional), `region` (opcional) | no: se informa |

Todos aceptan `delivery` (`immediate` o `rebate`, por defecto `rebate`) y `base` (`net`, por defecto, o `gross`, ver 4.1). Una promo como "20% de reintegro + 3 cuotas sin interés" lleva dos beneficios. Varias entradas `installments` en la misma promo son opciones excluyentes entre sí ("3, 6 o 12 cuotas"), no se suman. Las cuotas, los puntos y el envío gratis NO DEBEN convertirse en ahorro dentro del algoritmo de referencia: su valor depende de supuestos (inflación, valor del punto) que debe elegir y mostrar el consumidor.

## 4. Reglas de cálculo

### 4.1 Orden de aplicación

1. Primero se aplican los descuentos inmediatos propios del comercio (`merchantDiscount` de la compra: 2x1, ofertas). El resultado es el **monto cobrado**.
2. Después, los beneficios del medio de pago. `base: "net"` calcula sobre el monto cobrado; `base: "gross"` sobre el precio de lista.

### 4.2 Varios topes

Cada elemento de `caps[]` limita el beneficio en dinero de la promo. El ahorro es el menor de: el beneficio calculado, cada tope menos lo ya consumido en su período (`usedCap[promoId]`), y el monto cobrado. Para `period: "transaction"` no se resta lo consumido.

### 4.3 Topes compartidos

Un `capGroups[]` define un tope común (`id`, `amount`, `period`, `scope`). Las promos que lo referencian con `capGroup` comparten ese límite: lo consumido se informa como `usedCap[capGroupId]`, y dentro de una misma compra lo que usa una promo del grupo reduce lo disponible para las siguientes.

### 4.4 Apilamiento

- `mode: "exclusive"` (por defecto): a lo sumo una por medio de pago. `scope` dice con qué no se acumula:
  - `same_issuer` (por defecto): otras exclusivas del mismo medio de pago.
  - `merchant_offers`: además, no aplica si hay descuento del comercio.
  - `any`: no se combina con nada (tampoco con adicionales).
- `mode: "additive"`: se suma a la exclusiva elegida y NUNCA se aplica sola: sin promo base compatible se descarta con `R_ADDITIVE_NO_BASE`. `requires` limita a ciertas promos base; `stacksWith` limita a promos cuyo `issuer.role` esté en la lista.
- Si las bases dicen "no acumulable" sin aclarar, el publicador DEBERÍA usar `scope: "any"` (la lectura más conservadora).

### 4.5 Redondeo

Se calcula sin redondear y se redondea **una sola vez al final**, a la unidad mínima de la moneda, mitad hacia arriba. Una implementación DEBERÍA operar en centavos enteros.

### 4.6 Tope consumido desconocido

Si una promo tiene topes por período y la compra no informa lo consumido, el motor DEBE calcular el ahorro máximo y avisar (`USED_CAP_UNKNOWN`) que puede ser menor.

## 5. Fe de erratas

Las correcciones no reemplazan en silencio: quedan registradas en `errata[]` de la promo. El cuerpo de la promo DEBE mostrar los valores vigentes tras la última corrección.

| Campo | Descripción |
|---|---|
| `type` | `errata` (el feed no coincidía con las bases) o `modification` (cambiaron las bases) |
| `published` | Fecha-hora en que se publicó la corrección |
| `effectiveFrom` | Desde cuándo rige. DEBE ser igual o posterior a `published` (`ERR_ERRATA_RETROACTIVE`) |
| `fields[]` | `path` (ej. `benefits.0.value`), `previous`, `current`. El lector DEBE aplicar la ruta solo sobre propiedades propias de la promo e ignorar `__proto__`, `constructor` y `prototype`. |
| `ref` | Opcional. Referencia opaca al registro interno de cambios del emisor, para cruzar el cambio público con su auditoría. NO DEBE contener nombres, correos ni otros datos personales. |
| `reason` | Motivo |
| `notice` | Mensaje que el consumidor DEBE mostrar al usuario |

**Una corrección nunca rige hacia atrás.** Para una compra anterior a `effectiveFrom`, el motor DEBE usar `previous` en cada campo corregido.

### 5.1 Pausar o cancelar una promo vigente

Para pausar o cancelar una promo antes de `validity.to`, el emisor DEBE cambiar `status` y DEBERÍA publicar una entrada `modification` con `fields: [{ "path": "status", "previous": "active", "current": "paused" }]`, su motivo y su `effectiveFrom`. Así la baja queda fechada, no rige hacia atrás y los lectores pueden explicar por qué una promo dejó de aplicar. Quitar la promo del archivo sin dejar ese rastro NO DEBERÍA hacerse mientras siga vigente.

Quién hizo el cambio no va en el feed público. El emisor DEBERÍA llevar un registro interno de solo agregado (usuario, rol, fecha, acción, motivo) y enlazarlo con `ref`.

## 6. Identidad y origen

- El dominio de `feed.publisher.domain` es la identidad del publicador.
- Un lector que obtiene el feed por URL DEBE rechazarlo (`ERR_ORIGIN_MISMATCH`) si el host de la URL final (tras redirecciones) no es ese dominio ni un subdominio.
- Un feed v0.1 no tiene dominio: un lector DEBE tratar sus promos `declared` como `derived`.
- Un hosting compartido (ej. `raw.githubusercontent.com`) no prueba identidad; las promos ahí DEBERÍAN ser `derived`.
- La firma criptográfica del feed queda para una versión siguiente.

## 7. Publicación y descubrimiento

- Tipo de contenido: `application/pdl+json` (DEBERÍA). Se acepta `application/json`.
- Ubicación recomendada: `https://<dominio>/.well-known/pdl.json`. Un lector que recibe solo un dominio DEBERÍA buscar ahí.
- Una página PUEDE anunciar su feed con `<link rel="alternate" type="application/pdl+json" href="/.well-known/pdl.json">`.
- Solo https. El servidor DEBERÍA permitir CORS de lectura.

### 7.1 Lectores

Un lector que acepta URLs de terceros (por ejemplo, de un agente) DEBE: aceptar solo `https`, rechazar rutas locales y direcciones privadas o de loopback (también después de resolver DNS y en cada redirección), limitar el tamaño (la referencia usa 2 MB) y el tiempo de espera (10 s), y NO DEBE reemplazar un feed ya cargado con el mismo `feed.id` si viene de otra fuente.

## 8. Algoritmo de referencia

Entrada: comercio (y `merchantId` opcional), precio de lista, descuento del comercio, fecha y hora, medios de pago, segmentos y `usedCap`.

1. Para cada promo, aplicar las erratas según el momento de la compra (sección 5).
2. Descartar las que no están `active`, fuera de vigencia, de otro día, comercio, canal o segmento, bajo el mínimo, o exclusivas con `scope` que excluye la oferta del comercio.
3. Para cada medio de pago, quedarse con las promos cuyo `paymentMethods` coincide.
4. Probar cada combinación de a lo sumo una exclusiva más sus adicionales compatibles (4.4), calculando cada ahorro con su base (4.1), topes (4.2) y grupos (4.3), sin superar el monto cobrado. Elegir la de mayor ahorro.
5. Redondear una vez (4.5). Ordenar opciones por ahorro; en empate, primero la de descuento inmediato.
6. Devolver la mejor, las alternativas, avisos (`USED_CAP_UNKNOWN`, `QUOTA_LIMITED`, `ERRATA`, `NOT_DECLARED`, `VIA_UNKNOWN`) y cada promo descartada con código y motivo.

Las extensiones `x-*` NO DEBEN cambiar el resultado del cálculo. Un validador PUEDE marcar como no conforme un feed que dependa de ellas para calcular.

## 9. Conformidad

Una implementación es conforme si pasa todos los casos de [`conformance/cases.json`](../conformance/cases.json). Códigos de error:

| Código | Cuándo |
|---|---|
| `ERR_NOT_JSON` | El documento no es JSON |
| `ERR_VERSION` | `pdl` no es una versión soportada |
| `ERR_SCHEMA` | No cumple el JSON Schema |
| `ERR_DUPLICATE_PROMO_ID` | Dos promos con el mismo `id` |
| `ERR_VALIDITY_RANGE` | `validity.from` posterior a `validity.to` |
| `ERR_REQUIRES_NOT_ADDITIVE` | `stacking.requires` en una promo que no es `additive` |
| `ERR_UNKNOWN_CAPGROUP` | `capGroup` que no existe en el feed |
| `ERR_DECLARED_WITHOUT_TERMS` | Promo `declared` sin `termsUrl` |
| `ERR_ERRATA_RETROACTIVE` | `effectiveFrom` anterior a `published` |
| `ERR_ORIGIN_MISMATCH` | El feed se leyó desde otro dominio |
| `ERR_INSECURE_URL` | URL que no es https, ruta local, credenciales o puerto no estándar |
| `ERR_PRIVATE_ADDRESS` | El host resuelve a una dirección privada o local |
| `ERR_FETCH_FAILED`, `ERR_FETCH_TIMEOUT`, `ERR_FEED_TOO_LARGE` | Problemas de lectura |
| `ERR_DUPLICATE_FEED_ID` | Ya hay un feed con ese id desde otra fuente |

Motivos de descarte de una promo: `R_NOT_ACTIVE`, `R_NOT_YET`, `R_EXPIRED`, `R_DAY`, `R_MERCHANT`, `R_CHANNEL`, `R_MIN`, `R_SEGMENT`, `R_REGION`, `R_MERCHANT_OFFER`, `R_PAYMENT`, `R_ADDITIVE_NO_BASE`.

### Promos regionales

Si la promo declara `region` (`country` ISO 3166-1 y `subdivisions[]` ISO 3166-2, ej. `AR-B`) y la consulta trae `location` (`country`, `subdivision`), el evaluador DEBE descartar la promo con `R_REGION` cuando no coinciden. Si la consulta no trae ubicación, la promo se evalúa igual: el lector PUEDE avisar que depende de la zona. La ubicación la elige el usuario (provincia o código postal); el estándar no pide coordenadas.

## 10. Extensiones

Cualquier objeto `feed`, `publisher` o `promo` acepta claves `x-*`. Los consumidores DEBEN ignorar las que no conocen. Lo que usen dos implementaciones independientes PUEDE subir al núcleo (ver [GOVERNANCE.md](../GOVERNANCE.md)).

## 11. Cambios desde v0.1

| v0.1 | v0.2 |
|---|---|
| `benefit` | `benefits[]`, con `installments` y `points` |
| `cap` | `caps[]` + `capGroups[]` / `capGroup` |
| Sin orden de cálculo | `base` (`net`/`gross`) y `merchantDiscount` |
| `stacking.mode` | + `scope`, `stacksWith` |
| `publisher.name` | + `domain` (obligatorio), `taxId`; regla de origen |
| `issuer.name` | + `role`, `domain`, `taxId` |
| Montos numéricos | Texto decimal recomendado |
| Sin correcciones | `errata[]`, nunca retroactiva |
| — | `status`, `quota`, `termsUrl`, `merchants[].id`, `maxAgeSeconds` |
| Errores en texto | Códigos `ERR_*` y suite de conformidad |

Un lector v0.2 DEBE aceptar feeds v0.1 y convertirlos (`benefit` → `benefits[0]`, `cap` → `caps[0]`, `declared` → `derived`).

## 12. Fuera de alcance en v0.2

Firma criptográfica y atestaciones de verificadores, franjas horarias, mínimos acumulados por período, cupones con código, directorio de feeds, cómo obtener el tope consumido sin exponer datos personales.
