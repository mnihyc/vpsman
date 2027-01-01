import { useId, useState } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { serverCount } from "../../runTargets";
import { HelpTip, Select } from "../../ui/controls";
import { CopyValue, Facts, Notice, toast } from "../../ui/display";
import { Disclosure } from "../../ui/page";
import { useLastOf } from "../../useLastOf";
import {
  tryNormalizeVpsRuleValue,
  vpsRuleDefinition,
  type VpsRuleKey,
} from "../../vpsRules";
import { ChangeList } from "./ChangeList";
import { useResetWith } from "./ChangeSteps";
import { FactGroups } from "./FactFields";
import { FactInput } from "./FactInput";
import { ReviewFoot } from "./ReviewFoot";
import { ServerCount } from "./ServerCount";
import { AlertRuleUse } from "./ServerTraffic";
import {
  factChange,
  factChangeIsEmpty,
  factLabel,
  firstFactText,
  groupFactRows,
  type FactEdits,
} from "./trafficFacts";
import { factText } from "./trafficLook";
import { useFactReview, type FactReviewFlow } from "./useFactReview";

const GROUPS_SHOWN = 40;

/** Each value is kept, set or cleared on all chosen servers together. */
export function TrafficManyForm({
  expression,
  onDraft,
  onSaved,
  servers,
  serversReady,
}: {
  expression: string;
  onDraft: (draft: boolean) => void;
  /** A sheet closes; a page stays, with an empty form. */
  onSaved?: () => void;
  /** How many servers the expression matches right now. */
  servers: number;
  serversReady: () => boolean;
}) {
  const [edits, setEdits] = useState<FactEdits>({});
  const [errors, setErrors] = useState<Partial<Record<VpsRuleKey, string>>>({});
  const [tried, setTried] = useState(false);
  const flow = useFactReview((saved) => {
    setEdits({});
    setErrors({});
    setTried(false);
    onDraft(false);
    toast({ detail: serverCount(saved), title: "Traffic & billing saved" });
    onSaved?.();
  });
  useResetWith(expression, flow.reset);
  const keys = Object.keys(edits) as VpsRuleKey[];

  function change(key: VpsRuleKey, edit: FactEdits[VpsRuleKey]) {
    flow.reset();
    const { [key]: _gone, ...otherErrors } = errors;
    const { [key]: _old, ...otherEdits } = edits;
    const next = edit ? { ...otherEdits, [key]: edit } : otherEdits;
    setErrors(otherErrors);
    setEdits(next);
    onDraft(Object.keys(next).length > 0);
  }

  function review() {
    const ready = serversReady();
    setTried(true);
    const result = factChange(edits);
    setErrors(result.problems ?? {});
    if (!ready || result.problems || factChangeIsEmpty(result.change)) return;
    void flow.open(expression, result.change);
  }

  return (
    <>
      <FactGroups
        className="cfgRows cfgFacts"
        isSet={(key) => edits[key] !== undefined}
        problem={(key) => errors[key] !== undefined}
        render={(key) => (
          <ManyRow
            edit={edits[key]}
            error={errors[key]}
            key={key}
            name={key}
            onChange={(edit) => change(key, edit)}
            other={(name) => {
              const other = edits[name];
              return other?.kind === "set" ? other.text : other ? "" : null;
            }}
          />
        )}
      />
      <AlertRuleUse keys={keys} />
      {flow.error && (
        <Notice title="The change cannot be reviewed" tone="bad">
          {flow.error}
        </Notice>
      )}
      <Refused flow={flow} />
      <FactChangeReview flow={flow} />
      <ReviewFoot
        busy={flow.reviewing}
        onReview={review}
        problem={
          tried && keys.length === 0 ? "Set or clear a value first" : null
        }
        servers={servers}
      />
    </>
  );
}

function ManyRow({
  edit,
  error,
  name,
  onChange,
  other,
}: {
  edit: FactEdits[VpsRuleKey];
  error: string | undefined;
  name: VpsRuleKey;
  onChange: (edit: FactEdits[VpsRuleKey]) => void;
  /** What this change sets another value to. Null when it leaves it alone. */
  other: (key: VpsRuleKey) => string | null;
}) {
  const id = useId();
  const help = vpsRuleDefinition(name)?.help;
  const label = factLabel(name);
  const lastOf = useLastOf(edit, edit?.kind ?? "keep");
  return (
    <div className="cfgRow" data-changed={edit ? "true" : undefined}>
      <div className="cfgRowName">
        <label htmlFor={id}>{label}</label>
        {help && <HelpTip label={label}>{help}</HelpTip>}
      </div>
      <div className="cfgRowValue">
        <div className="cfgChoice">
          <Select
            id={id}
            onChange={(event) =>
              onChange(
                event.target.value === "keep"
                  ? undefined
                  : event.target.value === "clear"
                    ? { kind: "clear" }
                    : (lastOf("set") ?? {
                        kind: "set",
                        text: firstFactText(name),
                      }),
              )
            }
            options={[
              { label: "Keep", value: "keep" },
              { label: "Set to", value: "set" },
              { label: "Clear", value: "clear" },
            ]}
            value={edit?.kind ?? "keep"}
          />
          {edit?.kind === "set" && (
            <FactInput
              aria-describedby={error ? `${id}-error` : undefined}
              aria-invalid={error ? true : undefined}
              aria-label={`${label}, new value`}
              autoFocus
              label={label}
              name={name}
              onChange={(text) => onChange({ kind: "set", text })}
              onLeave={() => {
                const tidied = tryNormalizeVpsRuleValue(name, edit.text);
                if (tidied !== null && tidied !== edit.text) {
                  onChange({ kind: "set", text: tidied });
                }
              }}
              other={other}
              value={edit.text}
            />
          )}
        </div>
        {error && (
          <span className="fieldError" id={`${id}-error`} role="alert">
            {error}
          </span>
        )}
      </div>
    </div>
  );
}

/** Servers where the control plane does not accept a value, by reason. */
function Refused({ flow }: { flow: FactReviewFlow }) {
  if (flow.refused.length === 0) return null;
  const reasons = new Map<string, string[]>();
  for (const row of flow.refused) {
    for (const problem of row.problems) {
      const text = `${factLabel(row.key)}: ${problem}`;
      reasons.set(text, [...(reasons.get(text) ?? []), row.clientId]);
    }
  }
  return (
    <Notice title="Some values cannot be saved, so nothing was changed" tone="bad">
      <ul className="cfgRefused">
        {[...reasons].map(([text, ids]) => (
          <li key={text}>
            {text} (<ServerCount ids={[...new Set(ids)]} />)
          </li>
        ))}
      </ul>
    </Notice>
  );
}

function FactChangeReview({ flow }: { flow: FactReviewFlow }) {
  const { review } = flow;
  const rows = review?.rows ?? [];
  const groups = groupFactRows(rows);
  const ids = [...new Set(rows.map((row) => row.clientId))];
  const where = serverCount(ids.length);
  return (
    <ConfirmationPrompt
      confirmLabel={`Change ${where}`}
      detail="Kept on the control plane. Nothing is sent to the servers."
      error={flow.saveError}
      onCancel={flow.close}
      onConfirm={() => void flow.save()}
      open={review !== null}
      pending={flow.saving}
      size="lg"
      title={`Change traffic & billing of ${where}?`}
    >
      {review && (
        <>
          <ChangeList
            items={groups.slice(0, GROUPS_SHOWN).map((group) => ({
              after: factText(group.key, group.after),
              before: factText(group.key, group.before),
              id: JSON.stringify([group.key, group.before]),
              name: factLabel(group.key),
              servers: (
                <ServerCount ids={group.servers.map((row) => row.clientId)} />
              ),
            }))}
            label="Changes"
          />
          {groups.length > GROUPS_SHOWN && (
            <p className="muted">
              {groups.length - GROUPS_SHOWN} more changes of the same kind.
            </p>
          )}
          {review.unchanged > 0 && (
            <p className="muted">
              {review.unchanged === 1
                ? "One value already is what you entered."
                : `${review.unchanged} values already are what you entered.`}
            </p>
          )}
          <Disclosure label="Technical details">
            <Facts
              items={[
                {
                  label: "Servers",
                  value: (
                    <span className="code cfgWrap">{review.expression}</span>
                  ),
                },
                ...[review.clearPreview, review.setPreview].flatMap((preview) =>
                  preview
                    ? [
                        {
                          label: "Review",
                          value: (
                            <CopyValue
                              label="review hash"
                              value={preview.preview_hash}
                            />
                          ),
                        },
                      ]
                    : [],
                ),
              ]}
            />
          </Disclosure>
        </>
      )}
    </ConfirmationPrompt>
  );
}
