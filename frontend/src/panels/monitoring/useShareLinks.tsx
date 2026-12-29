import { ExternalLink } from "lucide-react";
import { useRef, useState } from "react";
import { shareRefusal } from "../../monitoring/shares";
import type { SharedPagesData } from "../../monitoring/useSharedPages";
import type { MonitoringShareView } from "../../types";
import { Button, Field, LinkButton, TextInput } from "../../ui/controls";
import { toast, useCopy } from "../../ui/display";
import { Dialog } from "../../ui/overlays";
import { formatTime } from "../../utils";

/** A link on screen, because it is new or could not be copied. */
export type ShownLink = {
  isNew: boolean;
  link: string;
  share: MonitoringShareView;
};

export type ShareLinks = {
  /** The page whose link is being fetched. */
  busyId: string | null;
  copy: (share: MonitoringShareView) => void;
  /** Counts as a visit, like every other opening of the page. */
  open: (share: MonitoringShareView) => void;
  show: (shown: ShownLink | null) => void;
  shown: ShownLink | null;
};

/** Links are fetched when they are needed and never kept. */
export function useShareLinks(data: SharedPagesData): ShareLinks {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [shown, show] = useState<ShownLink | null>(null);

  async function read(share: MonitoringShareView): Promise<string | null> {
    setBusyId(share.id);
    try {
      return await data.readLink(share.id);
    } catch (error) {
      toast({
        detail: shareRefusal(error).message,
        title: `The link of ${share.name} could not be read`,
        tone: "bad",
      });
      return null;
    } finally {
      setBusyId(null);
    }
  }

  async function copy(share: MonitoringShareView) {
    const link = await read(share);
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      show({ isNew: false, link, share });
      return;
    }
    toast({
      detail: `It works until ${formatTime(share.expires_at)}.`,
      title: `Link of ${share.name} copied`,
      tone: "ok",
    });
  }

  async function open(share: MonitoringShareView) {
    // Browsers only let a click open a tab, not an answer that comes later.
    const tab = window.open("about:blank", "_blank");
    const link = await read(share);
    if (!link) {
      tab?.close();
      return;
    }
    if (!tab) {
      show({ isNew: false, link, share });
      return;
    }
    tab.opener = null;
    tab.location.replace(link);
  }

  return {
    busyId,
    copy: (share) => void copy(share),
    open: (share) => void open(share),
    show,
    shown,
  };
}

/** The link itself, ready to copy. */
export function ShareLinkDialog({
  onClose,
  shown,
}: {
  onClose: () => void;
  shown: ShownLink | null;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  // The words stay while the dialog fades out.
  const last = useRef(shown);
  if (shown) last.current = shown;
  const { isNew, link, share } = last.current ?? {};
  const [copied, copy] = useCopy();
  if (!share || !link) return null;
  return (
    <Dialog
      footer={
        <>
          <span data-align="start">
            <LinkButton
              href={link}
              iconRight={ExternalLink}
              rel="noopener noreferrer"
              target="_blank"
            >
              Open page
            </LinkButton>
          </span>
          <Button onClick={onClose}>Done</Button>
          <Button onClick={() => void copy(link)} variant="primary">
            {copied ? "Copied" : "Copy link"}
          </Button>
        </>
      }
      onClose={onClose}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }}
      open={shown !== null}
      size="lg"
      title={
        isNew ? `${share.name} is ready to share` : `Link of ${share.name}`
      }
    >
      <Field
        hint={`Anybody who has this link can open the page until ${formatTime(share.expires_at)}, without signing in. You can copy it again from the list.`}
        label="Link"
      >
        <TextInput
          code
          onFocus={(event) => event.currentTarget.select()}
          readOnly
          ref={inputRef}
          value={link}
        />
      </Field>
    </Dialog>
  );
}
