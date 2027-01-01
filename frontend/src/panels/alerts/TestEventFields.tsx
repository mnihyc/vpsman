import { useServers } from "../../console/navigation";
import { Field, Select, TextInput } from "../../ui/controls";
import { useLastOf } from "../../useLastOf";
import type { TestChoice } from "./useTestEvents";
import { testEventLabel, type TestEvent } from "./webhookTest";

/** Chooses the event a webhook is tested with. */
export function TestEventFields({
  choice,
  events,
  onChange,
}: {
  choice: TestChoice;
  events: readonly TestEvent[];
  onChange: (choice: TestChoice) => void;
}) {
  const { name } = useServers();
  const lastOf = useLastOf(choice, choice.kind);
  return (
    <>
      <Field label="Test with">
        <Select
          onChange={(event) => {
            const { value } = event.target;
            onChange(
              value === "blank"
                ? { kind: "blank" }
                : value === "other"
                  ? (lastOf(value) ?? {
                      eventId: "",
                      eventKind: "job.status",
                      kind: "other",
                    })
                  : { id: value, kind: "alert" },
            );
          }}
          value={choice.kind === "alert" ? choice.id : choice.kind}
        >
          {events.length > 0 && (
            <optgroup label="Recent alerts">
              {events.map((event) => (
                <option key={event.id} value={event.id ?? ""}>
                  {testEventLabel(event, name)}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Other">
            <option value="blank">A blank event</option>
            <option value="other">An event by its ID</option>
          </optgroup>
        </Select>
      </Field>
      {choice.kind === "other" && (
        <div className="alertPair">
          <Field
            hint="For example job.status or job.target.status"
            label="Kind of event"
          >
            <TextInput
              code
              onChange={(event) =>
                onChange({ ...choice, eventKind: event.target.value })
              }
              value={choice.eventKind}
            />
          </Field>
          <Field
            hint="For a job: job:<job ID>:status:<result>. The job ID is on the page of the job."
            label="Event ID"
          >
            <TextInput
              code
              onChange={(event) =>
                onChange({ ...choice, eventId: event.target.value })
              }
              value={choice.eventId}
            />
          </Field>
        </div>
      )}
    </>
  );
}
