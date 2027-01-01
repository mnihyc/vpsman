import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ConfirmationPrompt,
  type ConfirmationPromptItem,
} from "../components/ConfirmationPrompt";
import { errorText } from "../errorText";
import { onReturn } from "../historyEntryState";

export type ConfirmRequest = {
  cancelLabel?: string;
  children?: ReactNode;
  confirmLabel: string;
  detail?: ReactNode;
  items?: ConfirmationPromptItem[];
  /**
   * The confirmed action. The dialog stays open while it runs; if it throws,
   * the message is shown in the dialog and the action can be repeated.
   */
  run: () => Promise<unknown> | unknown;
  size?: "lg" | "md" | "xl";
  title: string;
  tone?: "danger" | "normal" | "warning";
  typedConfirmationText?: string;
};

/** Resolves true once the action has succeeded, false when it was cancelled. */
type Confirm = (request: ConfirmRequest) => Promise<boolean>;

const ConfirmContext = createContext<Confirm | null>(null);

export function useConfirm(): Confirm {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error("useConfirm needs a ConfirmProvider");
  return confirm;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settleRef = useRef<((confirmed: boolean) => void) | null>(null);

  const confirm = useCallback<Confirm>((next) => {
    settleRef.current?.(false);
    setRequest(next);
    setError(null);
    setPending(false);
    setOpen(true);
    return new Promise((resolve) => {
      settleRef.current = resolve;
    });
  }, []);

  const settle = useCallback((confirmed: boolean) => {
    setOpen(false);
    settleRef.current?.(confirmed);
    settleRef.current = null;
  }, []);

  const cancel = useCallback(() => settle(false), [settle]);
  // Back leaves what the question is about. Nothing is done unasked then, and
  // leaving asks its own question if something would be lost.
  useEffect(() => (pending ? undefined : onReturn(cancel)), [cancel, pending]);

  async function run(current: ConfirmRequest) {
    setPending(true);
    setError(null);
    try {
      await current.run();
      settle(true);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {request && (
        <ConfirmationPrompt
          cancelLabel={request.cancelLabel}
          confirmLabel={request.confirmLabel}
          detail={request.detail}
          error={error}
          items={request.items}
          onCancel={cancel}
          onConfirm={() => run(request)}
          open={open}
          pending={pending}
          size={request.size}
          title={request.title}
          tone={request.tone}
          typedConfirmationText={request.typedConfirmationText}
        >
          {request.children}
        </ConfirmationPrompt>
      )}
    </ConfirmContext.Provider>
  );
}
