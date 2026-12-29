import type { AuthSession } from "../authSession";
import { useCallback, useRef, useState } from "react";
import {
  apiDelete,
  apiGet,
  apiPost,
  apiPut,
  buildListPath,
  isApiUnauthorized,
} from "../api";
import { HISTORY_DETAIL_LIMIT } from "../constants";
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
    if (currentApiToken.current !== apiToken) {
      return;
    }
    const generation = schedulesLoadGeneration.current + 1;
    schedulesLoadGeneration.current = generation;
    setSchedulesLoading(true);
    try {
      const records = await apiGet<ScheduleRecord[]>(
        buildListPath("/api/v1/schedules", {
          limit: HISTORY_DETAIL_LIMIT,
          sort: "next_run_at",
          dir: "asc",
        }),
        apiToken,
      );
      if (
        schedulesLoadGeneration.current !== generation ||
        currentApiToken.current !== apiToken
      ) {
        return;
      }
      setSchedules(records);
      setSchedulesTruncated(records.length >= HISTORY_DETAIL_LIMIT);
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
  }, [apiToken, onUnauthorized]);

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
      const updatedSchedules = new Map(
        response.outcomes.flatMap((outcome) =>
          outcome.status === "updated" && outcome.schedule
            ? [[outcome.schedule.id, outcome.schedule] as const]
            : [],
        ),
      );
      if (updatedSchedules.size > 0) {
        // The batch response contains the committed ScheduleRecord for every
        // accepted target update. Claim this projection before applying those
        // rows so an older list response cannot restore stale target snapshots.
        schedulesLoadGeneration.current += 1;
        setSchedules((current) =>
          current.map(
            (schedule) => updatedSchedules.get(schedule.id) ?? schedule,
          ),
        );
      }
      await onAuditChanged();
      return response;
    },
    [apiToken, onAuditChanged],
  );

  const enableSchedule = useCallback(
    async (scheduleId: string, request: SchedulePrivilegeMutationRequest) => {
      await apiPost<ScheduleRecord>(
        `/api/v1/schedules/${scheduleId}/enable`,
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

  const disableSchedule = useCallback(
    async (scheduleId: string, request: SchedulePrivilegeMutationRequest) => {
      const paused = await apiPost<ScheduleRecord>(
        `/api/v1/schedules/${scheduleId}/disable`,
        apiToken,
        request,
      );
      if (currentApiToken.current !== apiToken) {
        return;
      }
      await Promise.allSettled([loadSchedules(), onAuditChanged()]);
      return paused;
    },
    [apiToken, loadSchedules, onAuditChanged],
  );

  const deferSchedule = useCallback(
    async (scheduleId: string, request: DeferScheduleRequest) => {
      await apiPost<ScheduleRecord>(
        `/api/v1/schedules/${scheduleId}/defer`,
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
      await Promise.all([loadSchedules(), onAuditChanged()]);
    },
    [apiToken, loadSchedules, onAuditChanged],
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
