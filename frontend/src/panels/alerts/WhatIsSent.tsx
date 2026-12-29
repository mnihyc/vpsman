import { CodeBlock } from "../../ui/display";
import { Disclosure } from "../../ui/page";

/** The request a destination receives, for whoever builds the other side. */
export function WhatIsSent() {
  return (
    <Disclosure label="What is sent">
      <div className="alertPreview">
        <p className="muted">
          A POST request with this JSON, one for each alert.
        </p>
        <CodeBlock copyLabel="Copy example">{EXAMPLE}</CodeBlock>
      </div>
    </Disclosure>
  );
}

const EXAMPLE = `{
  "schema": "vpsman.fleet_alert.webhook_delivery.v1",
  "delivery": {
    "id": "...",
    "channel_id": "...",
    "channel_name": "Production alerts",
    "alert_id": "...",
    "alert_severity": "warning",
    "alert_category": "backup",
    "dedupe_key": "fleet-alert-notification:...",
    "attempt": 1,
    "created_at": "2026-08-05T00:00:00Z"
  },
  "payload": {
    "schema": "vpsman.fleet_alert.notification.v1",
    "channel": {
      "id": "...",
      "name": "Production alerts",
      "scope_kind": "global",
      "scope_value": null,
      "delivery_kind": "webhook",
      "target": "https://alerts.example.net/vpsman"
    },
    "alert": {
      "id": "policy-alert:...",
      "record_kind": "event",
      "severity": "warning",
      "category": "backup",
      "target_kind": "backup_request",
      "target_id": "backup-request-id",
      "client_id": "v-1",
      "title": "Backup request failed",
      "detail": "Backup request reached execution_failed",
      "status": "execution_failed",
      "evidence": {},
      "observed_at": "2026-08-05T00:00:00Z",
      "lifecycle": {
        "state": "persisting",
        "trigger_generation": 1,
        "triggered_at": "2026-08-05T00:00:00Z",
        "last_confirmed_at": "2026-08-05T00:02:00Z",
        "resolved_at": null,
        "resolution_reason": null,
        "resolution_note": null,
        "resolution_actor_id": null
      },
      "operator_state": "open",
      "muted_until_unix": null,
      "escalation_level": 0,
      "state_reason": null,
      "state_actor_id": null,
      "state_updated_at": null
    }
  }
}`;
