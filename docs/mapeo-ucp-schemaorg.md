# Mapeo con UCP y schema.org

PDL no compite con estos estándares: cubre la capa que les falta (reglas de promo atadas al medio de pago) y se puede incrustar en ellos.

## Qué cubre cada uno

| Necesidad | schema.org `Offer` | UCP (Universal Commerce Protocol, 2026-04-08) | PDL v0.2 |
|---|---|---|---|
| Vigencia por fechas | `validFrom`, `validThrough` | no (se resuelve en checkout) | `validity.from/to` |
| Días de la semana | no (solo vía `OpeningHoursSpecification` del local) | no | `validity.daysOfWeek` |
| Medio de pago aceptado | `acceptedPaymentMethod` (genérico, sin banco ni billetera) | no hay condición por medio de pago en descuentos | `paymentMethods[]` con tipo, red, banco y billetera |
| Monto mínimo | `eligibleTransactionVolume` | no (solo en el título de la promo) | `minPurchase` |
| Tope del beneficio | no | no | `caps[]` con período y alcance, y `capGroups[]` compartidos |
| Reintegro vs descuento inmediato | no | no (todo es descuento en el total) | `benefits[].delivery`, `crediting.maxDays` |
| Apilamiento | no | `priority` y `method` (orden de cálculo, no elegibilidad) | `stacking.mode`, `scope`, `stacksWith`, `requires`; `benefits[].base` (orden de cálculo) |
| Segmento de cliente | `eligibleCustomerType` | no | `eligibility.segments` |
| Región | `eligibleRegion` | parcial | `region` |
| Procedencia del dato | no | no | `provenance` |

Fuentes: documentación de descuentos de UCP ([developers.google.com/merchant/ucp](https://developers.google.com/merchant/ucp/implementation/2026-04-08/promo-codes)) y tipo [schema.org/Offer](https://schema.org/Offer).

## Cómo convivir

**Dentro de schema.org (JSON-LD en la web del comercio):** publicar el `Offer` como siempre y agregar la promo PDL como propiedad adicional con su contexto:

```json
{
  "@context": ["https://schema.org", { "pdl": "https://github.com/mdenicoladesign/pdl/ns/0.2#" }],
  "@type": "Offer",
  "seller": { "@type": "Organization", "name": "Día" },
  "validFrom": "2026-12-01",
  "validThrough": "2026-12-31",
  "eligibleTransactionVolume": { "@type": "PriceSpecification", "price": 35000, "priceCurrency": "ARS" },
  "pdl:promo": { "id": "modo-dia-finde-2026-12", "paymentMethods": [{ "wallet": "MODO" }], "benefits": [{ "kind": "percent", "value": 20 }], "caps": [{ "amount": "20000", "period": "month", "scope": "issuer" }] }
}
```

**Con UCP (agente que hace checkout):** el agente usa PDL **antes** del checkout para elegir medio de pago; al pagar, el descuento inmediato aparece en `discounts.applied[]` de UCP con `automatic: true` y `title` igual al `title` de la promo. Los reintegros no aparecen en UCP: el agente los informa aparte con `crediting.maxDays`. Propuesta para una extensión UCP: un campo `discounts.applied[].x-pdl-id` que enlace con el id de la promo.

## Pendiente de revisar a fondo

ACP (Agentic Commerce Protocol), AP2 (Agent Payments Protocol) y programas de card-linked offers (Visa/Mastercard). Hipótesis: cubren autorización de pago y ofertas vinculadas a una tarjeta, pero no publican reglas abiertas comparables entre emisores.
