import { ownTextStart } from "./messageText";
import { draftExpression, type WebhookDraft } from "./webhookDraft";
import {
  defaultWebhookFilter,
  readWebhookFilter,
  type CustomFilter,
  type WebhookFilter,
  type WebhookTopic,
} from "./webhookFilter";

/**
 * The switches of a webhook: what it is about, and choices or text. Each kind
 * of event keeps what was chosen for it, the servers and the schedule stay the
 * same for all of them, and a text that says more than choices can comes back
 * on the way back.
 */

type Choices = Exclude<WebhookFilter, CustomFilter>;

export type WebhookAside = {
  /** What was chosen or written for the kinds of events that do not show now. */
  filters?: Partial<Record<WebhookTopic, WebhookFilter>>;
  /** The choices a written condition took the place of. */
  shown?: Choices;
  /** A written condition, and the text of the choices that took its place. */
  written?: { instead: string; text: string };
};

export function withTopic(
  draft: WebhookDraft,
  topic: WebhookTopic,
): WebhookDraft {
  if (topic === draft.filter.topic) return draft;
  const before = draft.aside.filters?.[topic];
  if (topic === "custom") {
    return switched(draft, before ?? { text: draftExpression(draft), topic });
  }
  const { filter, limited } = choicesOf(draft);
  if (filter.topic === topic) return switched(draft, filter, limited);
  const next = (before ?? defaultWebhookFilter(topic)) as Choices;
  const schedule =
    !before && "schedule" in filter && "schedule" in next
      ? { schedule: filter.schedule }
      : null;
  return switched(
    draft,
    { ...next, ...schedule, servers: filter.servers },
    limited,
  );
}

/** The choices of a webhook; for a written condition whether they say the same. */
export function choicesOf({ aside, filter, limited }: WebhookDraft): {
  filter: Choices;
  limited: boolean;
  same: boolean;
} {
  if (filter.topic !== "custom") return { filter, limited, same: true };
  const read = readWebhookFilter(filter.text);
  if (read.topic === "custom") {
    const usual = defaultWebhookFilter("alerts") as Choices;
    return { filter: aside.shown ?? usual, limited, same: false };
  }
  return read.servers
    ? { filter: read, limited: true, same: true }
    : {
        filter: { ...read, servers: aside.shown?.servers ?? "" },
        limited: false,
        same: true,
      };
}

/** Shows a written condition as choices. A text that says more waits. */
export function asChoices(draft: WebhookDraft): WebhookDraft {
  const { filter, limited } = choicesOf(draft);
  return switched(draft, filter, limited);
}

/** Shows the choices as text: as it was written, unless they changed. */
export function asText(draft: WebhookDraft): WebhookDraft {
  const text = draftExpression(draft);
  const { written } = draft.aside;
  return switched(draft, {
    text: written?.instead === text ? written.text : text,
    topic: "custom",
  });
}

function switched(
  draft: WebhookDraft,
  filter: WebhookFilter,
  limited = draft.limited,
): WebhookDraft {
  const before = draft.filter;
  const next = { ...draft, filter, limited };
  const aside = {
    ...draft.aside,
    filters: { ...draft.aside.filters, [before.topic]: before },
  };
  if (before.topic === "custom") {
    aside.written = { instead: draftExpression(next), text: before.text };
  } else {
    aside.shown = before;
    // The suggested text goes with the kind of event until it is changed.
    if (
      filter.topic !== "custom" &&
      draft.template === ownTextStart(before.topic)
    ) {
      next.template = ownTextStart(filter.topic);
    }
  }
  return { ...next, aside };
}
