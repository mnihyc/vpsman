import type { Page, Route } from "@playwright/test";
import type {
  CreateMonitoringShareRequest,
  MonitoringShareView,
  PublicMonitoringCardView,
  PublicMonitoringDataView,
  PublicMonitoringDetailView,
  PublicMonitoringShareView,
  UpdateMonitoringShareRequest,
} from "../../src/types";

/* Shared pages in the console ---------------------------------------------------- */

export const activeShareId = "11111111-1111-4111-8111-111111111111";
export const createdShareId = "44444444-4444-4444-8444-444444444444";

export type SharedPagesApi = {
  /** The next list reads fail this many times. */
  failReads: number;
  /** Everything that changes something, in order, and every link asked for. */
  requests: Array<{ body: unknown; method: string; path: string }>;
};

/** Three pages, one of each state, that remember what is done to them. */
export async function installSharedPagesApiMock(
  page: Page,
): Promise<SharedPagesApi> {
  const api: SharedPagesApi = { failReads: 0, requests: [] };
  const now = Date.now();
  let shares: MonitoringShareView[] = [
    shareFixture({
      createdAt: new Date(now - 2 * 60 * 60 * 1_000).toISOString(),
      expiresAt: new Date(now + 24 * 60 * 60 * 1_000).toISOString(),
      id: activeShareId,
      lastVisitedAt: new Date(now - 30 * 60 * 1_000).toISOString(),
      name: "Customer status",
      status: "active",
      targetClientIds: ["agent-sfo-01"],
      targetUpdateAvailable: true,
      visitorCount: 2,
    }),
    shareFixture({
      createdAt: new Date(now - 3 * 24 * 60 * 60 * 1_000).toISOString(),
      expiresAt: new Date(now - 2 * 24 * 60 * 60 * 1_000).toISOString(),
      id: "22222222-2222-4222-8222-222222222222",
      name: "Expired handoff",
      status: "expired",
    }),
    {
      ...shareFixture({
        createdAt: new Date(now - 4 * 24 * 60 * 60 * 1_000).toISOString(),
        expiresAt: new Date(now + 24 * 60 * 60 * 1_000).toISOString(),
        id: "33333333-3333-4333-8333-333333333333",
        name: "Revoked wall",
        status: "revoked",
      }),
      revoked_at: new Date(now - 24 * 60 * 60 * 1_000).toISOString(),
    },
  ];

  await page.route(
    /\/api\/v1\/monitoring-shares(?:\/[^?]*)?(?:\?.*)?$/,
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      if (method !== "GET" || url.pathname.endsWith("/url")) {
        api.requests.push({
          body: method === "GET" ? null : request.postDataJSON(),
          method,
          path: url.pathname,
        });
      }
      if (url.pathname === "/api/v1/monitoring-shares" && method === "GET") {
        if (api.failReads > 0) {
          api.failReads -= 1;
          // Slow enough to see what is possible while the answer is awaited.
          await new Promise((resolve) => setTimeout(resolve, 250));
          await route.abort("failed");
          return;
        }
        const limit = Number(url.searchParams.get("limit") ?? "100");
        const offset = Number(url.searchParams.get("offset") ?? "0");
        await json(route, shares.slice(offset, offset + limit));
        return;
      }
      if (url.pathname === "/api/v1/monitoring-shares" && method === "POST") {
        const body = request.postDataJSON() as CreateMonitoringShareRequest;
        const created = shareFixture({
          createdAt: new Date().toISOString(),
          expiresAt: new Date(
            Date.now() + body.expires_in_secs * 1_000,
          ).toISOString(),
          id: createdShareId,
          name: body.name,
          status: "active",
          targetUpdateEvidenceAvailable: false,
        });
        created.selector_expression = body.selector_expression ?? "*";
        created.target_client_ids = body.target_client_ids ?? [];
        created.target_count = created.target_client_ids.length;
        created.visibility = {
          billing: Boolean(body.visibility.billing),
          detail_history: Boolean(body.visibility.detail_history),
          identity_context: Boolean(body.visibility.identity_context),
          network: Boolean(body.visibility.network),
          ping: Boolean(body.visibility.ping),
          resources: Boolean(body.visibility.resources),
          system_information: Boolean(body.visibility.system_information),
          traffic: Boolean(body.visibility.traffic),
        };
        shares = [created, ...shares];
        await json(route, {
          fragment_path: `#/share/${createdShareId}/public-url-secret`,
          share: created,
        });
        return;
      }
      const editMatch = url.pathname.match(
        /^\/api\/v1\/monitoring-shares\/([^/]+)$/,
      );
      if (editMatch && method === "PUT") {
        const shareId = decodeURIComponent(editMatch[1]);
        const body = request.postDataJSON() as UpdateMonitoringShareRequest;
        const existing = shares.find((share) => share.id === shareId);
        if (!existing) {
          await route.fulfill({
            body: JSON.stringify({ error: "monitoring_share_not_found" }),
            contentType: "application/json",
            status: 404,
          });
          return;
        }
        if (
          existing.status !== "active" ||
          existing.revoked_at ||
          body.expected_updated_at !== existing.updated_at
        ) {
          await route.fulfill({
            body: JSON.stringify({ error: "monitoring_share_preview_stale" }),
            contentType: "application/json",
            status: 409,
          });
          return;
        }
        const currentTargets = new Set(existing.target_client_ids);
        const nextTargetIds = [...new Set(body.target_client_ids)].sort();
        const nextTargets = new Set(nextTargetIds);
        const visibility = {
          billing: Boolean(body.visibility.billing),
          detail_history: Boolean(body.visibility.detail_history),
          identity_context: Boolean(body.visibility.identity_context),
          network: Boolean(body.visibility.network),
          ping: Boolean(body.visibility.ping),
          resources: Boolean(body.visibility.resources),
          system_information: Boolean(body.visibility.system_information),
          traffic: Boolean(body.visibility.traffic),
        };
        const change = {
          added_client_ids: nextTargetIds.filter(
            (clientId) => !currentTargets.has(clientId),
          ),
          name: body.name.trim(),
          previous_name: existing.name,
          previous_selector_expression: existing.selector_expression,
          previous_visibility: existing.visibility,
          removed_client_ids: existing.target_client_ids.filter(
            (clientId) => !nextTargets.has(clientId),
          ),
          selector_expression: body.selector_expression.trim(),
          share_id: shareId,
          unchanged_count: existing.target_client_ids.filter((clientId) =>
            nextTargets.has(clientId),
          ).length,
          visibility,
        };
        const previewHash = `shared-view-definition-preview-${shareId}`;
        if (!body.confirmed) {
          await json(route, {
            applied: false,
            change,
            preview_hash: previewHash,
            share: null,
          });
          return;
        }
        if (body.preview_hash !== previewHash) {
          await route.fulfill({
            body: JSON.stringify({ error: "monitoring_share_preview_stale" }),
            contentType: "application/json",
            status: 409,
          });
          return;
        }
        const updated = {
          ...existing,
          name: change.name,
          selector_expression: change.selector_expression,
          target_client_ids: nextTargetIds,
          target_count: nextTargetIds.length,
          target_update_available: false,
          target_update_evidence_available: true,
          updated_at: new Date().toISOString(),
          visibility,
        };
        shares = shares.map((share) =>
          share.id === updated.id ? updated : share,
        );
        await json(route, {
          applied: true,
          change,
          preview_hash: previewHash,
          share: updated,
        });
        return;
      }
      if (
        url.pathname === `/api/v1/monitoring-shares/${activeShareId}/url` &&
        method === "GET"
      ) {
        await json(route, {
          fragment_path: `#/share/${activeShareId}/customer-status-secret`,
        });
        return;
      }
      if (
        url.pathname === "/api/v1/monitoring-shares/update-targets" &&
        method === "POST"
      ) {
        const body = request.postDataJSON() as {
          confirmed?: boolean;
          preview_hash?: string;
          share_ids: string[];
        };
        const selected = new Set(body.share_ids);
        const changes = shares
          .filter((share) => selected.has(share.id))
          .map((share) => ({
            added_client_ids:
              share.id === activeShareId ? ["agent-fra-02"] : [],
            removed_client_ids: [],
            selector_expression: share.selector_expression,
            share_id: share.id,
            share_name: share.name,
            unchanged_count: share.target_client_ids.length,
          }));
        const previewHash = "shared-view-target-preview";
        if (!body.confirmed) {
          await json(route, {
            applied: false,
            changes,
            preview_hash: previewHash,
            revisions: [],
          });
          return;
        }
        if (body.preview_hash !== previewHash) {
          await route.fulfill({
            body: JSON.stringify({ error: "monitoring_share_preview_stale" }),
            contentType: "application/json",
            status: 409,
          });
          return;
        }
        shares = shares.map((share) =>
          selected.has(share.id) && share.id === activeShareId
            ? {
                ...share,
                target_client_ids: ["agent-sfo-01", "agent-fra-02"],
                target_count: 2,
                target_update_available: false,
                target_update_evidence_available: true,
                updated_at: new Date().toISOString(),
              }
            : share,
        );
        await json(route, {
          applied: true,
          changes,
          preview_hash: previewHash,
          revisions: shares
            .filter((share) => selected.has(share.id))
            .map((share) => ({
              share_id: share.id,
              target_client_ids: share.target_client_ids,
              target_count: share.target_count,
              target_update_available: share.target_update_available,
              target_update_evidence_available:
                share.target_update_evidence_available,
              updated_at: share.updated_at,
            })),
        });
        return;
      }
      if (
        url.pathname === "/api/v1/monitoring-shares/extend" &&
        method === "POST"
      ) {
        const body = request.postDataJSON() as {
          extend_by_secs: number;
          share_ids: string[];
        };
        const selected = new Set(body.share_ids);
        shares = shares.map((share) =>
          selected.has(share.id)
            ? {
                ...share,
                expires_at: new Date(
                  timestamp(share.expires_at) + body.extend_by_secs * 1_000,
                ).toISOString(),
                updated_at: new Date().toISOString(),
              }
            : share,
        );
        await json(route, {
          shares: shares.filter((share) => selected.has(share.id)),
        });
        return;
      }
      if (
        url.pathname === "/api/v1/monitoring-shares/revoke" &&
        method === "POST"
      ) {
        const body = request.postDataJSON() as { share_ids: string[] };
        const selected = new Set(body.share_ids);
        const revokedAt = new Date().toISOString();
        shares = shares.map((share) =>
          selected.has(share.id)
            ? {
                ...share,
                revoked_at: revokedAt,
                status: "revoked",
                updated_at: revokedAt,
              }
            : share,
        );
        await json(route, {
          shares: shares.filter((share) => selected.has(share.id)),
        });
        return;
      }
      await route.fallback();
    },
  );
  return api;
}

/* The public page -------------------------------------------------------------------- */

export const publicShareId = "55555555-5555-4555-8555-555555555555";
export const publicShareSecret = "public-test-secret";
export const publicClientKey = "shared-edge-key";

/** What a visitor gets. Every option turns on one situation. */
export async function installPublicPageApiMock(
  page: Page,
  {
    annualBilling = false,
    cardCount = 1,
    detailAllowed = true,
    diskUnavailable = false,
    directionalUnlimited = false,
    duplicateSortNames = false,
    edgeCases = false,
    identityContext = false,
    metricSortContract = false,
    mixedTrafficQuotas = false,
    nearQuota = false,
    networkRateExpected = true,
    noResetTraffic = false,
    pingLatencyMs = 18.5,
    pingLossRatio = 0,
    pingStateCoverage = false,
    pingTargetName = "Customer gateway",
    projectionDelayMs,
    projectionDelayTrafficOnly = false,
    retainTrafficHistory = false,
    supplementalVisibility = edgeCases,
    tieredHistory = false,
    trafficOnlyOldCustom = false,
    trafficConfigured = true,
  }: {
    annualBilling?: boolean;
    cardCount?: number;
    detailAllowed?: boolean;
    diskUnavailable?: boolean;
    directionalUnlimited?: boolean;
    duplicateSortNames?: boolean;
    edgeCases?: boolean;
    identityContext?: boolean;
    metricSortContract?: boolean;
    mixedTrafficQuotas?: boolean;
    nearQuota?: boolean;
    networkRateExpected?: boolean;
    noResetTraffic?: boolean;
    pingLatencyMs?: number | null;
    pingLossRatio?: number | null;
    pingStateCoverage?: boolean;
    pingTargetName?: string;
    projectionDelayMs?: number;
    projectionDelayTrafficOnly?: boolean;
    retainTrafficHistory?: boolean;
    supplementalVisibility?: boolean;
    tieredHistory?: boolean;
    trafficOnlyOldCustom?: boolean;
    trafficConfigured?: boolean;
  } = {},
) {
  const now = Date.now();
  const observedAt = new Date(now - 10_000).toISOString();
  const minute = Math.floor(now / 60_000) * 60;
  const rangeStart = minute - 14 * 60;
  const rangeEnd = minute;
  const share: PublicMonitoringShareView = {
    expires_at: new Date(now + 24 * 60 * 60 * 1_000).toISOString(),
    id: publicShareId,
    name: "Customer network view",
    target_count: cardCount,
    visibility: {
      billing: supplementalVisibility,
      detail_history: detailAllowed,
      identity_context: identityContext,
      network: !projectionDelayTrafficOnly,
      ping: !projectionDelayTrafficOnly,
      resources: false,
      system_information: supplementalVisibility,
      traffic: true,
    },
  };
  const card: PublicMonitoringCardView = {
    client_key: publicClientKey,
    display_name: "Shared edge",
    projection_checked_at:
      projectionDelayMs === undefined ? undefined : new Date(now).toISOString(),
    projection_pending_since:
      projectionDelayMs === undefined
        ? undefined
        : new Date(now - projectionDelayMs).toISOString(),
    product_name: identityContext ? "Storage-Box 4" : undefined,
    network: {
      observed_at: networkRateExpected ? observedAt : null,
      rate_expected: networkRateExpected,
      rx_bps: networkRateExpected ? 1_024_000 : null,
      tx_bps: networkRateExpected ? 512_000 : null,
    },
    network_history: networkRateExpected
      ? [
          {
            bucket_secs: 60,
            bucket_start: new Date(rangeStart * 1_000).toISOString(),
            rx_bps: 900_000,
            tx_bps: 450_000,
          },
          {
            bucket_secs: 60,
            bucket_start: new Date(rangeEnd * 1_000).toISOString(),
            rx_bps: 1_024_000,
            tx_bps: 512_000,
          },
        ]
      : [],
    primary_ping: {
      checked_at: observedAt,
      latency_avg_ms: pingLatencyMs,
      loss_ratio: pingLossRatio,
      state: "ok",
      status: "ok",
      target_name: pingTargetName,
    },
    primary_ping_history: [
      {
        bucket_secs: 60,
        bucket_start: new Date(rangeStart * 1_000).toISOString(),
        checked_at: new Date(rangeStart * 1_000).toISOString(),
        latency_avg_ms: 19,
        loss_ratio: 0,
        sample_count: 3,
        success_count: 3,
        status: "ok",
        target_name: pingTargetName,
      },
      {
        bucket_secs: 60,
        bucket_start: new Date(rangeEnd * 1_000).toISOString(),
        checked_at: observedAt,
        latency_avg_ms: pingLatencyMs,
        loss_ratio: pingLossRatio ?? 0,
        sample_count: 3,
        success_count: pingLatencyMs === null ? 0 : 3,
        status: "ok",
        target_name: pingTargetName,
      },
    ],
    status: "online",
    tags: identityContext
      ? [
          "country:US",
          "provider:Northwind",
          "provider:Transit",
          "region:Virginia",
        ]
      : undefined,
    traffic: {
      configured: true,
      reset_day: 14,
      cycle_end: new Date(now + 20 * 24 * 60 * 60 * 1_000).toISOString(),
      cycle_percent: 25,
      cycle_start: new Date(now - 10 * 24 * 60 * 60 * 1_000).toISOString(),
      diagnostic_rx_bytes: 2_000,
      diagnostic_total_bytes: 3_000,
      diagnostic_tx_bytes: 1_000,
      observed_at: observedAt,
      quota_total_bytes: 12_000,
      rx_bytes: 2_000,
      state: "ok",
      total_bytes: 3_000,
      tx_bytes: 1_000,
    },
  };
  if (card.traffic && !trafficConfigured) {
    card.traffic = {
      configured: false,
      state: "unconfigured",
    };
  }
  if (edgeCases) {
    share.visibility.resources = true;
    card.billing = {
      cycle: "15",
      disabled: false,
      display: "35.00 ¥/m",
      period_code: "m",
    };
    card.system_information = {
      architecture: "x86_64",
      cpu_model: "AMD EPYC 7B13",
      kernel_release: "6.12.38-amd64",
      os_name: "Debian GNU/Linux 13",
      reported_at: observedAt,
      uptime_observed_at: observedAt,
      uptime_secs: 8 * 24 * 60 * 60 + 3 * 60 * 60,
      virtualization: "kvm",
    };
    const resources = {
      bucket_secs: 60,
      bucket_start: new Date(rangeEnd * 1_000).toISOString(),
      connections_observed_at: observedAt,
      cpu_cores: 4,
      cpu_usage_avg: 0.24,
      disk_available_bytes: 60_000_000_000,
      disk_sample_count: diskUnavailable ? 0 : 1,
      disk_total_bytes: 100_000_000_000,
      disk_used_ratio_avg: 0.4,
      load_1: 0.8,
      load_5: 0.7,
      load_15: 0.6,
      memory_available_bytes: 6_000_000_000,
      memory_total_bytes: 8_000_000_000,
      memory_used_ratio_avg: 0.25,
      observed_at: observedAt,
      sample_count: 1,
      swap_available_bytes: 1_500_000_000,
      swap_sample_count: 1,
      swap_total_bytes: 2_000_000_000,
      swap_used_ratio_avg: 0.25,
      tcp_sockets: 37,
      udp_sockets: 4,
    };
    card.resources = resources;
    card.resource_history = [resources];
    if (card.traffic) {
      delete card.traffic.cycle_percent;
      card.traffic.quota_total_bytes = -1;
    }
    if (card.primary_ping) {
      card.primary_ping.state = "disabled";
      card.primary_ping.status = "ok";
    }
  }
  if (mixedTrafficQuotas && card.traffic) {
    card.traffic.cycle_percent = 125;
    card.traffic.quota_rx_bytes = 4_000;
    card.traffic.quota_total_bytes = -1;
    card.traffic.quota_tx_bytes = 800;
    card.traffic.rx_bytes = 0;
    card.traffic.total_bytes = 1_000;
    card.traffic.tx_bytes = 1_000;
  }
  if (nearQuota && card.traffic) {
    card.traffic.cycle_percent = 80;
    card.traffic.quota_total_bytes = 12_000;
    card.traffic.rx_bytes = 6_400;
    card.traffic.total_bytes = 9_600;
    card.traffic.tx_bytes = 3_200;
  }
  if (directionalUnlimited && card.traffic) {
    delete card.traffic.cycle_percent;
    card.traffic.quota_total_bytes = undefined;
    card.traffic.quota_tx_bytes = -1;
    card.traffic.rx_bytes = 0;
    card.traffic.total_bytes = 1_000;
    card.traffic.tx_bytes = 1_000;
  }
  if (annualBilling) {
    share.visibility.billing = true;
    card.billing = {
      cycle: "06-15",
      disabled: false,
      display: "120.00 USD/y",
      period_code: "y",
    };
  }
  if (noResetTraffic && card.traffic) {
    card.traffic.reset_day = -1;
    delete card.traffic.cycle_start;
    delete card.traffic.cycle_end;
  }
  if (trafficOnlyOldCustom) {
    share.visibility.network = false;
    share.visibility.ping = false;
    card.network = undefined;
    card.network_history = undefined;
    card.primary_ping = undefined;
    card.primary_ping_history = undefined;
  }
  const detail: PublicMonitoringDetailView = {
    client_key: publicClientKey,
    network: card.network_history,
    ping: card.primary_ping_history,
    ping_targets: card.primary_ping ? [card.primary_ping] : [],
    range: {
      end_unix: rangeEnd,
      effective_points: tieredHistory ? 4 : 2,
      effective_resolution_secs: tieredHistory ? 300 : 60,
      points: 2,
      requested_step_secs: 60,
      resolutions: {
        network: tieredHistory ? 300 : 60,
        ping: tieredHistory ? 300 : 60,
        resources: tieredHistory ? 300 : 60,
        traffic: 60,
      },
      source: tieredHistory ? "retained" : "raw",
      start_unix: rangeStart,
      step_secs: tieredHistory ? 300 : 60,
      window: "15m",
    },
    traffic: [
      {
        bucket_secs: 60,
        bucket_start: new Date(rangeStart * 1_000).toISOString(),
        reset_count: 0,
        rx_bytes: 1_000,
        sample_count: 1,
        total_bytes: 1_500,
        tx_bytes: 500,
      },
      {
        bucket_secs: 60,
        bucket_start: new Date(rangeEnd * 1_000).toISOString(),
        reset_count: 0,
        rx_bytes: 2_000,
        sample_count: 1,
        total_bytes: 3_000,
        tx_bytes: 1_000,
      },
    ],
  };
  if (trafficOnlyOldCustom) {
    detail.network = undefined;
    detail.ping = undefined;
    detail.ping_targets = undefined;
    detail.resources = undefined;
    const halfHour = 30 * 60;
    const oldEnd =
      Math.floor((Math.floor(now / 1_000) - 20 * 24 * 60 * 60) / halfHour) *
      halfHour;
    const oldStart = oldEnd - 60 * 60;
    detail.range = {
      ...detail.range,
      effective_points: 3,
      effective_resolution_secs: halfHour,
      end_unix: oldEnd,
      resolutions: {
        network: halfHour,
        ping: halfHour,
        resources: halfHour,
        traffic: 60,
      },
      source: "retained",
      start_unix: oldStart,
      step_secs: halfHour,
      window: "custom",
    };
    detail.traffic = [oldStart, oldStart + halfHour, oldEnd].map(
      (bucket, index) => ({
        bucket_secs: halfHour,
        bucket_start: new Date(bucket * 1_000).toISOString(),
        reset_count: 0,
        rx_bytes: 1_000 + index * 100,
        sample_count: 30,
        total_bytes: 1_500 + index * 150,
        tx_bytes: 500 + index * 50,
      }),
    );
  }
  if (edgeCases) {
    const visualBuckets = Array.from(
      { length: 15 },
      (_, index) => rangeEnd - (14 - index) * 60,
    );
    const resourceBase = card.resources!;
    card.resource_history = visualBuckets.map((bucket, index) => ({
      ...resourceBase,
      bucket_start: new Date(bucket * 1_000).toISOString(),
      cpu_usage_avg: 0.2 + Math.sin(index / 3) * 0.08,
      load_1: 0.7 + Math.sin(index / 4) * 0.18,
      load_5: 0.65 + Math.sin(index / 5) * 0.12,
      load_15: 0.6 + Math.sin(index / 6) * 0.08,
      memory_available_bytes: 6_000_000_000 - Math.sin(index / 4) * 300_000_000,
      memory_used_ratio_avg:
        1 -
        (6_000_000_000 - Math.sin(index / 4) * 300_000_000) /
          resourceBase.memory_total_bytes,
      swap_available_bytes:
        index === visualBuckets.length - 1
          ? 0
          : resourceBase.swap_available_bytes,
      swap_sample_count: index === visualBuckets.length - 1 ? 0 : 1,
      swap_total_bytes:
        index === visualBuckets.length - 1 ? 0 : resourceBase.swap_total_bytes,
      swap_used_ratio_avg:
        index === visualBuckets.length - 1
          ? undefined
          : resourceBase.swap_used_ratio_avg,
      tcp_sockets: 37 + Math.round(Math.sin(index / 3) * 5),
      udp_sockets: 4 + Math.round(Math.cos(index / 4)),
    }));
    card.network_history = visualBuckets.map((bucket, index) => ({
      bucket_secs: 60,
      bucket_start: new Date(bucket * 1_000).toISOString(),
      rx_bps: 900_000 + Math.sin(index / 2) * 180_000,
      tx_bps: 450_000 + Math.cos(index / 3) * 90_000,
    }));
    const primaryHistory = visualBuckets.map((bucket, index) => ({
      bucket_secs: 60,
      bucket_start: new Date(bucket * 1_000).toISOString(),
      checked_at: new Date(bucket * 1_000).toISOString(),
      latency_avg_ms: (pingLatencyMs ?? 18.5) + Math.sin(index / 3) * 2.5,
      loss_ratio: index % 8 === 0 ? 0.03 : 0,
      sample_count: 3,
      success_count: 3,
      status: "ok",
      target_name: pingTargetName,
    }));
    card.primary_ping_history = primaryHistory;
    const secondaryTargets: NonNullable<
      PublicMonitoringDetailView["ping_targets"]
    > = [
      {
        checked_at: observedAt,
        latency_avg_ms: 42,
        loss_ratio: 0,
        state: "ok",
        status: "ok",
        target_name: "Regional transit",
      },
      {
        checked_at: observedAt,
        latency_avg_ms: 86,
        loss_ratio: 0.04,
        state: "degraded",
        status: "degraded",
        target_name: "Backup resolver",
      },
    ];
    detail.range = {
      ...detail.range,
      points: visualBuckets.length,
      start_unix: visualBuckets[0],
    };
    detail.resources = card.resource_history;
    detail.network = card.network_history;
    detail.traffic = visualBuckets.map((bucket, index) => ({
      bucket_secs: 60,
      bucket_start: new Date(bucket * 1_000).toISOString(),
      reset_count: 0,
      rx_bytes: 2_000 + index * 80,
      sample_count: 1,
      total_bytes: 3_000 + index * 120,
      tx_bytes: 1_000 + index * 40,
    }));
    detail.ping_targets = [
      ...(card.primary_ping ? [card.primary_ping] : []),
      ...secondaryTargets,
    ];
    detail.ping = [
      ...primaryHistory,
      ...secondaryTargets.flatMap((target, targetIndex) =>
        visualBuckets.map((bucket, index) => ({
          bucket_secs: 60,
          bucket_start: new Date(bucket * 1_000).toISOString(),
          checked_at: new Date(bucket * 1_000).toISOString(),
          latency_avg_ms:
            (target.latency_avg_ms ?? 0) + Math.sin(index / 4) * 4,
          loss_ratio:
            targetIndex === 1 && index % 6 === 0
              ? 0.08
              : (target.loss_ratio ?? 0),
          sample_count: 3,
          success_count: 3,
          status: target.status ?? target.state,
          target_name: target.target_name,
        })),
      ),
    ];
    card.resources = {
      ...card.resources!,
      disk_available_bytes: 30_000_000_000,
      disk_total_bytes: 50_000_000_000,
      memory_available_bytes: 3_000_000_000,
      memory_total_bytes: 4_000_000_000,
      swap_available_bytes: 0,
      swap_sample_count: 0,
      swap_total_bytes: 0,
      swap_used_ratio_avg: undefined,
    };
  }
  if (!trafficConfigured && !retainTrafficHistory) {
    detail.traffic = undefined;
  }
  const cardProfiles = [
    ["Shared edge", "US", "Northwind", "Virginia"],
    ["Frankfurt build", "DE", "Hetzner", "Frankfurt"],
    ["Tokyo relay", "JP", "Vultr", "Tokyo"],
    ["New York API", "US", "Linode", "New York"],
    ["Sydney backup", "AU", "OVH", "Sydney"],
    ["London cache", "GB", "Hetzner", "London"],
    ["Mumbai worker", "IN", "Vultr", "Mumbai"],
    ["Toronto transit", "CA", "Linode", "Toronto"],
  ] as const;
  const cards = Array.from({ length: cardCount }, (_, index) => {
    if (index === 0) return card;
    const [displayName, country, provider, region] =
      cardProfiles[index % cardProfiles.length];
    const status = index === 6 ? "offline" : "online";
    const resource = card.resources
      ? {
          ...card.resources,
          cpu_usage_avg: Math.min(0.95, 0.18 + index * 0.09),
          load_1: card.resources.load_1 + index * 0.16,
          memory_available_bytes:
            card.resources.memory_available_bytes - index * 240_000_000,
          memory_used_ratio_avg:
            1 -
            (card.resources.memory_available_bytes - index * 240_000_000) /
              card.resources.memory_total_bytes,
          tcp_sockets: (card.resources.tcp_sockets ?? 30) + index * 7,
          udp_sockets: (card.resources.udp_sockets ?? 4) + index,
        }
      : undefined;
    const primaryPing =
      pingStateCoverage && index === 2
        ? undefined
        : card.primary_ping
          ? {
              ...card.primary_ping,
              latency_avg_ms:
                (card.primary_ping.latency_avg_ms ?? 18) + index * 6,
              loss_ratio:
                pingStateCoverage && index === 1
                  ? 0.2
                  : card.primary_ping.loss_ratio,
              state:
                (pingStateCoverage && index === 1) ||
                (!pingStateCoverage && index === 4)
                  ? "degraded"
                  : "ok",
              status:
                (pingStateCoverage && index === 1) ||
                (!pingStateCoverage && index === 4)
                  ? "degraded"
                  : "ok",
              target_name: pingStateCoverage
                ? index === 1
                  ? "Fixture degraded gateway"
                  : "Fixture healthy gateway"
                : card.primary_ping.target_name,
            }
          : undefined;
    return {
      ...card,
      client_key: `${publicClientKey}-${index + 1}`,
      display_name: displayName,
      product_name: identityContext ? `${provider} plan` : undefined,
      network: card.network
        ? {
            ...card.network,
            rx_bps: (card.network.rx_bps ?? 0) + index * 180_000,
            tx_bps: (card.network.tx_bps ?? 0) + index * 70_000,
          }
        : undefined,
      primary_ping: primaryPing,
      primary_ping_history:
        pingStateCoverage && index === 2 ? [] : card.primary_ping_history,
      resources: resource,
      status,
      tags: identityContext
        ? [`country:${country}`, `provider:${provider}`, `region:${region}`]
        : undefined,
      traffic: card.traffic?.configured
        ? {
            ...card.traffic,
            cycle_percent: 20 + index * 8,
            quota_total_bytes: 1_000_000,
            total_bytes: (card.traffic.total_bytes ?? 0) + index * 50_000,
          }
        : card.traffic,
    };
  });
  if (duplicateSortNames && cards.length >= 3) {
    cards[1] = { ...cards[1], display_name: "Duplicate node" };
    cards[2] = { ...cards[2], display_name: "Duplicate node" };
  }
  if (metricSortContract && cards.length >= 4) {
    const profiles = [
      {
        connections: 0,
        cores: 1,
        cpu: 0,
        diskRatio: 0,
        diskTotal: 100,
        load: 0,
        memoryRatio: 0,
        memoryTotal: 100,
        network: 0,
        trafficConfigured: false,
        trafficRatio: null,
        trafficRaw: 0,
        unlimitedTraffic: false,
      },
      {
        connections: 2,
        cores: 2,
        cpu: 0.1,
        diskRatio: 0.05,
        diskTotal: 200,
        load: 0.1,
        memoryRatio: 0.05,
        memoryTotal: 200,
        network: 10,
        trafficConfigured: true,
        trafficRatio: null,
        trafficRaw: 900,
        unlimitedTraffic: true,
      },
      {
        connections: 10,
        cores: 4,
        cpu: 0.9,
        diskRatio: 0.2,
        diskTotal: 10_000,
        load: 2,
        memoryRatio: 0.4,
        memoryTotal: 1_000,
        network: 100,
        trafficConfigured: true,
        trafficRatio: 90,
        trafficRaw: 100,
        unlimitedTraffic: false,
      },
      {
        connections: 50,
        cores: 1,
        cpu: 0.5,
        diskRatio: 0.8,
        diskTotal: 1_000,
        load: 1.5,
        memoryRatio: 0.1,
        memoryTotal: 10_000,
        network: 500,
        trafficConfigured: true,
        trafficRatio: 50,
        trafficRaw: 500,
        unlimitedTraffic: false,
      },
    ] as const;
    const names = [
      "A No traffic online",
      "B Unlimited stale",
      "C Ratio leader",
      "D Raw leader",
    ];
    for (let index = 0; index < profiles.length; index += 1) {
      const profile = profiles[index];
      const existing = cards[index];
      if (!existing) continue;
      const resource = card.resources!;
      cards[index] = {
        ...existing,
        display_name: names[index],
        network: {
          observed_at: observedAt,
          rate_expected: true,
          rx_bps: profile.network / 2,
          tx_bps: profile.network / 2,
        },
        primary_ping: undefined,
        resources: {
          ...resource,
          connections_observed_at: observedAt,
          cpu_cores: profile.cores,
          cpu_usage_avg: profile.cpu,
          disk_available_bytes: profile.diskTotal * (1 - profile.diskRatio),
          disk_sample_count: 1,
          disk_total_bytes: profile.diskTotal,
          disk_used_ratio_avg: profile.diskRatio,
          load_1: profile.load,
          memory_available_bytes:
            profile.memoryTotal * (1 - profile.memoryRatio),
          memory_total_bytes: profile.memoryTotal,
          memory_used_ratio_avg: profile.memoryRatio,
          observed_at: observedAt,
          tcp_sockets: Math.max(0, profile.connections - 1),
          udp_sockets: Math.min(1, profile.connections),
        },
        status: index === 1 ? "stale" : "online",
        traffic: profile.trafficConfigured
          ? {
              configured: true,
              cycle_percent: profile.trafficRatio ?? undefined,
              quota_total_bytes: profile.unlimitedTraffic ? -1 : 1_000,
              reset_day: 14,
              rx_bytes: Math.floor(profile.trafficRaw / 2),
              state: "ok",
              total_bytes: profile.trafficRaw,
              tx_bytes: Math.ceil(profile.trafficRaw / 2),
            }
          : { configured: false, state: "unconfigured" },
      };
    }
  }

  await page.route(
    /\/api\/v1\/public\/monitoring-shares\/[^/?]+\/(?:bootstrap|data)(?:\?.*)?$/,
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.headers()["x-vpsman-share-token"] !== publicShareSecret) {
        await route.fulfill({
          body: JSON.stringify({ error: "monitoring_share_not_found" }),
          contentType: "application/json",
          status: 404,
        });
        return;
      }
      if (url.pathname.endsWith("/bootstrap")) {
        await json(route, {
          share,
          visitor_id: "66666666-6666-4666-8666-666666666666",
        });
        return;
      }
      const response: PublicMonitoringDataView = {
        cards: url.searchParams.get("include_cards") === "false" ? [] : cards,
        detail:
          url.searchParams.get("client_key") === publicClientKey
            ? detail
            : undefined,
        next_offset: null,
        offset: 0,
        share,
        total: cards.length,
      };
      await json(route, response);
    },
  );
}

export function shareFixture({
  createdAt,
  expiresAt,
  id,
  lastVisitedAt = null,
  name,
  status,
  targetClientIds = ["v-1"],
  targetUpdateAvailable = false,
  targetUpdateEvidenceAvailable = true,
  visitorCount = 0,
}: {
  createdAt: string;
  expiresAt: string;
  id: string;
  lastVisitedAt?: string | null;
  name: string;
  status: MonitoringShareView["status"];
  targetClientIds?: string[];
  targetUpdateAvailable?: boolean;
  targetUpdateEvidenceAvailable?: boolean;
  visitorCount?: number;
}): MonitoringShareView {
  return {
    created_at: createdAt,
    expires_at: expiresAt,
    id,
    created_by: "operator",
    first_visited_at: null,
    last_visited_at: lastVisitedAt,
    name,
    revoked_at: null,
    selector_expression: "*",
    status,
    target_client_ids: targetClientIds,
    target_count: targetClientIds.length,
    target_update_available: targetUpdateAvailable,
    target_update_evidence_available: targetUpdateEvidenceAvailable,
    updated_at: createdAt,
    visibility: {
      billing: false,
      detail_history: true,
      identity_context: false,
      network: true,
      ping: true,
      resources: true,
      system_information: false,
      traffic: true,
    },
    visitor_count: visitorCount,
  };
}

export async function json(route: Route, body: unknown) {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: "application/json",
    status: 200,
  });
}

function timestamp(value: string): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) && /^\d+$/.test(value)
    ? numeric * 1_000
    : new Date(value).getTime();
}
