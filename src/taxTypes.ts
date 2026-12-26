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
}
