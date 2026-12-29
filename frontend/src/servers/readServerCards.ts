import type { MonitoringCardsPageView, MonitoringCardView } from "../types";

/**
 * Reads the cards of every server, page by page. A list that changes or
 * breaks between two pages is refused as a whole: a missing server must never
 * look like a server without problems. Resolves null once nobody wants it.
 */
export async function readServerCards(
  readPage: (offset: number) => Promise<MonitoringCardsPageView>,
  stillWanted: () => boolean,
): Promise<MonitoringCardView[] | null> {
  const cards: MonitoringCardView[] = [];
  const seen = new Set<string>();
  let offset = 0;
  for (;;) {
    const page = await readPage(offset);
    if (!stillWanted()) return null;
    if (page.offset !== offset) {
      throw new Error("The list of server metrics came in the wrong order.");
    }
    for (const card of page.items) {
      if (seen.has(card.client.id)) {
        throw new Error("The list of server metrics named a server twice.");
      }
      seen.add(card.client.id);
      cards.push(card);
    }
    if (cards.length > page.total) {
      throw new Error("The list of server metrics was longer than announced.");
    }
    if (page.next_offset === null) {
      if (cards.length !== page.total) {
        throw new Error("The list of server metrics ended too early.");
      }
      return cards;
    }
    if (
      page.items.length === 0 ||
      page.next_offset !== offset + page.items.length ||
      page.next_offset > page.total
    ) {
      throw new Error("The list of server metrics did not continue.");
    }
    offset = page.next_offset;
  }
}
