export type Weekday = "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU";
export type InstrumentType = "account_money" | "debit_card" | "credit_card" | "prepaid_card";
export type Period = "transaction" | "day" | "week" | "month" | "promo";
export type Role = "bank" | "wallet" | "card_network" | "merchant" | "club" | "other";
/** Monto: texto decimal ("15000.50") o número (compatibilidad). */
export type Money = string | number;

export interface PaymentMethodRule {
  type?: InstrumentType;
  network?: string;
  issuer?: string;
  wallet?: string;
  via?: string;
}

interface BenefitCommon {
  delivery?: "immediate" | "rebate";
  base?: "net" | "gross";
}
export type Benefit =
  | (BenefitCommon & { kind: "percent"; value: number })
  | (BenefitCommon & { kind: "fixed"; amount: Money })
  | (BenefitCommon & { kind: "installments"; count: number; cftPercent?: number })
  | (BenefitCommon & { kind: "free_shipping"; maxAmount?: Money; region?: string })
  | (BenefitCommon & { kind: "points"; points: number; perAmount: Money; program?: string });

export interface Cap {
  amount: Money;
  period: Period;
  scope?: "account" | "person" | "card" | "issuer";
}

export interface Erratum {
  type: "errata" | "modification";
  published: string;
  effectiveFrom: string;
  fields: { path: string; previous: unknown; current: unknown }[];
  reason: string;
  notice?: string;
}

export interface Promo {
  id: string;
  title: string;
  url?: string;
  status?: "active" | "paused" | "exhausted" | "cancelled";
  issuer: { name: string; role?: Role; domain?: string; taxId?: string; url?: string };
  validity: { from: string; to: string; daysOfWeek?: Weekday[] };
  merchants?: { name: string; aliases?: string[]; url?: string; id?: string; domain?: string }[];
  categories?: string[];
  channels?: ("in_store" | "online")[];
  region?: { country?: string; subdivisions?: string[] };
  paymentMethods: PaymentMethodRule[];
  benefits: Benefit[];
  caps?: Cap[];
  capGroup?: string;
  minPurchase?: { amount: Money; period?: "transaction" | "week" };
  crediting?: { maxDays?: number; note?: string };
  stacking?: { mode?: "exclusive" | "additive"; scope?: "same_issuer" | "merchant_offers" | "any"; stacksWith?: Role[]; requires?: string[] };
  eligibility?: { segments?: string[] };
  quota?: { limited: boolean; description?: string; url?: string };
  provenance: { type: "declared" | "derived" | "community"; source?: string; retrieved?: string; note?: string };
  terms?: string;
  termsUrl?: string;
  errata?: Erratum[];
}

export interface CapGroup extends Cap {
  id: string;
  description?: string;
}

export interface Feed {
  pdl: "0.2";
  feed: {
    id: string;
    title: string;
    publisher: { name: string; domain: string; url?: string; taxId?: string };
    updated: string;
    currency: string;
    timezone?: string;
    maxAgeSeconds?: number;
  };
  capGroups?: CapGroup[];
  promos: Promo[];
}

/** Feed v0.1 tal como se publicó (se acepta y se convierte a v0.2 al cargar). */
export interface FeedV01 {
  pdl: "0.1";
  feed: { id: string; title: string; publisher: { name: string; url?: string }; updated: string; currency: string; timezone?: string };
  promos: (Omit<Promo, "benefits" | "caps"> & {
    benefit: { kind: "percent" | "fixed"; value: number; delivery?: "immediate" | "rebate" };
    cap?: Cap;
  })[];
}

/** Medio de pago que tiene el usuario. */
export interface Instrument {
  id: string;
  type: InstrumentType;
  network?: string;
  issuer?: string;
  /** Billeteras desde las que puede usar este instrumento (ej. ["MODO"]). */
  wallets?: string[];
  label?: string;
}

export interface Purchase {
  merchant: string;
  /** Id estable del comercio (CUIT o id de directorio). Si coincide con merchants[].id, gana sobre el texto. */
  merchantId?: string;
  /** Precio de lista de la compra. */
  amount: Money;
  /** Descuento inmediato propio del comercio (2x1, oferta). Se aplica primero. */
  merchantDiscount?: Money;
  /** YYYY-MM-DD. Por defecto, hoy en la zona del feed. */
  date?: string;
  /** HH:MM, para comparar con erratas. Por defecto 12:00. */
  time?: string;
  category?: string;
  channel?: "in_store" | "online";
  /** Cómo se paga: nfc, qr, card_present u online. Si una promo exige un canal y no se informa, se avisa con VIA_UNKNOWN. */
  via?: "nfc" | "qr" | "card_present" | "online";
  instruments: Instrument[];
  segments?: string[];
  /** Dónde está quien compra. Si la promo tiene región y no coincide, se descarta con R_REGION. */
  location?: { country?: string; subdivision?: string };
  /** Beneficio ya consumido en el período del tope, por id de promo o id de capGroup. */
  usedCap?: Record<string, Money>;
}

export interface AppliedPromo {
  promoId: string;
  title: string;
  issuer: string;
  saving: number;
  capped: boolean;
  delivery: "immediate" | "rebate";
  base: "net" | "gross";
  creditingMaxDays?: number;
  provenance: Promo["provenance"]["type"];
  source?: string;
  termsUrl?: string;
  /** Beneficios que no son plata en el momento (cuotas, puntos): se informan, no se suman. */
  otherBenefits: Benefit[];
}

export interface Option {
  instrumentId: string;
  instrumentLabel: string;
  promos: AppliedPromo[];
  totalSaving: number;
  netAmount: number;
  effectiveRate: number;
  notes: string[];
  warnings: Warning[];
}

export interface Warning {
  code: "USED_CAP_UNKNOWN" | "QUOTA_LIMITED" | "ERRATA" | "NOT_DECLARED" | "STACKING_UNCLEAR" | "VIA_UNKNOWN";
  promoId: string;
  message: string;
  url?: string;
}

export interface Rejection {
  promoId: string;
  instrumentId?: string;
  code?: string;
  reason: string;
}

export interface Result {
  purchase: { merchant: string; amount: number; merchantDiscount: number; charged: number; date: string; weekday: Weekday; currency: string };
  best: Option | null;
  options: Option[];
  rejected: Rejection[];
}
