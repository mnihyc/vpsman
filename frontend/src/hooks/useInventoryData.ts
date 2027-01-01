import { observeJobLimit } from "../jobMaxTimeout";
import type { AuthSession } from "../authSession";
import { useCallback, useRef, useState } from "react";
import {
  apiDelete,
  apiGet,
  apiPost,
  apiPostPreview,
  apiPut,
  isApiUnauthorized,
  LatestReadConsumer,
} from "../api";
import type {
  ApplyConfigurationSourceOverrideRequest,
  ApplyConfigurationSourceOverrideResponse,
  ApplyRuntimeConfigBulkOverrideRequest,
  ApplyRuntimeConfigBulkOverrideResponse,
  ApplyRuntimeConfigOverrideRequest,
  ApplyRuntimeConfigOverrideResponse,
  BulkResolveManyRequest,
  BulkResolveManyResponse,
  BulkTagMutationRequest,
  BulkResolveResponse,
  CloneConfigurationPresetRequest,
  ConfigurationPresetPreview,
  ConfigurationPresetRecord,
  ConfigurationSourceOverridePreview,
  ConfigurationSourceOverrideRequest,
  ConfigurationSourceView,
  CreateConfigurationPresetRequest,
  PreviewRuntimeConfigBulkOverrideRequest,
  PreviewRuntimeConfigOverrideRequest,
  PreviewConfigurationPresetRequest,
  DeleteRuntimeConfigPatchGeneratorRequest,
  RuntimeConfigApplyStateRecord,
  RuntimeConfigDispatchRecord,
  RuntimeRetryRequest,
  RuntimeConfigBulkOverridePreview,
  RuntimeConfigClientWorkspace,
  RuntimeConfigOverridePreview,
  RuntimeConfigPatchGeneratorRecord,
  RuntimeConfigPatchGeneratorRenderRequest,
  RuntimeConfigPatchGeneratorRenderResponse,
  JobTargetSelection,
  PrivilegeAssertion,
  TagMutationResponse,
  TagOrderState,
  TagView,
  UpdateTagOrderRequest,
  UpdateConfigurationPresetRequest,
  UpdateConfigurationPresetResponse,
  UpsertRuntimeConfigPatchGeneratorRequest,
} from "../types";
import { errorText } from "../errorText";
import { retainMutationSuccessAfterRefresh } from "../utils";

/** Without the servers of each tag: the console knows them, and they repeat for every tag. */
const TAG_ORDER_PATH = "/api/v1/tags/order?include_clients=false";

export function useInventoryData(
  apiToken: AuthSession | null,
  onUnauthorized: () => void,
  onAgentTagsChanged: (response: TagMutationResponse) => void,
) {
  const [tags, setTags] = useState<TagView[]>([]);
  const [namespaceNaturalSortEnabled, setNamespaceNaturalSortEnabled] =
    useState(false);
  const [configurationPresets, setConfigurationPresets] = useState<
    ConfigurationPresetRecord[]
  >([]);
  const [configurationSources, setConfigurationSources] = useState<
    ConfigurationSourceView[]
  >([]);
  const [runtimeConfigApplyStates, setRuntimeConfigApplyStates] = useState<
    RuntimeConfigApplyStateRecord[]
  >([]);
  const [runtimeConfigPatchGenerators, setRuntimeConfigPatchGenerators] =
    useState<RuntimeConfigPatchGeneratorRecord[]>([]);
  const [tagOrderError, setTagOrderError] = useState<string | null>(null);
  const [
    runtimeConfigPatchGeneratorsError,
    setRuntimeConfigPatchGeneratorsError,
  ] = useState<string | null>(null);
  const [runtimeConfigApplyError, setRuntimeConfigApplyError] = useState<
    string | null
  >(null);
  const [configurationPresetsError, setConfigurationPresetsError] = useState<
    string | null
  >(null);
  const [configurationSourcesError, setConfigurationSourcesError] = useState<
    string | null
  >(null);
  const [
    runtimeConfigPatchGeneratorsKnown,
    setRuntimeConfigPatchGeneratorsKnown,
  ] = useState(false);
  const [configurationPresetsLoading, setConfigurationPresetsLoading] =
    useState(false);
  const [configurationSourcesLoading, setConfigurationSourcesLoading] =
    useState(false);
  const [tagInventoryEvidenceAvailable, setTagInventoryEvidenceAvailable] =
    useState(false);
  const [
    runtimeConfigApplyEvidenceAvailable,
    setRuntimeConfigApplyEvidenceAvailable,
  ] = useState(false);
  const [
    configurationSourcesEvidenceAvailable,
    setConfigurationSourcesEvidenceAvailable,
  ] = useState(false);
  const [configurationPresetsLoadedAt, setConfigurationPresetsLoadedAt] =
    useState<string | null>(null);
  const [configurationSourcesLoadedAt, setConfigurationSourcesLoadedAt] =
    useState<string | null>(null);
  const tagOrderLoadConsumer = useRef(new LatestReadConsumer());
  const patchGeneratorLoadConsumer = useRef(new LatestReadConsumer());
  const runtimeConfigApplyLoadConsumer = useRef(new LatestReadConsumer());
  const loadConfigurationPresetsInFlight = useRef<{
    request: Promise<void>;
    token: AuthSession | null;
  } | null>(null);
  const loadConfigurationSourcesInFlight = useRef<{
    request: Promise<void>;
    token: AuthSession | null;
  } | null>(null);
  const tagOrderLoadGeneration = useRef(0);
  const patchGeneratorLoadGeneration = useRef(0);
  const configurationPresetsLoadGeneration = useRef(0);
  const configurationSourcesLoadGeneration = useRef(0);
  const runtimeConfigApplyLoadGeneration = useRef(0);
  const tagOrderMutationGeneration = useRef(0);
  const currentApiToken = useRef(apiToken);
  currentApiToken.current = apiToken;

  const loadTagOrder = useCallback((): Promise<void> => {
    if (currentApiToken.current !== apiToken) {
      return Promise.resolve();
    }
    const generation = tagOrderLoadGeneration.current + 1;
    tagOrderLoadGeneration.current = generation;
    const mutationGeneration = tagOrderMutationGeneration.current;
    setTagOrderError(null);
    return tagOrderLoadConsumer.current.enqueue(async () => {
      const isLatest = () =>
        currentApiToken.current === apiToken &&
        tagOrderLoadGeneration.current === generation;
      try {
        const state = await apiGet<TagOrderState>(TAG_ORDER_PATH, apiToken);
        // An order saved meanwhile is newer than this answer.
        if (
          !isLatest() ||
          tagOrderMutationGeneration.current !== mutationGeneration
        ) {
          return;
        }
        setTags(state.tags);
        setNamespaceNaturalSortEnabled(state.namespace_natural_sort_enabled);
        setTagInventoryEvidenceAvailable(true);
      } catch (error) {
        if (!isLatest()) {
          return;
        }
        setTagInventoryEvidenceAvailable(false);
        if (isApiUnauthorized(error)) {
          onUnauthorized();
          setTags([]);
          setNamespaceNaturalSortEnabled(false);
          setTagOrderError("Operator login required");
          return;
        }
        setTagOrderError(errorText(error));
      }
    });
  }, [apiToken, onUnauthorized]);

  const loadRuntimeConfigPatchGenerators = useCallback((): Promise<void> => {
    if (currentApiToken.current !== apiToken) {
      return Promise.resolve();
    }
    const generation = patchGeneratorLoadGeneration.current + 1;
    patchGeneratorLoadGeneration.current = generation;
    setRuntimeConfigPatchGeneratorsError(null);
    return patchGeneratorLoadConsumer.current.enqueue(async () => {
      const isLatest = () =>
        currentApiToken.current === apiToken &&
        patchGeneratorLoadGeneration.current === generation;
      try {
        const records = await apiGet<RuntimeConfigPatchGeneratorRecord[]>(
          "/api/v1/runtime-config/patch-generators",
          apiToken,
        );
        if (isLatest()) {
          setRuntimeConfigPatchGenerators(records);
          setRuntimeConfigPatchGeneratorsKnown(true);
        }
      } catch (error) {
        if (!isLatest()) {
          return;
        }
        if (isApiUnauthorized(error)) {
          onUnauthorized();
          setRuntimeConfigPatchGenerators([]);
          setRuntimeConfigPatchGeneratorsError("Operator login required");
          return;
        }
        setRuntimeConfigPatchGeneratorsError(
          error instanceof Error ? error.message : "Something went wrong",
        );
      }
    });
  }, [apiToken, onUnauthorized]);

  const loadConfigurationPresets = useCallback(
    async (forceFresh = false) => {
      if (currentApiToken.current !== apiToken) {
        return;
      }
      if (
        !forceFresh &&
        loadConfigurationPresetsInFlight.current?.token === apiToken
      ) {
        return loadConfigurationPresetsInFlight.current.request;
      }
      const generation = configurationPresetsLoadGeneration.current + 1;
      configurationPresetsLoadGeneration.current = generation;
      const request = (async () => {
        setConfigurationPresetsError(null);
        setConfigurationPresetsLoading(true);
        try {
          const presets = await apiGet<ConfigurationPresetRecord[]>(
            "/api/v1/configuration-presets",
            apiToken,
          );
          if (
            configurationPresetsLoadGeneration.current !== generation ||
            currentApiToken.current !== apiToken
          ) {
            return;
          }
          setConfigurationPresets(presets);
          setConfigurationPresetsError(null);
          setConfigurationPresetsLoadedAt(new Date().toISOString());
        } catch (error) {
          if (
            configurationPresetsLoadGeneration.current !== generation ||
            currentApiToken.current !== apiToken
          ) {
            return;
          }
          if (isApiUnauthorized(error)) {
            onUnauthorized();
            setConfigurationPresets([]);
            setConfigurationPresetsLoadedAt(null);
          }
          setConfigurationPresetsError(errorText(error));
        } finally {
          if (
            configurationPresetsLoadGeneration.current === generation &&
            currentApiToken.current === apiToken
          ) {
            setConfigurationPresetsLoading(false);
          }
        }
      })();
      loadConfigurationPresetsInFlight.current = { request, token: apiToken };
      try {
        await request;
      } finally {
        if (loadConfigurationPresetsInFlight.current?.request === request) {
          loadConfigurationPresetsInFlight.current = null;
        }
      }
    },
    [apiToken, onUnauthorized],
  );

  const loadConfigurationSources = useCallback(
    async (forceFresh = false) => {
      if (currentApiToken.current !== apiToken) {
        return;
      }
      if (
        !forceFresh &&
        loadConfigurationSourcesInFlight.current?.token === apiToken
      ) {
        return loadConfigurationSourcesInFlight.current.request;
      }
      const generation = configurationSourcesLoadGeneration.current + 1;
      configurationSourcesLoadGeneration.current = generation;
      const request = (async () => {
        setConfigurationSourcesError(null);
        setConfigurationSourcesLoading(true);
        setConfigurationSourcesEvidenceAvailable(false);
        try {
          const sources = await apiGet<ConfigurationSourceView[]>(
            "/api/v1/configuration-sources",
            apiToken,
          );
          if (
            configurationSourcesLoadGeneration.current !== generation ||
            currentApiToken.current !== apiToken
          ) {
            return;
          }
          setConfigurationSources(sources);
          setConfigurationSourcesError(null);
          setConfigurationSourcesEvidenceAvailable(true);
          setConfigurationSourcesLoadedAt(new Date().toISOString());
        } catch (error) {
          if (
            configurationSourcesLoadGeneration.current !== generation ||
            currentApiToken.current !== apiToken
          ) {
            return;
          }
          if (isApiUnauthorized(error)) {
            onUnauthorized();
            setConfigurationSources([]);
            setConfigurationSourcesLoadedAt(null);
          }
          setConfigurationSourcesError(errorText(error));
          setConfigurationSourcesEvidenceAvailable(false);
        } finally {
          if (
            configurationSourcesLoadGeneration.current === generation &&
            currentApiToken.current === apiToken
          ) {
            setConfigurationSourcesLoading(false);
          }
        }
      })();
      loadConfigurationSourcesInFlight.current = { request, token: apiToken };
      try {
        await request;
      } finally {
        if (loadConfigurationSourcesInFlight.current?.request === request) {
          loadConfigurationSourcesInFlight.current = null;
        }
      }
    },
    [apiToken, onUnauthorized],
  );

  // Presets are the catalog; sources say what each server uses. Read both
  // only where both are shown or changed, because sources are expensive.
  const loadConfigurationInventory = useCallback(
    async (forceFresh = false) => {
      await Promise.all([
        loadConfigurationPresets(forceFresh),
        loadConfigurationSources(forceFresh),
      ]);
    },
    [loadConfigurationPresets, loadConfigurationSources],
  );

  const loadServerConfigurationSources = useCallback(
    async (clientId: string) =>
      apiGet<ConfigurationSourceView[]>(
        `/api/v1/configuration-sources?client_id=${encodeURIComponent(clientId)}`,
        apiToken,
      ),
    [apiToken],
  );

  const loadRuntimeConfigApplyStates = useCallback((): Promise<void> => {
    if (currentApiToken.current !== apiToken) {
      return Promise.resolve();
    }
    const generation = runtimeConfigApplyLoadGeneration.current + 1;
    runtimeConfigApplyLoadGeneration.current = generation;
    setRuntimeConfigApplyError(null);
    return runtimeConfigApplyLoadConsumer.current.enqueue(async () => {
      try {
        const records = await apiGet<RuntimeConfigApplyStateRecord[]>(
          "/api/v1/runtime-config/apply-state",
          apiToken,
        );
        if (
          runtimeConfigApplyLoadGeneration.current !== generation ||
          currentApiToken.current !== apiToken
        ) {
          return;
        }
        setRuntimeConfigApplyStates(records);
        setRuntimeConfigApplyEvidenceAvailable(true);
        setRuntimeConfigApplyError(null);
      } catch (error) {
        if (
          runtimeConfigApplyLoadGeneration.current !== generation ||
          currentApiToken.current !== apiToken
        ) {
          return;
        }
        if (isApiUnauthorized(error)) {
          onUnauthorized();
          setRuntimeConfigApplyStates([]);
          setRuntimeConfigApplyEvidenceAvailable(false);
          setRuntimeConfigApplyError("Operator login required");
          return;
        }
        setRuntimeConfigApplyEvidenceAvailable(false);
        setRuntimeConfigApplyError(
          error instanceof Error
            ? error.message
            : "Runtime configuration apply state unavailable",
        );
      }
    });
  }, [apiToken, onUnauthorized]);

  const createTag = useCallback(
    async (name: string, privilegeAssertion: PrivilegeAssertion) => {
      await apiPost("/api/v1/tags", apiToken, {
        confirmed: true,
        name,
        privilege_assertion: privilegeAssertion,
      });
      if (currentApiToken.current !== apiToken) {
        return;
      }
      await loadTagOrder();
    },
    [apiToken, loadTagOrder],
  );

  const updateTagOrder = useCallback(
    async (request: UpdateTagOrderRequest) => {
      const operationGeneration = tagOrderMutationGeneration.current + 1;
      tagOrderMutationGeneration.current = operationGeneration;
      const response = await apiPut<TagOrderState>(
        TAG_ORDER_PATH,
        apiToken,
        request,
      );
      if (
        currentApiToken.current !== apiToken ||
        tagOrderMutationGeneration.current !== operationGeneration
      ) {
        return response;
      }
      tagOrderMutationGeneration.current = operationGeneration + 1;
      setTags(response.tags);
      setNamespaceNaturalSortEnabled(response.namespace_natural_sort_enabled);
      setTagInventoryEvidenceAvailable(true);
      setTagOrderError(null);
      return response;
    },
    [apiToken],
  );

  const bulkMutateTags = useCallback(
    async (request: BulkTagMutationRequest) => {
      const response = await (
        request.confirmed ? apiPost : apiPostPreview
      )<TagMutationResponse>("/api/v1/tags/bulk", apiToken, request);
      if (currentApiToken.current !== apiToken) {
        return response;
      }
      if (!response.confirmation_required) {
        onAgentTagsChanged(response);
        await loadTagOrder();
      }
      return response;
    },
    [apiToken, onAgentTagsChanged, loadTagOrder],
  );

  const deleteTag = useCallback(
    async (
      tag: string,
      confirmed: boolean,
      privilegeAssertion?: PrivilegeAssertion | null,
      previewHash?: string | null,
    ) => {
      const response = await apiDelete<TagMutationResponse>(
        `/api/v1/tags/${encodeURIComponent(tag)}`,
        apiToken,
        {
          confirmed,
          preview_hash: previewHash ?? null,
          privilege_assertion: privilegeAssertion,
        },
      );
      if (currentApiToken.current !== apiToken) {
        return response;
      }
      if (!response.confirmation_required) {
        onAgentTagsChanged(response);
        await loadTagOrder();
      }
      return response;
    },
    [apiToken, onAgentTagsChanged, loadTagOrder],
  );

  const createConfigurationPreset = useCallback(
    async (request: CreateConfigurationPresetRequest) => {
      const response = await apiPost<ConfigurationPresetRecord>(
        "/api/v1/configuration-presets",
        apiToken,
        request,
      );
      if (currentApiToken.current !== apiToken) {
        return response;
      }
      await retainMutationSuccessAfterRefresh(() =>
        loadConfigurationInventory(true),
      );
      return response;
    },
    [apiToken, loadConfigurationInventory],
  );

  const cloneConfigurationPreset = useCallback(
    async (presetId: string, request: CloneConfigurationPresetRequest) => {
      const response = await apiPost<ConfigurationPresetRecord>(
        `/api/v1/configuration-presets/${encodeURIComponent(presetId)}/clone`,
        apiToken,
        request,
      );
      if (currentApiToken.current !== apiToken) {
        return response;
      }
      await retainMutationSuccessAfterRefresh(() =>
        loadConfigurationInventory(true),
      );
      return response;
    },
    [apiToken, loadConfigurationInventory],
  );

  const previewConfigurationPreset = useCallback(
    async (presetId: string, request: PreviewConfigurationPresetRequest) =>
      apiPostPreview<ConfigurationPresetPreview>(
        `/api/v1/configuration-presets/${encodeURIComponent(presetId)}/preview`,
        apiToken,
        request,
      ),
    [apiToken],
  );

  const updateConfigurationPreset = useCallback(
    async (presetId: string, request: UpdateConfigurationPresetRequest) => {
      const response = await apiPut<UpdateConfigurationPresetResponse>(
        `/api/v1/configuration-presets/${encodeURIComponent(presetId)}`,
        apiToken,
        request,
      );
      if (currentApiToken.current !== apiToken) {
        return response;
      }
      await retainMutationSuccessAfterRefresh(() =>
        loadConfigurationInventory(true),
      );
      return response;
    },
    [apiToken, loadConfigurationInventory],
  );

  const deleteConfigurationPreset = useCallback(
    async (presetId: string) => {
      await apiDelete(
        `/api/v1/configuration-presets/${encodeURIComponent(presetId)}`,
        apiToken,
      );
      if (currentApiToken.current !== apiToken) {
        return;
      }
      await retainMutationSuccessAfterRefresh(() =>
        loadConfigurationInventory(true),
      );
    },
    [apiToken, loadConfigurationInventory],
  );

  const previewConfigurationSourceOverride = useCallback(
    async (request: ConfigurationSourceOverrideRequest) =>
      apiPostPreview<ConfigurationSourceOverridePreview>(
        "/api/v1/configuration-source-overrides/preview",
        apiToken,
        request,
      ),
    [apiToken],
  );

  const applyConfigurationSourceOverride = useCallback(
    async (request: ApplyConfigurationSourceOverrideRequest) => {
      const response = await apiPost<ApplyConfigurationSourceOverrideResponse>(
        "/api/v1/configuration-source-overrides/apply",
        apiToken,
        request,
      );
      if (currentApiToken.current !== apiToken) {
        return response;
      }
      await retainMutationSuccessAfterRefresh(() =>
        loadConfigurationInventory(true),
      );
      return response;
    },
    [apiToken, loadConfigurationInventory],
  );

  const loadRuntimeConfigClientWorkspace = useCallback(
    async (clientId: string) =>
      apiGet<RuntimeConfigClientWorkspace>(
        `/api/v1/runtime-config/clients/${encodeURIComponent(clientId)}/workspace`,
        apiToken,
      ),
    [apiToken],
  );

  const previewRuntimeConfigOverride = useCallback(
    async (clientId: string, request: PreviewRuntimeConfigOverrideRequest) =>
      apiPostPreview<RuntimeConfigOverridePreview>(
        `/api/v1/runtime-config/clients/${encodeURIComponent(clientId)}/override/preview`,
        apiToken,
        request,
      ),
    [apiToken],
  );

  const applyRuntimeConfigOverride = useCallback(
    async (clientId: string, request: ApplyRuntimeConfigOverrideRequest) => {
      const response = await apiPost<ApplyRuntimeConfigOverrideResponse>(
        `/api/v1/runtime-config/clients/${encodeURIComponent(clientId)}/override/apply`,
        apiToken,
        request,
      );
      if (currentApiToken.current === apiToken) {
        await retainMutationSuccessAfterRefresh(loadRuntimeConfigApplyStates);
      }
      return response;
    },
    [apiToken, loadRuntimeConfigApplyStates],
  );

  const previewRuntimeConfigBulkOverride = useCallback(
    async (request: PreviewRuntimeConfigBulkOverrideRequest) =>
      apiPostPreview<RuntimeConfigBulkOverridePreview>(
        "/api/v1/runtime-config/overrides/bulk/preview",
        apiToken,
        request,
      ),
    [apiToken],
  );

  const applyRuntimeConfigBulkOverride = useCallback(
    async (request: ApplyRuntimeConfigBulkOverrideRequest) => {
      const response = await apiPost<ApplyRuntimeConfigBulkOverrideResponse>(
        "/api/v1/runtime-config/overrides/bulk/apply",
        apiToken,
        request,
      );
      if (currentApiToken.current === apiToken) {
        await retainMutationSuccessAfterRefresh(loadRuntimeConfigApplyStates);
      }
      return response;
    },
    [apiToken, loadRuntimeConfigApplyStates],
  );

  const retryRuntimeConfig = useCallback(
    async (request: RuntimeRetryRequest) => {
      const response = await apiPost<RuntimeConfigDispatchRecord[]>(
        "/api/v1/runtime-config/retry",
        apiToken,
        request,
      );
      if (currentApiToken.current === apiToken) {
        await retainMutationSuccessAfterRefresh(loadRuntimeConfigApplyStates);
      }
      return response;
    },
    [apiToken, loadRuntimeConfigApplyStates],
  );

  const upsertRuntimeConfigPatchGenerator = useCallback(
    async (request: UpsertRuntimeConfigPatchGeneratorRequest) => {
      const response = await apiPost<RuntimeConfigPatchGeneratorRecord>(
        "/api/v1/runtime-config/patch-generators",
        apiToken,
        request,
      );
      if (currentApiToken.current !== apiToken) {
        return response;
      }
      await loadRuntimeConfigPatchGenerators();
      return response;
    },
    [apiToken, loadRuntimeConfigPatchGenerators],
  );

  const renderRuntimeConfigPatchGenerator = useCallback(
    async (
      generatorId: string,
      request: RuntimeConfigPatchGeneratorRenderRequest,
    ) =>
      apiPost<RuntimeConfigPatchGeneratorRenderResponse>(
        `/api/v1/runtime-config/patch-generators/${encodeURIComponent(generatorId)}/render`,
        apiToken,
        request,
      ),
    [apiToken],
  );

  const deleteRuntimeConfigPatchGenerator = useCallback(
    async (
      generatorId: string,
      request: DeleteRuntimeConfigPatchGeneratorRequest,
    ) => {
      await apiDelete(
        `/api/v1/runtime-config/patch-generators/${encodeURIComponent(generatorId)}`,
        apiToken,
        request,
      );
      if (currentApiToken.current !== apiToken) {
        return;
      }
      await loadRuntimeConfigPatchGenerators();
    },
    [apiToken, loadRuntimeConfigPatchGenerators],
  );

  const resolveJobTargets = useCallback(
    async (selection: JobTargetSelection) => {
      const result = await apiPostPreview<BulkResolveResponse>(
        "/api/v1/bulk/resolve",
        apiToken,
        selection,
      );
      observeJobLimit(result.max_job_timeout_secs);
      return result;
    },
    [apiToken],
  );

  const resolveBulkPreview = useCallback(
    (selectorExpression: string) =>
      resolveJobTargets({ selector_expression: selectorExpression }),
    [resolveJobTargets],
  );

  const resolveManyJobTargets = useCallback(
    async (request: BulkResolveManyRequest) =>
      apiPostPreview<BulkResolveManyResponse>(
        "/api/v1/bulk/resolve-many",
        apiToken,
        request,
      ),
    [apiToken],
  );

  const clearInventory = useCallback(() => {
    tagOrderLoadGeneration.current += 1;
    patchGeneratorLoadGeneration.current += 1;
    tagOrderLoadConsumer.current.discardPending();
    patchGeneratorLoadConsumer.current.discardPending();
    runtimeConfigApplyLoadConsumer.current.discardPending();
    configurationPresetsLoadGeneration.current += 1;
    configurationSourcesLoadGeneration.current += 1;
    runtimeConfigApplyLoadGeneration.current += 1;
    tagOrderMutationGeneration.current += 1;
    loadConfigurationPresetsInFlight.current = null;
    loadConfigurationSourcesInFlight.current = null;
    currentApiToken.current = null;
    setTags([]);
    setNamespaceNaturalSortEnabled(false);
    setConfigurationPresets([]);
    setConfigurationSources([]);
    setRuntimeConfigApplyStates([]);
    setRuntimeConfigPatchGenerators([]);
    setTagOrderError(null);
    setRuntimeConfigPatchGeneratorsError(null);
    setConfigurationPresetsError(null);
    setConfigurationSourcesError(null);
    setConfigurationSourcesEvidenceAvailable(false);
    setConfigurationPresetsLoadedAt(null);
    setConfigurationSourcesLoadedAt(null);
    setRuntimeConfigApplyError(null);
    setTagInventoryEvidenceAvailable(false);
    setRuntimeConfigApplyEvidenceAvailable(false);
    setConfigurationPresetsLoading(false);
    setConfigurationSourcesLoading(false);
    setRuntimeConfigPatchGeneratorsKnown(false);
  }, []);

  return {
    applyConfigurationSourceOverride,
    applyRuntimeConfigBulkOverride,
    retryRuntimeConfig,
    applyRuntimeConfigOverride,
    bulkMutateTags,
    clearInventory,
    cloneConfigurationPreset,
    configurationPresets,
    configurationPresetsError,
    configurationPresetsLoadedAt,
    configurationPresetsLoading,
    configurationSourcesEvidenceAvailable,
    configurationSourcesError,
    configurationSourcesLoadedAt,
    configurationSourcesLoading,
    configurationSources,
    createConfigurationPreset,
    createTag,
    deleteConfigurationPreset,
    deleteRuntimeConfigPatchGenerator,
    deleteTag,
    loadRuntimeConfigClientWorkspace,
    loadTagOrder,
    loadConfigurationInventory,
    loadConfigurationPresets,
    loadConfigurationSources,
    loadServerConfigurationSources,
    loadRuntimeConfigApplyStates,
    loadRuntimeConfigPatchGenerators,
    namespaceNaturalSortEnabled,
    runtimeConfigApplyEvidenceAvailable,
    runtimeConfigApplyError,
    runtimeConfigApplyStates,
    runtimeConfigPatchGenerators,
    runtimeConfigPatchGeneratorsError,
    runtimeConfigPatchGeneratorsKnown,
    previewConfigurationPreset,
    previewConfigurationSourceOverride,
    previewRuntimeConfigBulkOverride,
    previewRuntimeConfigOverride,
    renderRuntimeConfigPatchGenerator,
    resolveBulkPreview,
    resolveManyJobTargets,
    resolveJobTargets,
    tagInventoryEvidenceAvailable,
    tagOrderError,
    tags,
    updateTagOrder,
    updateConfigurationPreset,
    upsertRuntimeConfigPatchGenerator,
  };
}
