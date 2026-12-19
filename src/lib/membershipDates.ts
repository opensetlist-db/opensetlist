/**
 * Date rules for `StageIdentityArtist` links (a member's affiliation with
 * a group / unit), shared by every surface that resolves "who was in this
 * unit for THIS event" — the pre-show lineup and both setlist-entry
 * default rosters. Kept in one place so a fix here reaches all of them.
 *
 * Days are UTC calendar days as `YYYY-MM-DD` strings (the columns are
 * `@db.Date`, stored at UTC midnight), so lexical order is date order.
 * `endDate` is the LAST active day (inclusive). A `null` day means the
 * target's date is unknown: every link then counts, as before dates
 * were consulted at all.
 *
 * Why end dates are mostly ignored: the stored dates follow the story's
 * school year, not the stage. Hasunosora's 103rd-year members have
 * links ending 2026-03-31 yet kept performing with their units through
 * the 103rd graduation concert in 2027-01, so filtering on `endDate`
 * would drop them from real lineups. A link that has not STARTED yet,
 * on the other hand, is unambiguous — Seras's DOLLCHESTRA link from
 * 2026-12-30 must not reach an earlier show. The one place an ended
 * link is dropped is `unitLinksOnDay`, and only when the member has a
 * current replacement (a transfer).
 */

/** The UTC calendar day of a stored `@db.Date` / timestamp value. */
export function utcDay(value: Date | string): string {
  return (typeof value === "string" ? value : value.toISOString()).slice(0, 10);
}

export type DatedLink = { startDate?: string | null; endDate?: string | null };

/** The link had begun by `day` (always true for an unknown day or start). */
export function linkStartedBy(link: DatedLink, day: string | null): boolean {
  return !day || !link.startDate || link.startDate <= day;
}

/** The link is in force on `day`: started, and not past its last day. */
export function linkActiveOn(link: DatedLink, day: string | null): boolean {
  return linkStartedBy(link, day) && (!day || !link.endDate || link.endDate >= day);
}

/**
 * One member's unit links to show for `day`: the ones in force that day
 * win; when none is (a member whose stored dates all ended — see above),
 * every link that had started. So a transferred member shows only the
 * new unit, while a member with only story-ended links keeps them.
 */
export function unitLinksOnDay<L extends DatedLink>(links: readonly L[], day: string | null): L[] {
  const started = links.filter((link) => linkStartedBy(link, day));
  const active = started.filter((link) => linkActiveOn(link, day));
  return active.length > 0 ? active : started;
}
