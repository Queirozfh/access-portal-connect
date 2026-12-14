import { brasiliaDate, dateField } from "./hub-settings";

export const LEGAL_FEATURE = "legal.calculators";

export function legalEntitlement(hasGrant: boolean, details: unknown, today = brasiliaDate()) {
  const record = details && typeof details === "object" ? details as Record<string, unknown> : {};
  const rawDate = record["valid_until"];
  const validUntil = dateField.safeParse(rawDate);
  const expired = hasGrant && rawDate != null && (!validUntil.success || validUntil.data < today);
  const status = hasGrant ? expired ? "expired" : "active" : record["revoked"] === true ? "revoked" : "none";
  return {
    enabled: status === "active", status, validUntil: validUntil.success ? validUntil.data : null,
    reason: typeof record["reason"] === "string" ? record["reason"] : "",
    changedAt: typeof record["changed_at"] === "string" ? record["changed_at"] : null,
  } as const;
}

export function legalAccountEntitlement(metadata?: Record<string, unknown>, today?: string) {
  const features = metadata?.["manual_feature_grants"];
  return legalEntitlement(
    Array.isArray(features) && features.includes(LEGAL_FEATURE), metadata?.["legal_calculator_grant"], today,
  );
}
