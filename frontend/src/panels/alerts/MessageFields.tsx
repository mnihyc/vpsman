import { useRef } from "react";
import { alertCategoryLabel } from "../../alertPresentation";
import { InterfacesInput } from "../../components/InterfacesInput";
import { ALERT_EVENT_CATEGORIES } from "../../generated/protocolContracts";
import { Field, Select, TextArea, TextInput } from "../../ui/controls";
import { Disclosure } from "../../ui/page";
import { offeredValues } from "./checkValues";
import { FormRow } from "./FormRow";
import { InsertMenu, insertInto } from "./InsertMenu";
import type { CheckDraft } from "./ruleDraft";
import { usesTraffic, type CheckProblems } from "./ruleProblems";

/** What the alert says and where it is filed. Filled in, so rarely opened. */
export function MessageFields({
  check,
  onChange,
  problems,
}: {
  check: CheckDraft;
  onChange: (check: CheckDraft) => void;
  problems: CheckProblems;
}) {
  const title = useRef<HTMLInputElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const values = offeredValues(check);
  const wrong =
    problems.title || problems.detail || problems.name || problems.interfaces;
  const traffic = usesTraffic(check) || check.interfaces !== "";
  return (
    <Disclosure
      label="Message and details"
      needed={Boolean(wrong)}
      summary={check.title}
    >
      <div className="alertForm">
        <FormRow
          action={
            <InsertMenu
              items={values}
              label="Insert value"
              onInsert={(value) =>
                insertInto(title.current, check.title, value, (next) =>
                  onChange({ ...check, title: next }),
                )
              }
            />
          }
          error={problems.title}
          label="Title"
        >
          <TextInput
            aria-invalid={problems.title ? true : undefined}
            aria-label="Title"
            onChange={(event) =>
              onChange({ ...check, title: event.target.value })
            }
            ref={title}
            value={check.title}
          />
        </FormRow>
        <FormRow
          action={
            <InsertMenu
              items={values}
              label="Insert value"
              onInsert={(value) =>
                insertInto(text.current, check.detail, value, (next) =>
                  onChange({ ...check, detail: next }),
                )
              }
            />
          }
          error={problems.detail}
          label="Text"
        >
          <TextArea
            aria-invalid={problems.detail ? true : undefined}
            aria-label="Text"
            onChange={(event) =>
              onChange({ ...check, detail: event.target.value })
            }
            ref={text}
            rows={2}
            value={check.detail}
          />
        </FormRow>
        <div className="alertPair">
          <Field error={problems.name} label="Name of this check">
            <TextInput
              autoComplete="off"
              onChange={(event) =>
                onChange({ ...check, name: event.target.value })
              }
              value={check.name}
            />
          </Field>
          <Field label="Kind of alert">
            <Select
              onChange={(event) =>
                onChange({ ...check, category: event.target.value })
              }
              options={ALERT_EVENT_CATEGORIES.map((value) => ({
                label: alertCategoryLabel(value),
                value,
              }))}
              value={check.category}
            />
          </Field>
        </div>
        {traffic && (
          <Field error={problems.interfaces} label="Interfaces">
            <InterfacesInput
              kind="counted"
              label="Interfaces"
              modes={[{ label: "Those that each server counts", value: "" }]}
              onChange={(interfaces) => onChange({ ...check, interfaces })}
              used={null}
              value={check.interfaces}
            />
          </Field>
        )}
      </div>
    </Disclosure>
  );
}
