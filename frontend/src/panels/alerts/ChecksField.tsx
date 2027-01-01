import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { alertSeverityLabel, alertSeverityTone } from "../../alertPresentation";
import { Button, Checkbox, IconButton, Menu } from "../../ui/controls";
import { Notice, Status } from "../../ui/display";
import { CheckFields } from "./CheckFields";
import { checkLine } from "./checkWords";
import type { CheckDraft } from "./ruleDraft";
import type { CheckProblems } from "./ruleProblems";
import { STARTERS } from "./starters";

/**
 * The checks of a rule. One check is simply part of the form; several get a
 * line each that says what they do, with their fields below it.
 */
export function ChecksField({
  checks,
  folded,
  onAdd,
  onChange,
  onFold,
  onRemove,
  problems,
  stored,
}: {
  checks: readonly CheckDraft[];
  /** The checks that only show their line. */
  folded: ReadonlySet<string>;
  onAdd: (check: CheckDraft) => void;
  onChange: (check: CheckDraft) => void;
  onFold: (key: string, folded: boolean) => void;
  onRemove: (key: string) => void;
  problems: Readonly<Record<string, CheckProblems>>;
  /** The checks as they were when the editor opened. */
  stored: readonly CheckDraft[];
}) {
  const fields = (check: CheckDraft) => (
    <CheckFields
      check={check}
      key={check.key}
      onChange={onChange}
      problems={problems[check.key] ?? NO_PROBLEMS}
      stored={stored.find(({ key }) => key === check.key) ?? null}
    />
  );

  const only = checks.length === 1 ? checks[0] : null;
  return (
    <div className="alertForm">
      {only ? (
        <>
          {!only.enabled && (
            <Notice
              action={
                <Button
                  onClick={() => onChange({ ...only, enabled: true })}
                  size="sm"
                >
                  Turn it on
                </Button>
              }
              tone="warn"
            >
              The only check of this rule is off, so nothing is watched.
            </Notice>
          )}
          {fields(only)}
        </>
      ) : (
        <section aria-label="Checks" className="alertChecksField">
          <h3>Checks</h3>
          <ul>
            {checks.map((check) => {
              const open = !folded.has(check.key);
              return (
                <li key={check.key}>
                  <div className="alertCheckHead">
                    <Checkbox
                      checked={check.enabled}
                      label={<span className="srOnly">{check.name} on</span>}
                      onChange={(enabled) => onChange({ ...check, enabled })}
                    />
                    <button
                      aria-expanded={open}
                      className="alertCheckOpen"
                      onClick={() => onFold(check.key, open)}
                      type="button"
                    >
                      <Status
                        tone={
                          check.enabled
                            ? alertSeverityTone(check.severity)
                            : "off"
                        }
                      >
                        {check.enabled
                          ? alertSeverityLabel(check.severity)
                          : "Off"}
                      </Status>
                      <span>{checkLine(check)}</span>
                      <ChevronDown aria-hidden />
                    </button>
                    <IconButton
                      icon={Trash2}
                      label={`Remove check: ${check.name}`}
                      onClick={() => onRemove(check.key)}
                      size="sm"
                    />
                  </div>
                  {open && fields(check)}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <div>
        <Menu
          align="start"
          items={STARTERS.filter(({ id }) => id !== "blank").map((starter) => ({
            description: starter.description,
            label: starter.label,
            onSelect: () => onAdd(starter.check()),
          }))}
          label="Add another check"
          trigger={
            <Button icon={Plus} size="sm" variant="link">
              Add another check
            </Button>
          }
        />
      </div>
    </div>
  );
}

const NO_PROBLEMS: CheckProblems = {};
