export type Weekday = "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU";
export type InstrumentType = "account_money" | "debit_card" | "credit_card" | "prepaid_card";

export interface PaymentMethodRule {
  type?: InstrumentType;
  network?: string;
  issuer?: string;
  wallet?: string;
  via?: string;
}

export interface Promo {
  id: string;
  title: string;
  url?: string;
  issuer: { name: string; url?: string };
  validity: { from: string; to: string; daysOfWeek?: Weekday[] };
  merchants?: { name: string; aliases?: string[]; url?: string }[];
  categories?: string[];
  channels?: ("in_store" | "online")[];
  region?: { country?: string; subdivisions?: string[] };
  paymentMethods: PaymentMethodRule[];
  benefit: { kind: "percent" | "fixed"; value: number; delivery?: "immediate" | "rebate" };
  cap?: { amount: number; period: "transaction" | "day" | "week" | "month" | "promo"; scope?: string };
  minPurchase?: { amount: number; period?: "transaction" | "week" };
  crediting?: { maxDays?: number; note?: string };
  stacking?: { mode?: "exclusive" | "additive"; requires?: string[] };
  eligibility?: { segments?: string[] };
  provenance: { type: "declared" | "derived" | "community"; source?: string; retrieved?: string; note?: string };
  terms?: string;
}

export interface Feed {
  promofeed: "0.1";
  feed: { id: string; title: string; publisher: { name: string; url?: string }; updated: string; currency: string; timezone?: string };
  promos: Promo[];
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
  amount: number;
  /** YYYY-MM-DD. Por defecto, hoy en Buenos Aires. */
  date?: string;
  category?: string;
  channel?: "in_store" | "online";
  instruments: Instrument[];
  segments?: string[];
  /** Monto de reintegro ya consumido en el período del tope, por id de promo. */
  usedCap?: Record<string, number>;
}

export interface AppliedPromo {
  promoId: string;
  title: string;
  issuer: string;
  saving: number;
  capped: boolean;
  delivery: "immediate" | "rebate";
  creditingMaxDays?: number;
  provenance: Promo["provenance"]["type"];
  source?: string;
}

export interface Option {
  instrumentId: string;
  instrumentLabel: string;
  promos: AppliedPromo[];
  totalSaving: number;
  netAmount: number;
  effectiveRate: number;
  notes: string[];
}

export interface Rejection {
  promoId: string;
  instrumentId?: string;
  reason: string;
}

export interface Result {
  purchase: { merchant: string; amount: number; date: string; weekday: Weekday; currency: string };
  best: Option | null;
  options: Option[];
  rejected: Rejection[];
}
