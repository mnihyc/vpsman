import { observeJobLimit } from "../jobMaxTimeout";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AuthRenewalUnavailableError,
  readCurrentSessionCredentials,
  type AuthSession,
} from "../authSession";
import { ApiAuthRecoveredError, ApiResponseError, apiPost } from "../api";
import { normalizeHex } from "../bytes";
import {
  buildPrivilegeAssertion,
  canonicalDbPrivilegeIntent,
  derivePrivilegeMaterial,
  type DerivedPrivilegeMaterial,
  type PrivilegeMaterial,
} from "../privilege";
import type { useDashboardData } from "../hooks/useDashboardData";

/**
 * Holds the verified signing key that unlocks privileged actions in this
 * browser: restores it after a reload, verifies it with the gateway, drops it
 * when the session or operator changes, and follows lock/unlock in other tabs.
 */

const PRIVILEGE_GRANT_STORAGE_KEY = "vpsman.privilegeGrant";
const PRIVILEGE_UNLOCK_ACTION = "privilege.unlock";

type PrivilegeGrant = {
  material: DerivedPrivilegeMaterial;
  operatorId: string;
};

type StoredPrivilegeGrant = PrivilegeGrant & {
  version: 1;
};

type PrivilegeVerificationResponse = {
  max_job_timeout_secs?: number;
  verified: boolean;
};

class PrivilegeVerificationDeniedError extends Error {}
class PrivilegeVerificationSupersededError extends Error {}

type StoredPrivilegeGrantRead = {
  clearInvalidRecord: boolean;
  error: string | null;
  grant: PrivilegeGrant | null;
};

function readStoredPrivilegeGrant(): StoredPrivilegeGrantRead {
  if (typeof window === "undefined") {
    return { clearInvalidRecord: false, error: null, grant: null };
  }
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(PRIVILEGE_GRANT_STORAGE_KEY);
  } catch {
    return {
      clearInvalidRecord: false,
      error:
        "This browser is blocking storage, so the unlock cannot be remembered.",
      grant: null,
    };
  }
  if (!raw) {
    return { clearInvalidRecord: false, error: null, grant: null };
  }
  try {
    const stored = JSON.parse(raw) as Partial<StoredPrivilegeGrant>;
    if (
      stored.version !== 1 ||
      typeof stored.operatorId !== "string" ||
      !stored.operatorId.trim() ||
      typeof stored.material?.superKeyHex !== "string"
    ) {
      throw new Error("record shape is invalid");
    }
    const superKeyHex = normalizeHex(stored.material.superKeyHex);
    if (superKeyHex.length !== 64) {
      throw new Error("derived signing key is invalid");
    }
    return {
      clearInvalidRecord: false,
      error: null,
      grant: {
        material: { superKeyHex },
        operatorId: stored.operatorId,
      },
    };
  } catch {
    return {
      clearInvalidRecord: true,
      error:
        "The saved unlock was damaged and has been removed. Unlock again.",
      grant: null,
    };
  }
}

function persistPrivilegeGrant(grant: PrivilegeGrant | null): void {
  if (typeof window === "undefined") {
    return;
  }
  if (!grant) {
    window.localStorage.removeItem(PRIVILEGE_GRANT_STORAGE_KEY);
    return;
  }
  const stored: StoredPrivilegeGrant = {
    ...grant,
    version: 1,
  };
  window.localStorage.setItem(
    PRIVILEGE_GRANT_STORAGE_KEY,
    JSON.stringify(stored),
  );
}

async function verifyPrivilegeMaterial(
  apiToken: AuthSession | null,
  operatorId: string,
  material: PrivilegeMaterial,
): Promise<DerivedPrivilegeMaterial> {
  const derivedMaterial = await derivePrivilegeMaterial(material);
  const intent = canonicalDbPrivilegeIntent({
    action: PRIVILEGE_UNLOCK_ACTION,
    confirmed: true,
    target: operatorId,
  });
  for (let attempt = 0; ; attempt += 1) {
    // Authentication is checked before verification consumes the nonce.
    // After a rejected request, rebuild the assertion with a fresh lifetime.
    const privilegeAssertion = await buildPrivilegeAssertion({
      intent,
      privilegeMaterial: derivedMaterial,
      ttlSecs: 60,
    });
    try {
      const response = await apiPost<PrivilegeVerificationResponse>(
        "/api/v1/auth/privilege/verify",
        apiToken,
        { privilege_assertion: privilegeAssertion },
      );
      if (response.verified !== true) {
        throw new Error(
          "The gateway did not approve the unlock.",
        );
      }
      observeJobLimit(response.max_job_timeout_secs);
      return derivedMaterial;
    } catch (error) {
      if (error instanceof ApiAuthRecoveredError && attempt === 0) continue;
      if (attempt === 0 && apiToken && error instanceof AuthRenewalUnavailableError &&
          error.credentialRevision !== null) {
        // Another tab may have recovered before this older failure was delivered.
        const current = await readCurrentSessionCredentials(apiToken);
        if (current.revision > error.credentialRevision) continue;
      }
      if (
        error instanceof ApiResponseError &&
        error.status === 403 &&
        error.code.startsWith("privilege_verification")
      ) {
        throw new PrivilegeVerificationDeniedError(
          "The super password or the salt is wrong.",
        );
      }
      throw error;
    }
  }
}

export function usePrivilegeGrant(
  dashboard: ReturnType<typeof useDashboardData>,
) {
  const [privilegeGrant, setPrivilegeGrant] = useState<PrivilegeGrant | null>(
    null,
  );
  const [storedPrivilegeGrant, setStoredPrivilegeGrant] = useState(() =>
    readStoredPrivilegeGrant(),
  );
  const [privilegeUnlockOpen, setPrivilegeUnlockOpen] = useState(false);
  const [privilegeRestoreError, setPrivilegeRestoreError] = useState<
    string | null
  >(storedPrivilegeGrant.error);
  const privilegeOperationGenerationRef = useRef(0);
  const privilegeRestoreInFlightRef = useRef<{
    key: string;
    promise: Promise<void>;
  } | null>(null);
  const privilegeMaterialRef = useRef<DerivedPrivilegeMaterial | null>(null);
  const waitingForUnlockRef = useRef<
    ((material: DerivedPrivilegeMaterial | null) => void) | null
  >(null);
  const [unlockReason, setUnlockReason] = useState<string | null>(null);
  const settleUnlock = useCallback(
    (material: DerivedPrivilegeMaterial | null) => {
      waitingForUnlockRef.current?.(material);
      waitingForUnlockRef.current = null;
      setUnlockReason(null);
    },
    [],
  );
  /** The waiting action continues when the dialog closes, unlocked or not. */
  const closePrivilegeUnlock = useCallback(() => {
    settleUnlock(privilegeMaterialRef.current);
    setPrivilegeUnlockOpen(false);
    setPrivilegeRestoreError(null);
  }, [settleUnlock]);
  const privilegeAuthContextRef = useRef({
    apiToken: dashboard.apiToken,
    operatorId: dashboard.operator?.id ?? null,
  });
  const privilegeSessionRef = useRef(dashboard.apiToken);
  const privilegeSessionChanged = Boolean(
    privilegeSessionRef.current &&
      privilegeSessionRef.current !== dashboard.apiToken,
  );
  privilegeAuthContextRef.current = {
    apiToken: dashboard.apiToken,
    operatorId: dashboard.operator?.id ?? null,
  };
  const privilegeMaterial =
    privilegeGrant &&
    dashboard.apiToken &&
    !privilegeSessionChanged &&
    dashboard.operator?.id === privilegeGrant.operatorId
      ? privilegeGrant.material
      : null;
  privilegeMaterialRef.current = privilegeMaterial;
  const clearPrivilegeMaterial = useCallback(() => {
    privilegeMaterialRef.current = null;
    privilegeOperationGenerationRef.current += 1;
    privilegeRestoreInFlightRef.current = null;
    persistPrivilegeGrant(null);
    setPrivilegeGrant(null);
    setStoredPrivilegeGrant({
      clearInvalidRecord: false,
      error: null,
      grant: null,
    });
  }, []);
  const setPrivilegeMaterial = useCallback(
    async (material: PrivilegeMaterial | null) => {
      if (!material) {
        clearPrivilegeMaterial();
        return;
      }
      if (!dashboard.apiToken || !dashboard.operator?.id) {
        throw new Error(
          "Your account is still loading. Try again in a moment.",
        );
      }
      const apiToken = dashboard.apiToken;
      const operatorId = dashboard.operator.id;
      const generation = privilegeOperationGenerationRef.current + 1;
      privilegeOperationGenerationRef.current = generation;
      const operationIsCurrent = () => {
        const current = privilegeAuthContextRef.current;
        return (
          privilegeOperationGenerationRef.current === generation &&
          current.apiToken === apiToken &&
          current.operatorId === operatorId
        );
      };
      let verifiedMaterial: DerivedPrivilegeMaterial;
      try {
        verifiedMaterial = await verifyPrivilegeMaterial(
          apiToken,
          operatorId,
          material,
        );
      } catch (error) {
        if (!operationIsCurrent()) {
          throw new PrivilegeVerificationSupersededError();
        }
        throw error;
      }
      if (!operationIsCurrent()) {
        throw new PrivilegeVerificationSupersededError();
      }
      const grant = {
        material: verifiedMaterial,
        operatorId,
      };
      persistPrivilegeGrant(grant);
      setPrivilegeGrant(grant);
      setPrivilegeRestoreError(null);
      privilegeMaterialRef.current = verifiedMaterial;
    },
    [clearPrivilegeMaterial, dashboard.apiToken, dashboard.operator?.id],
  );
  useEffect(() => {
    if (!storedPrivilegeGrant.clearInvalidRecord) {
      return;
    }
    try {
      persistPrivilegeGrant(null);
    } catch {
      setPrivilegeRestoreError(
        "The saved unlock is damaged and cannot be removed, because this browser blocks storage.",
      );
    }
  }, [storedPrivilegeGrant.clearInvalidRecord]);
  useEffect(() => {
    const previousSession = privilegeSessionRef.current;
    privilegeSessionRef.current = dashboard.apiToken;
    if (previousSession && previousSession !== dashboard.apiToken) {
      clearPrivilegeMaterial();
      closePrivilegeUnlock();
    }
  }, [clearPrivilegeMaterial, closePrivilegeUnlock, dashboard.apiToken]);
  useEffect(() => {
    if (!dashboard.apiToken && dashboard.authRequired) {
      clearPrivilegeMaterial();
      closePrivilegeUnlock();
    }
  }, [
    clearPrivilegeMaterial,
    closePrivilegeUnlock,
    dashboard.apiToken,
    dashboard.authRequired,
  ]);
  useEffect(() => {
    if (
      privilegeGrant &&
      dashboard.operator &&
      privilegeGrant.operatorId !== dashboard.operator.id
    ) {
      clearPrivilegeMaterial();
      closePrivilegeUnlock();
    }
  }, [
    clearPrivilegeMaterial,
    closePrivilegeUnlock,
    dashboard.operator,
    privilegeGrant,
  ]);
  useEffect(() => {
    const stored = storedPrivilegeGrant.grant;
    if (
      privilegeSessionChanged ||
      dashboard.authRefreshError ||
      !stored ||
      !dashboard.apiToken ||
      !dashboard.operator?.id
    ) {
      return undefined;
    }
    if (stored.operatorId !== dashboard.operator.id) {
      persistPrivilegeGrant(null);
      setStoredPrivilegeGrant({
        clearInvalidRecord: false,
        error: null,
        grant: null,
      });
      return undefined;
    }
    let disposed = false;
    const restoreKey = `${dashboard.apiToken.epoch}:${stored.operatorId}:${stored.material.superKeyHex}`;
    let restore = privilegeRestoreInFlightRef.current;
    if (!restore || restore.key !== restoreKey) {
      restore = {
        key: restoreKey,
        promise: setPrivilegeMaterial(stored.material),
      };
      privilegeRestoreInFlightRef.current = restore;
    }
    const restorePromise = restore.promise;
    void restorePromise
      .then(() => {
        if (!disposed) {
          setStoredPrivilegeGrant({
            clearInvalidRecord: false,
            error: null,
            grant: null,
          });
          // Also closes a dialog that was open while another tab unlocked.
          closePrivilegeUnlock();
        }
      })
      .catch((error: unknown) => {
        if (disposed) {
          return;
        }
        if (error instanceof PrivilegeVerificationSupersededError) {
          return;
        }
        if (error instanceof AuthRenewalUnavailableError) {
          // Keep the restore candidate. The session notice owns Retry, and
          // clearing that notice after recovery resumes this same restoration.
          return;
        }
        setPrivilegeGrant(null);
        setStoredPrivilegeGrant({
          clearInvalidRecord: false,
          error: null,
          grant: null,
        });
        const denied = error instanceof PrivilegeVerificationDeniedError;
        if (denied) {
          persistPrivilegeGrant(null);
        }
        setPrivilegeRestoreError(
          denied
            ? "The super password or the salt has changed. Unlock again."
            : "The gateway did not answer, so your unlock could not be checked. It is still saved. Reload to try again.",
        );
        setPrivilegeUnlockOpen(true);
      })
      .finally(() => {
        if (privilegeRestoreInFlightRef.current?.promise === restorePromise) {
          privilegeRestoreInFlightRef.current = null;
        }
      });
    return () => {
      disposed = true;
    };
  }, [
    closePrivilegeUnlock,
    dashboard.apiToken,
    dashboard.authRefreshError,
    dashboard.operator?.id,
    privilegeSessionChanged,
    setPrivilegeMaterial,
    storedPrivilegeGrant.grant,
  ]);
  useEffect(() => {
    if (privilegeRestoreError && dashboard.apiToken && dashboard.operator?.id) {
      setPrivilegeUnlockOpen(true);
    }
  }, [dashboard.apiToken, dashboard.operator?.id, privilegeRestoreError]);
  useEffect(() => {
    const handlePrivilegeStorage = (event: StorageEvent) => {
      if (
        event.key !== PRIVILEGE_GRANT_STORAGE_KEY ||
        event.storageArea !== window.localStorage
      ) {
        return;
      }
      privilegeOperationGenerationRef.current += 1;
      privilegeRestoreInFlightRef.current = null;
      setPrivilegeGrant(null);
      if (event.newValue === null) {
        setStoredPrivilegeGrant({
          clearInvalidRecord: false,
          error: null,
          grant: null,
        });
        closePrivilegeUnlock();
        return;
      }
      const stored = readStoredPrivilegeGrant();
      setStoredPrivilegeGrant(stored);
      setPrivilegeRestoreError(stored.error);
    };
    window.addEventListener("storage", handlePrivilegeStorage);
    return () => {
      window.removeEventListener("storage", handlePrivilegeStorage);
    };
  }, []);
  const lockPrivilege = useCallback(() => {
    clearPrivilegeMaterial();
    closePrivilegeUnlock();
  }, [clearPrivilegeMaterial, closePrivilegeUnlock]);
  const openPrivilegeUnlock = useCallback(
    () => setPrivilegeUnlockOpen(true),
    [],
  );
  /**
   * Returns the signing key, asking for the unlock first when needed, so the
   * action that needed it simply continues. Null means the person cancelled.
   */
  const ensureUnlocked = useCallback(
    async (reason?: string): Promise<DerivedPrivilegeMaterial | null> => {
      // A saved unlock may still be on its way after a reload.
      await privilegeRestoreInFlightRef.current?.promise.catch(() => undefined);
      if (privilegeMaterialRef.current) return privilegeMaterialRef.current;
      waitingForUnlockRef.current?.(null);
      setUnlockReason(reason ?? null);
      setPrivilegeUnlockOpen(true);
      return new Promise((resolve) => {
        waitingForUnlockRef.current = resolve;
      });
    },
    [],
  );
  return {
    closePrivilegeUnlock,
    ensureUnlocked,
    lockPrivilege,
    openPrivilegeUnlock,
    privilegeMaterial,
    privilegeRestoreError,
    privilegeUnlockOpen,
    setPrivilegeMaterial,
    unlockReason,
  };
}
