import { useConsole } from "../../console/ConsoleContext";
import { requestFromCheck, type RuleDraft } from "./ruleDraft";
import { listenersOf, listenerWords } from "./ruleImpact";
import { SheetPart } from "./SheetPart";
import { useMayReadWebhooks } from "./useMayReadWebhooks";

/** Who would hear about alerts of this draft, worked out while it is edited. */
export function RuleListeners({ draft }: { draft: RuleDraft }) {
  const { dashboard } = useConsole();
  const mayRead = useMayReadWebhooks();
  if (!mayRead) return null;
  if (dashboard.fleetListReads["webhook rules"]?.error !== null)
    return (
      <SheetPart title="Who is told">
        <p>Webhook coverage is unavailable.</p>
      </SheetPart>
    );
  // Ids that no stored webhook can name, because these do not exist yet.
  const listeners = listenersOf(
    { id: draft.id ?? "new", name: draft.name.trim() },
    draft.checks
      .filter((check) => check.enabled)
      .map((check) => ({ ...requestFromCheck(check), id: check.id ?? "new" })),
    dashboard.webhookRules,
  );
  return (
    <SheetPart title="Who is told">
      {listeners.length === 0 ? (
        <p className="muted">
          Nobody, the alerts only show up here. You can add a webhook after
          saving.
        </p>
      ) : (
        <ul className="alertReactions">
          {listeners.map((listener) => (
            <li key={listener.webhook.id}>
              <strong>{listener.webhook.name}</strong>
              <span className="muted">{listenerWords(listener)}</span>
            </li>
          ))}
        </ul>
      )}
    </SheetPart>
  );
}
