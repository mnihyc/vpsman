import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { alertSeverityLabel, alertSeverityTone } from "../../alertPresentation";
import { Button, Checkbox, IconButton, Menu } from "../../ui/controls";
import { Notice, Status } from "../../ui/display";
import { CheckFields } from "./CheckFields";
import { checkLine } from "./checkWords";
import type { MeasureId } from "./measures";
import { checkMeasure, withMeasure, type CheckDraft } from "./ruleDraft";
import type { CheckProblems } from "./ruleProblems";
import { STARTERS } from "./starters";

/**
 * The checks of a rule. One check is simply part of the form; several become a
 * list of sentences, of which one is open at a time.
 */
export function ChecksField({
  checks,
  onAdd,
  onChange,
  onOpen,
  onRemove,
  openKey,
  problems,
  stored,
}: {
  checks: readonly CheckDraft[];
  onAdd: (check: CheckDraft) => void;
  onChange: (check: CheckDraft) => void;
  onOpen: (key: string | null) => void;
  onRemove: (key: string) => void;
  /** The check that shows its fields when there are several. */
  openKey: string | null;
  problems: Readonly<Record<string, CheckProblems>>;
  /** The checks as they were when the editor opened. */
  stored: readonly CheckDraft[];
}) {
  const fields = (check: CheckDraft) => {
    const before = stored.find(({ key }) => key === check.key) ?? null;
    return (
      <CheckFields
        check={check}
        key={check.key}
        onChange={onChange}
        onMeasure={(measure) => onChange(changeMeasure(check, measure, before))}
        problems={problems[check.key] ?? NO_PROBLEMS}
        stored={before}
      />
    );
  };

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
              const open = check.key === openKey;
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
                      onClick={() => onOpen(open ? null : check.key)}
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

/** Going back to what the check watched before brings its settings back too. */
function changeMeasure(
  check: CheckDraft,
  measure: MeasureId,
  before: CheckDraft | null,
): CheckDraft {
  if (before && checkMeasure(before) === measure) {
    return { ...before, enabled: check.enabled };
  }
  return withMeasure(check, measure);
}
