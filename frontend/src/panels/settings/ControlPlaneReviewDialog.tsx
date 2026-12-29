import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { CodeBlock, Notice } from "../../ui/display";
import { Disclosure } from "../../ui/page";
import { ChangeList } from "../config/ChangeList";
import { formatSettingValue } from "../config/settingValues";
import { controlPlaneSetting, serviceNames } from "./controlPlaneSettings";
import type { ControlPlaneDraft } from "./useControlPlaneDraft";

/** What changes, what needs a restart, and what gets lost on the way. */
export function ControlPlaneReviewDialog({
  draft,
}: {
  draft: ControlPlaneDraft;
}) {
  const { review } = draft;
  const changes = review?.changes ?? [];
  const count =
    changes.length === 1 ? "1 setting" : `${changes.length} settings`;
  return (
    <ConfirmationPrompt
      confirmLabel={changes.length > 0 ? `Change ${count}` : "Save the text"}
      error={draft.saveError}
      onCancel={draft.closeReview}
      onConfirm={draft.save}
      open={review !== null}
      pending={draft.saving}
      size="lg"
      title={
        changes.length > 0
          ? `Change ${count} of the control plane?`
          : "Save the new text?"
      }
    >
      {review && (
        <>
          {review.restart.size > 0 && (
            <Notice
              title={`Takes effect after a restart of ${serviceNames(review.restart.keys())}`}
              tone="info"
            >
              {settingNames([...review.restart.values()].flat())}
            </Notice>
          )}
          {!review.keptComments && (
            <Notice title="Comments in the file are lost" tone="warn">
              One of these values is written in an unusual way, so the whole
              file is written anew. To keep the comments, change it as text.
            </Notice>
          )}
          {changes.length > 0 ? (
            <ChangeList
              items={changes.map(({ after, before, key }) => {
                const spec = controlPlaneSetting(key) ?? { kind: "text" };
                return {
                  after:
                    after === undefined
                      ? defaultText(key)
                      : formatSettingValue(spec, after),
                  before:
                    before === undefined
                      ? defaultText(key)
                      : formatSettingValue(spec, before),
                  id: key,
                  name: controlPlaneSetting(key)?.name ?? key,
                };
              })}
              label="Changes"
            />
          ) : (
            <Notice tone="info">
              Only comments, order or spelling change. Every value stays as it
              is.
            </Notice>
          )}
          <Disclosure label="Technical details">
            <CodeBlock>{withoutSecrets(review.text)}</CodeBlock>
          </Disclosure>
        </>
      )}
    </ConfirmationPrompt>
  );
}

/** What applies while the file says nothing about a setting. */
function defaultText(key: string): string {
  const spec = controlPlaneSetting(key);
  return spec?.defaultValue === undefined
    ? "Not set"
    : `${formatSettingValue(spec, spec.defaultValue)} (default)`;
}

/** Names for a sentence, each once, in the order of the changes. */
export function settingNames(keys: readonly string[]): string {
  return [...new Set(keys)]
    .map((key) => controlPlaneSetting(key)?.name ?? key)
    .join(", ");
}

/** The file as it will be written, without the password of the database. */
function withoutSecrets(text: string): string {
  return text.replace(
    /^(\s*postgres_url\s*=\s*).*$/gm,
    (_line, start: string) => `${start}"(hidden)"`,
  );
}
