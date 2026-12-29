import type { AlertConfigurationBulkRequest } from "../../types";

/**
 * Turns rules, webhooks or destinations on or off, or deletes them. Each one
 * carries the name and version the person saw, so a change by someone else is
 * refused instead of overwritten.
 */
export function configurationRequest(
  action: AlertConfigurationBulkRequest["action"],
  records: ReadonlyArray<{ id: string; name: string; updated_at: string }>,
): AlertConfigurationBulkRequest {
  return {
    action,
    confirmed: true,
    items: records.map((record) => ({
      id: record.id,
      reviewed_name: record.name,
      expected_updated_at: record.updated_at,
    })),
  };
}
