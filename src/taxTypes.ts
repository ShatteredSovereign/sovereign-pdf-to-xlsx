/**
 * Structured tax-form parser contracts for W-2, 1099, and Schedule K-1.
 *
 * @packageDocumentation
 */

/** Supported deterministic tax-form kinds. */
export type TaxFormKind =
  | "w2"
  | "1099-nec"
  | "1099-misc"
  | "1099-int"
  | "1099-div"
  | "1099-b"
  | "k1-1065"
  | "k1-1120s";

/** One extracted tax-form box with integer-cent money when numeric. */
export interface TaxFormBox {
  /** Box identifier (e.g., "1", "12a", "16"). */
  readonly box: string;
  /** Human-readable box label. */
  readonly label: string;
  /** Integer-cent amount when the box is monetary. */
  readonly amountCents?: number;
  /** Non-monetary text value (codes, checkboxes, locality). */
  readonly text?: string;
}

/** Masked and validated taxpayer identification number. */
export interface MaskedTin {
  /** TIN kind. */
  readonly kind: "ssn" | "ein";
  /** Masked display value (never the full identifier). */
  readonly masked: string;
  /** True when the identifier passed format and range checks. */
  readonly valid: boolean;
}

/** Deterministic tax-form review flag. */
export interface TaxFormFlag {
  /** Stable machine-readable flag code. */
  readonly code: string;
  /** Human-readable explanation. */
  readonly message: string;
  /** Review severity; `error` is high-severity and blocks a clean CPA tie-out. */
  readonly severity?: "error" | "warning";
}

/** One brokerage lot extracted from a multi-lot Form 1099-B statement. */
export interface Tax1099BLot {
  /** Security description, CUSIP, or ticker when present. */
  readonly description?: string;
  /** CUSIP identifier when present. */
  readonly cusip?: string;
  /** Ticker symbol when present. */
  readonly symbol?: string;
  /** Acquisition date as ISO YYYY-MM-DD when present. */
  readonly dateAcquired?: string;
  /** Sale or disposition date as ISO YYYY-MM-DD when present. */
  readonly dateSold?: string;
  /** Lot proceeds in integer cents. */
  readonly proceedsCents?: number;
  /** Lot cost or other basis in integer cents. */
  readonly basisCents?: number;
  /** Optional return-of-capital basis adjustment in integer cents. */
  readonly rocBasisAdjustmentCents?: number;
  /** Wash-sale loss disallowed in integer cents. */
  readonly washSaleCents?: number;
  /** Box 1f accrued market discount in integer cents when present. */
  readonly marketDiscountCents?: number;
  /** Lot gain or loss in integer cents (proceeds - basis + wash sale). */
  readonly gainLossCents?: number;
  /** Holding-period term when present. */
  readonly term?: "short-term" | "long-term";
  /** True when basis was reported to the IRS (covered); false when noncovered. */
  readonly covered?: boolean;
  /** True when the lot is a municipal / tax-exempt bond. */
  readonly isMunicipalTaxExempt?: boolean;
}

/** Reported 1099-B summary totals used for lot-level tie-out. */
export interface Tax1099BSummary {
  /** Reported summary proceeds in integer cents. */
  readonly proceedsCents?: number;
  /** Reported summary cost basis in integer cents. */
  readonly basisCents?: number;
  /** Reported summary gain or loss in integer cents. */
  readonly gainLossCents?: number;
}

/** Parsed tax form with masked TINs and typed boxes. */
export interface ParsedTaxForm {
  /** Detected form kind. */
  readonly kind: TaxFormKind;
  /** Tax year when present. */
  readonly taxYear?: string;
  /** Payer or employer legal name when present. */
  readonly payerName?: string;
  /** Recipient or employee name when present. */
  readonly recipientName?: string;
  /** Masked payer/employer TIN. */
  readonly payerTin?: MaskedTin;
  /** Masked recipient/employee TIN. */
  readonly recipientTin?: MaskedTin;
  /** Ordered extracted boxes. */
  readonly boxes: readonly TaxFormBox[];
  /** Completeness and consistency flags. */
  readonly flags?: readonly TaxFormFlag[];
  /** Every extracted 1099-B lot when the source is a brokerage statement. */
  readonly lots?: readonly Tax1099BLot[];
  /** Reported 1099-B summary totals when present. */
  readonly lotSummary?: Tax1099BSummary;
}
