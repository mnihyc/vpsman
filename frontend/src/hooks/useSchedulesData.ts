import type { AuthSession } from "../authSession";
import { useCallback, useRef, useState } from "react";
import { apiDelete, apiPost, apiPut, isApiUnauthorized } from "../api";
import { HISTORY_DETAIL_LIMIT } from "../constants";
import { readSchedules } from "../schedules/readSchedules";
import { assertOrderedOutcomes } from "../schedules/serverLists";
import { errorText } from "../errorText";
import {
  snapshotSourceAvailable,
  snapshotSourceError,
  type SnapshotSource,
} from "../homeSnapshot";
import type {
  BulkUpdateScheduleTargetsRequest,
  BulkUpdateScheduleTargetsResponse,
  CreateJobResponse,
  CreateScheduleRequest,
  DeferScheduleRequest,
  EventScheduleTemplatePreviewRequest,
  EventScheduleTemplatePreviewResponse,
  SchedulePrivilegeMutationRequest,
  ScheduleRecord,
  UpdateScheduleRequest,
} from "../types";

export function useSchedulesData(
  apiToken: AuthSession | null,
  onUnauthorized: () => void,
  onAuditChanged: () => Promise<void>,
  canRead: boolean,
  reconcilePlans: (
    changed: ReadonlyMap<string, ScheduleRecord>,
    removed?: string,
  ) => void,
) {
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [schedulesTruncated, setSchedulesTruncated] = useState(false);
  const [schedulesError, setSchedulesError] = useState<string | null>(null);
  const [schedulesLoading, setSchedulesLoading] = useState(false);
  /** The last read succeeded. */
  const [schedulesEvidenceAvailable, setSchedulesEvidenceAvailable] =
    useState(false);
  /** Was read at least once. The list stays when a later read fails. */
  const [schedulesKnown, setSchedulesKnown] = useState(false);
  const schedulesLoadGeneration = useRef(0);
  const currentApiToken = useRef(apiToken);
  currentApiToken.current = apiToken;

  const loadSchedules = useCallback(async () => {
    if (!apiToken || !canRead || currentApiToken.current !== apiToken) {
      return;
    }
    const generation = schedulesLoadGeneration.current + 1;
    schedulesLoadGeneration.current = generation;
    setSchedulesLoading(true);
    try {
      const records = await readSchedules(
        apiToken,
        () =>
          schedulesLoadGeneration.current === generation &&
          currentApiToken.current === apiToken,
      );
      if (
        schedulesLoadGeneration.current !== generation ||
        currentApiToken.current !== apiToken
      ) {
        return;
      }
      setSchedules(records);
      setSchedulesTruncated(false);
      setSchedulesEvidenceAvailable(true);
      setSchedulesKnown(true);
      setSchedulesError(null);
    } catch (error) {
      if (
        schedulesLoadGeneration.current !== generation ||
        currentApiToken.current !== apiToken
      ) {
        return;
      }
      if (isApiUnauthorized(error)) {
        onUnauthorized();
        setSchedulesEvidenceAvailable(false);
        setSchedulesKnown(false);
        setSchedules([]);
        setSchedulesTruncated(false);
        setSchedulesError("Operator login required");
        return;
      }
      setSchedulesEvidenceAvailable(false);
      setSchedulesError(errorText(error));
    } finally {
      if (
        schedulesLoadGeneration.current === generation &&
        currentApiToken.current === apiToken
      ) {
        setSchedulesLoading(false);
      }
    }
  }, [apiToken, canRead, onUnauthorized]);

  const beginHomeSchedulesHydration = useCallback(() => {
    setSchedulesLoading(true);
    return ++schedulesLoadGeneration.current;
  }, []);

  const hydrateHomeSchedules = useCallback(
    (generation: number, source: SnapshotSource<ScheduleRecord[]>) => {
      if (currentApiToken.current !== apiToken) {
        return;
      }
      if (schedulesLoadGeneration.current !== generation) {
        return;
      }
      if (snapshotSourceAvailable(source)) {
        setSchedules(source.data);
        setSchedulesTruncated(source.data.length >= HISTORY_DETAIL_LIMIT);
        setSchedulesKnown(true);
      }
      setSchedulesEvidenceAvailable(snapshotSourceAvailable(source));
      setSchedulesError(snapshotSourceError("Schedules", source));
      setSchedulesLoading(false);
    },
    [apiToken],
  );

  const createSchedule = useCallback(
    async (request: CreateScheduleRequest) => {
      await apiPost<ScheduleRecord>("/api/v1/schedules", apiToken, request);
      if (currentApiToken.current !== apiToken) {
        return;
      }
      await Promise.all([loadSchedules(), onAuditChanged()]);
    },
    [apiToken, loadSchedules, onAuditChanged],
  );

  const previewEventScheduleTemplate = useCallback(
    async (request: EventScheduleTemplatePreviewRequest) =>
      apiPost<EventScheduleTemplatePreviewResponse>(
        "/api/v1/schedules/preview-event-template",
        apiToken,
        request,
      ),
    [apiToken],
  );

  const updateSchedule = useCallback(
    async (scheduleId: string, request: UpdateScheduleRequest) => {
      await apiPut<ScheduleRecord>(
        `/api/v1/schedules/${scheduleId}`,
        apiToken,
        request,
      );
      if (currentApiToken.current !== apiToken) {
        return;
      }
      await Promise.all([loadSchedules(), onAuditChanged()]);
    },
    [apiToken, loadSchedules, onAuditChanged],
  );

  // Apply a committed change to both views. A background read that began
  // earlier must never put an old server list or a deleted plan back.
  const reconcile = useCallback(
    (changed: ReadonlyMap<string, ScheduleRecord>, removed?: string) => {
      schedulesLoadGeneration.current += 1;
      setSchedulesLoading(false);
      setSchedules((current) =>
        current.flatMap((schedule) => {
          if (schedule.id === removed) return [];
          const row = changed.get(schedule.id);
          return [
            row && row.definition_revision >= schedule.definition_revision
              ? row
              : schedule,
          ];
        }),
      );
      reconcilePlans(changed, removed);
    },
    [reconcilePlans],
  );

  const bulkUpdateScheduleTargets = useCallback(
    async (request: BulkUpdateScheduleTargetsRequest) => {
      const response = await apiPost<BulkUpdateScheduleTargetsResponse>(
        "/api/v1/schedules/update-targets",
        apiToken,
        request,
      );
      if (currentApiToken.current !== apiToken) {
        return response;
      }
      assertOrderedOutcomes(
        request.items.map(({ schedule_id }) => ({
          schedule: { id: schedule_id },
        })),
        response,
      );
      const updatedSchedules = new Map(
        response.outcomes.flatMap((outcome) =>
          outcome.status === "updated" && outcome.schedule
            ? [[outcome.schedule.id, outcome.schedule] as const]
            : [],
        ),
      );
      if (updatedSchedules.size) reconcile(updatedSchedules);
      await onAuditChanged();
      return response;
    },
    [apiToken, onAuditChanged, reconcile],
  );

  const changeTiming = useCallback(
    async (
      scheduleId: string,
      action: "enable" | "disable" | "defer",
      request: SchedulePrivilegeMutationRequest | DeferScheduleRequest,
    ) => {
      const row = await apiPost<ScheduleRecord>(
        `/api/v1/schedules/${scheduleId}/${action}`,
        apiToken,
        request,
      );
      if (currentApiToken.current !== apiToken) return;
      reconcile(new Map([[row.id, row]]));
      await onAuditChanged();
      return row;
    },
    [apiToken, onAuditChanged, reconcile],
  );
  const enableSchedule = useCallback(
    (id: string, request: SchedulePrivilegeMutationRequest) =>
      changeTiming(id, "enable", request),
    [changeTiming],
  );
  const disableSchedule = useCallback(
    (id: string, request: SchedulePrivilegeMutationRequest) =>
      changeTiming(id, "disable", request),
    [changeTiming],
  );
  const deferSchedule = useCallback(
    (id: string, request: DeferScheduleRequest) =>
      changeTiming(id, "defer", request),
    [changeTiming],
  );

  const applyScheduleNow = useCallback(
    async (scheduleId: string, request: SchedulePrivilegeMutationRequest) => {
      const response = await apiPost<CreateJobResponse>(
        `/api/v1/schedules/${scheduleId}/apply-now`,
        apiToken,
        request,
      );
      if (currentApiToken.current !== apiToken) {
        return response;
      }
      await Promise.all([loadSchedules(), onAuditChanged()]);
      return response;
    },
    [apiToken, loadSchedules, onAuditChanged],
  );

  const deleteSchedule = useCallback(
    async (scheduleId: string, request: SchedulePrivilegeMutationRequest) => {
      await apiDelete(`/api/v1/schedules/${scheduleId}`, apiToken, request);
      if (currentApiToken.current !== apiToken) {
        return;
      }
      reconcile(new Map(), scheduleId);
      await onAuditChanged();
    },
    [apiToken, onAuditChanged, reconcile],
  );

  const clearSchedules = useCallback(() => {
    schedulesLoadGeneration.current += 1;
    currentApiToken.current = null;
    setSchedules([]);
    setSchedulesTruncated(false);
    setSchedulesError(null);
    setSchedulesLoading(false);
    setSchedulesEvidenceAvailable(false);
    setSchedulesKnown(false);
  }, []);

  return {
    createSchedule,
    previewEventScheduleTemplate,
    beginHomeSchedulesHydration,
    clearSchedules,
    updateSchedule,
    bulkUpdateScheduleTargets,
    enableSchedule,
    disableSchedule,
    deferSchedule,
    applyScheduleNow,
    deleteSchedule,
    loadSchedules,
    hydrateHomeSchedules,
    schedules,
    schedulesTruncated,
    schedulesError,
    schedulesEvidenceAvailable,
    schedulesKnown,
    schedulesLoading,
  };
}
