import { displayArtistId, type EventDisplayOrdering } from "@/lib/eventDisplayOrder";
import { displayNameWithFallback } from "@/lib/display";
import { eventDisplayName, eventDisplayPlain } from "@/lib/eventDisplay";
import { createResilientOfficialOrdering } from "@/lib/officialOrder";
import { resolveUnitColor } from "@/lib/artistColor";
import { unitLinksOnDay } from "@/lib/membershipDates";
import type {
  ReactionCountsMap,
  LiveSetlistItem,
  UnitsCardItem,
  PerformersCardItem,
  EventPerformerSummary,
  EventRosterEntry,
  RosterArtist,
} from "@/lib/types/setlist";

// Re-export so import sites that already use this module's name for
// the event-performer summary type don't need to switch to importing
// from `@/lib/types/setlist`. Original definition lives there to keep
// `lib/` strictly type-layer for cross-module shapes.
export type { EventPerformerSummary };

/**
 * Combined sidebar derivation for the live event page.
 *
 * Produces the two sidebar payloads that feed `<UnitsCard>` and
 * `<PerformersCard>`. A line-for-line port of the inline server-side
 * derivation that previously lived in
 * `src/app/[locale]/events/[id]/[[...slug]]/page.tsx:533-694`. Lifted
 * here so the same pure function runs:
 *
 *   1. Server-side at SSR (so first paint matches today's HTML byte-
 *      for-byte and SEO/static crawlers see the populated sidebar).
 *   2. Client-side inside `LiveEventLayout` whenever
 *      `useSetlistPolling` ticks, so the sidebar reflects new setlist
 *      items / performers without a page reload.
 *
 * The two cards share a single walk: building the unit map twice
 * (once per card) would walk `setlistItems[].artists` and
 * `setlistItems[].performers` 4× per derivation. Combined into one
 * call returning `{ units, performers }` keeps it at 3 walks
 * (Pass-1 collect units, Pass-2 fill members, Pass-3 collect
 * performers) and shares the unit-color resolution.
 *
 * SSR and polling must agree — any divergence would flash on first poll
 * (server-rendered shape ≠ client-derived shape). The unit tests in
 * `src/__tests__/unit/performers-card.test.tsx` and
 * `src/__tests__/unit/units-card.test.tsx` cover the cards
 * themselves; this helper's correctness is exercised end-to-end
 * by the page render.
 */
export function deriveSidebarUnitsAndPerformers(
  items: LiveSetlistItem[],
  eventPerformers: EventPerformerSummary[],
  locale: string,
  unknownArtistLabel: string,
  unknownPerformerLabel: string,
  ordering?: EventDisplayOrdering,
  rosterGroupIds?: Readonly<Record<string, string>>,
): { units: UnitsCardItem[]; performers: PerformersCardItem[] } {
  const rosterById = new Map(
    eventPerformers.map((performer) => [performer.stageIdentityId, performer]),
  );

  const isGuest = (id: string) => ordering?.isGuest(id) ?? rosterById.get(id)?.isGuest ?? false;

  // Internal extension: keep `resolvedColor` on the unit map so the
  // performer-pill walk can read it without re-running
  // `resolveUnitColor`. Stripped before returning the public
  // `UnitsCardItem` shape.
  type SidebarUnitInternal = UnitsCardItem & { resolvedColor: string };

  // Pass 1: collect unique units (deduped by Artist.id, type === "unit"
  // only, first-seen order preserved). Each unit's color is resolved
  // here so the Units card's color bar and the Performers card's pill
  // tint stay in lockstep.
  const unitsById = new Map<string, SidebarUnitInternal>();
  const memberSeen = new Map<string, Set<string>>();
  const memberById = new Map<string, LiveSetlistItem["performers"][number]["stageIdentity"]>();
  const creditedUnitIds = new Map<string, ReturnType<typeof displayArtistId>>();
  for (const item of items) {
    for (const a of item.artists) {
      if (a.artist.type !== "unit") continue;
      const id = String(displayArtistId(a.artist));
      if (unitsById.has(id)) continue;
      // Full unit name (operator preference: the sidebar has the room
      // for the full title, and the short name reads as too compressed
      // for a label that also serves as the section header for its
      // members sublist).
      const name =
        displayNameWithFallback(
          a.artist,
          a.artist.translations,
          locale,
          "full",
        ) || unknownArtistLabel;
      unitsById.set(id, {
        id,
        slug: a.artist.slug,
        name,
        displayName: eventDisplayName(a.artist, locale),
        color: a.artist.color ?? null,
        resolvedColor: resolveUnitColor(a.artist),
        members: [],
      });
      memberSeen.set(id, new Set());
      creditedUnitIds.set(id, displayArtistId(a.artist));
    }
  }

  // Membership is matched PER ITEM: a performer counts as a member of a
  // unit only for items that credit that unit. Matching every link
  // against every unit credited anywhere in the show breaks on unit
  // transfers — after Seras joined DOLLCHESTRA, any older show that
  // credited both Edel Note and DOLLCHESTRA would list her under both.
  // Link dates are deliberately NOT consulted: the stored affiliation
  // dates follow the story's school year, not real performances
  // (graduates kept performing with their units after their end date),
  // and the explicit item credit is the better evidence of which unit
  // a member performed as. Replayed against the 2026-12-18 prod dump,
  // this rule reproduced every past show's unit sublists exactly.
  const itemUnitIds = (item: LiveSetlistItem) =>
    new Set(
      item.artists
        .filter((a) => a.artist.type === "unit")
        .map((a) => String(displayArtistId(a.artist))),
    );
  const linkUnitId = (link: { artistId: number; orderArtistId?: string }) =>
    link.orderArtistId ?? String(link.artistId);

  // Units each performer actually performed as (item credit + own link).
  const performedUnits = new Map<string, Set<string>>();

  // Helper: pick the primary unit for a performer — the first of their
  // links (link order, as before) that points at a unit they performed
  // as at this event. Returns null when none does, so the scheduled
  // lineup can supply the tint.
  const pickPrimaryUnit = (
    performerId: string,
    links: ReadonlyArray<{ artistId: number; orderArtistId?: string }>,
  ): SidebarUnitInternal | null => {
    const performed = performedUnits.get(performerId);
    if (!performed) return null;
    for (const link of links) {
      const id = linkUnitId(link);
      const unit = performed.has(id) ? unitsById.get(id) : undefined;
      if (unit) return unit;
    }
    return null;
  };

  // Pass 2: populate per-unit member lists.
  // Track per-unit `hasHostMember` (any non-guest performer who
  // performed as this unit at this event). A unit ending up with no host
  // member is marked `isGuest: true` for the sidebar suffix — covers
  // the case where a visiting unit is credited via SetlistItemArtist
  // (e.g. opener band) and only its own members performed under it.
  const unitHasHostMember = new Map<string, boolean>();
  for (const id of unitsById.keys()) unitHasHostMember.set(id, false);

  for (const item of items) {
    const creditedUnits = itemUnitIds(item);
    for (const p of item.performers) {
      memberById.set(p.stageIdentity.id, p.stageIdentity);
      const links = (p.stageIdentity.artistLinks ?? []).filter((link) => creditedUnits.has(linkUnitId(link)));
      // Guests too: their pill tint follows the unit they performed as.
      for (const link of links) {
        const performed = performedUnits.get(p.stageIdentity.id) ?? new Set<string>();
        performed.add(linkUnitId(link));
        performedUnits.set(p.stageIdentity.id, performed);
      }
      // D10a: skip guests entirely from member-sublist building.
      // They still surface in the PerformersCard with the D9
      // "· 게스트" suffix; they just don't pollute host-unit sublists
      // when their `artistLinks` happen to match a host unit
      // (returning graduate, cross-affiliation).
      if (isGuest(p.stageIdentity.id)) continue;
      for (const link of links) {
        const unitId = linkUnitId(link);
        const u = unitsById.get(unitId);
        if (!u) continue;
        unitHasHostMember.set(unitId, true);
        const members = memberSeen.get(unitId)!;
        if (members.has(p.stageIdentity.id)) continue;
        members.add(p.stageIdentity.id);
        u.members.push(
          eventDisplayPlain(eventDisplayName(p.stageIdentity, locale)) || unknownPerformerLabel,
        );
      }
    }
  }

  // Drop `resolvedColor` from the public Units payload — `UnitsCard`
  // recomputes its own per-row accent from `color` via `resolveUnitColor`.
  // Each unit is tagged `isGuest` (D9): guest = no non-guest performer
  // at this event linked to it. Hosts sort first, guests last; relative
  // first-appearance order preserved within each group.
  const allUnits: UnitsCardItem[] = [...unitsById.values()].map(
    ({ id, slug, name, displayName, color, members }) => ({
      id,
      slug,
      name,
      displayName,
      color,
      members: ordering ? ordering.sortMembers([...memberSeen.get(id)!], (memberId) => memberById.get(memberId)!, {
        kind: "artist", artistId: creditedUnitIds.get(id)!,
      }).map((memberId) => {
        const member = memberById.get(memberId)!;
        return eventDisplayPlain(eventDisplayName(member, locale)) || unknownPerformerLabel;
      }) : members,
      isGuest: !unitHasHostMember.get(id),
    }),
  );
  const sortedUnits: UnitsCardItem[] = ordering ? ordering.sortArtists(allUnits, (u) => ({
    artistId: creditedUnitIds.get(u.id)!, isGuest: u.isGuest,
  })) : [
    ...allUnits.filter((u) => !u.isGuest),
    ...allUnits.filter((u) => u.isGuest),
  ];

  // Performer cards use the credited unit or scheduled lineup tint. Names use
  // the FULL cascade per operator preference — sidebar pills have
  // room and the full form is unambiguous when scanning.
  const performerSeen = new Map<string, PerformersCardItem>();
  for (const item of items) {
    for (const p of item.performers) {
      const id = p.stageIdentity.id;
      if (performerSeen.has(id)) continue;
      const name =
        displayNameWithFallback(
          p.stageIdentity,
          p.stageIdentity.translations,
          locale,
          "full",
        ) || unknownPerformerLabel;
      const primaryUnit = pickPrimaryUnit(id, p.stageIdentity.artistLinks ?? []);
      performerSeen.set(id, {
        id,
        name,
        displayName: eventDisplayName(p.stageIdentity, locale),
        color:
          primaryUnit?.resolvedColor ?? rosterById.get(id)?.rosterColor ?? resolveUnitColor({ color: null }),
        isGuest: isGuest(id),
      });
    }
  }
  const allPerformers = [...performerSeen.values()];
  const sortedPerformers: PerformersCardItem[] = ordering ? ordering.sortMembers(allPerformers, (p) => memberById.get(p.id)!, { kind: "mixed" }, (id) => rosterGroupIds?.[id] ? [rosterGroupIds[id]] : []) : [
    ...allPerformers.filter((p) => !p.isGuest),
    ...allPerformers.filter((p) => p.isGuest),
  ];

  return { units: sortedUnits, performers: sortedPerformers };
}

/** A top-level group in the pre-show lineup (also feeds JSON-LD `performer`). */
export interface LineupGroup {
  id: string;
  slug: string;
  name: string;
  displayName: ReturnType<typeof eventDisplayName>;
  isGuest: boolean;
}

export interface Lineup {
  units: UnitsCardItem[];
  performers: PerformersCardItem[];
  groups: LineupGroup[];
  groupByPerformerId: Record<string, string>;
}

/**
 * Pre-show sidebar lineup, built from the event's own roster
 * (`EventPerformer` + each stage identity's `artistLinks`) instead of
 * from setlist items. Upcoming pages have no items, so the item-derived
 * sidebar is empty — which (together with the zero counters) is what
 * made Google classify them as Soft 404. Once the first item lands the
 * caller switches back to `deriveSidebarUnitsAndPerformers`, so the
 * live/post-show sidebar keeps reflecting who actually performed.
 *
 * Grouping rules — tuned against the real Fes roster, whose links are
 * noisier than a single-group event suggests:
 *
 *   - **Section group** per performer = their top-level (no parent,
 *     non-unit, non-solo) group with the MOST roster members.
 *     Cross-group collab groups (AiScReam: one member each from four
 *     groups; GKSS) also sit at the top level, so "first group link"
 *     would misfile anyone in one; the headcount makes the home group
 *     win.
 *   - **Units** = `type === "unit"` links whose parent is the
 *     performer's section group. When any of a group's roster units is
 *     `isMainUnit`, only main units are shown (蓮ノ空 → Cerise /
 *     DOLLCHESTRA / Mira-Cra / Edel Note, not derivative pairs like
 *     かほめぐ♡じぇらーと); a group with no main unit flagged
 *     (いきづらい部！ today) shows all of its units rather than none.
 *     Solo "artists" never show. Links are read for the event's day
 *     (`unitLinksOnDay`): a member who transferred units shows only the
 *     unit current on that day.
 *   - Guests mirror the live sidebar (D10a/D9): a pill with the guest
 *     suffix, never counted into a group/unit member list; a group or
 *     unit with no host member is itself marked guest and sorts last.
 *
 * Ordering happens after the existing grouping and membership decisions.
 */
export function deriveLineupFromRoster(
  roster: EventRosterEntry[],
  locale: string,
  unknownArtistLabel: string,
  unknownPerformerLabel: string,
  /** The event's UTC day (`utcDay`); null = undated, every link counts. */
  eventDay: string | null = null,
): Lineup {
  const rosterArtistId = (artist: RosterArtist) => artist.orderId ?? String(artist.id);
  const parentId = (artist: RosterArtist) => artist.orderParentId ?? artist.parentArtistId?.toString() ?? null;
  const isTopLevelGroup = (a: RosterArtist) =>
    a.type === "group" && parentId(a) === null;
  const liveLinks = (e: EventRosterEntry) =>
    e.stageIdentity.artistLinks
      .map((l) => l.artist)
      .filter((a) => !a.isDeleted);

  // Roster headcount per top-level group — the tiebreaker that keeps a
  // collab group from stealing anyone's section.
  const groupHeadcount = new Map<string, number>();
  for (const e of roster) {
    for (const a of liveLinks(e)) {
      if (!isTopLevelGroup(a)) continue;
      groupHeadcount.set(rosterArtistId(a), (groupHeadcount.get(rosterArtistId(a)) ?? 0) + 1);
    }
  }
  const sectionGroupOf = (e: EventRosterEntry): RosterArtist | null => {
    let best: RosterArtist | null = null;
    for (const a of liveLinks(e)) {
      if (!isTopLevelGroup(a)) continue;
      // Strict `>` keeps the first-listed group on a tie.
      if (!best || groupHeadcount.get(rosterArtistId(a))! > groupHeadcount.get(rosterArtistId(best))!) {
        best = a;
      }
    }
    return best;
  };

  const rosterArtists = new Map(roster.flatMap((e) => liveLinks(e)).map((a) => [a.orderId ?? String(a.id), a]));
  const ordering = createResilientOfficialOrdering([...rosterArtists.values()].map((a) => ({
    id: a.orderId ?? a.id, parentArtistId: a.orderParentId ?? a.parentArtistId, type: a.type, sortOrder: a.sortOrder ?? null,
  })));
  const memberKey = (e: EventRosterEntry) => ({
    id: e.stageIdentity.id, sortOrder: e.stageIdentity.sortOrder ?? null,
    createdAt: e.stageIdentity.createdAt ?? "1970-01-01T00:00:00Z",
    membershipOrders: e.stageIdentity.artistLinks.map((l) => ({ artistId: l.artist.orderId ?? l.artist.id, sortOrder: l.sortOrder ?? null })),
    groupArtistIds: [], isGuest: e.isGuest,
  });
  const performerName = (e: EventRosterEntry) =>
    displayNameWithFallback(
      e.stageIdentity,
      e.stageIdentity.translations,
      locale,
      "full",
    ) || unknownPerformerLabel;
  const artistName = (a: RosterArtist) =>
    displayNameWithFallback(a, a.translations, locale, "full") ||
    unknownArtistLabel;

  type Bucket = {
    artist: RosterArtist;
    members: EventRosterEntry[];
    memberIds: Set<string>;
    hasHost: boolean;
  };
  type GroupBucket = Bucket & { units: Map<string, Bucket> };
  const newBucket = (artist: RosterArtist): Bucket => ({
    artist,
    members: [],
    memberIds: new Set(),
    hasHost: false,
  });
  const addMember = (b: Bucket, e: EventRosterEntry) => {
    if (e.isGuest) return;
    b.hasHost = true;
    if (b.memberIds.has(e.stageIdentity.id)) return;
    b.memberIds.add(e.stageIdentity.id);
    b.members.push(e);
  };

  const groups = new Map<string, GroupBucket>();
  const sectionOf = new Map<string, RosterArtist | null>();
  const unitsOf = new Map<string, RosterArtist[]>();
  for (const e of roster) {
    const section = sectionGroupOf(e);
    sectionOf.set(e.stageIdentity.id, section);
    if (!section) continue;
    let g = groups.get(rosterArtistId(section));
    if (!g) {
      g = { ...newBucket(section), units: new Map() };
      groups.set(rosterArtistId(section), g);
    }
    addMember(g, e);
    // Units for the event's day: a member who transferred shows only the
    // new unit; one whose stored links all ended keeps them (see
    // `unitLinksOnDay`). The pill tint below reads the same list.
    const unitLinks = unitLinksOnDay(
      e.stageIdentity.artistLinks.filter(({ artist: a }) =>
        !a.isDeleted && a.type === "unit" && parentId(a) === rosterArtistId(section)),
      eventDay,
    );
    unitsOf.set(e.stageIdentity.id, unitLinks.map((link) => link.artist));
    for (const { artist: a } of unitLinks) {
      let u = g.units.get(rosterArtistId(a));
      if (!u) {
        u = newBucket(a);
        g.units.set(rosterArtistId(a), u);
      }
      addMember(u, e);
    }
  }

  const toRow = (b: Bucket, kind: "group" | "unit"): UnitsCardItem => ({
    id: rosterArtistId(b.artist),
    slug: b.artist.slug,
    name: artistName(b.artist),
    displayName: eventDisplayName(b.artist, locale),
    color: b.artist.color ?? null,
    members: ordering.sortMembers(b.members, memberKey, { kind: "artist", artistId: b.artist.orderId ?? b.artist.id })
      .map((member) => eventDisplayPlain(eventDisplayName(member.stageIdentity, locale)) || unknownPerformerLabel),
    isGuest: !b.hasHost,
    kind,
  });

  const sortBuckets = <T extends Bucket>(buckets: T[]) => ordering.sortArtists(buckets, (b) => ({ artistId: b.artist.orderId ?? b.artist.id, isGuest: !b.hasHost }));
  const orderedGroups = sortBuckets([...groups.values()]);

  // Units actually shown per group (main-unit filter applied). Kept for
  // the pill-tint lookup below so a pill is never tinted by a unit the
  // card doesn't list.
  const shownUnitIdsByGroup = new Map<string, Set<string>>();
  const units: UnitsCardItem[] = [];
  for (const g of orderedGroups) {
    const all = [...g.units.values()];
    const shown = all.some((u) => u.artist.isMainUnit)
      ? all.filter((u) => u.artist.isMainUnit)
      : all;
    shownUnitIdsByGroup.set(
      rosterArtistId(g.artist),
      new Set(shown.map((u) => rosterArtistId(u.artist))),
    );
    units.push(toRow(g, "group"));
    units.push(...sortBuckets(shown).map((u) => toRow(u, "unit")));
  }

  // Pills: section order first, official member order within a section; a
  // performer with no section group (data gap) goes after every section.
  const orderedRoster = ordering.sortMembers(roster, (e) => {
    const section = sectionOf.get(e.stageIdentity.id);
    return { ...memberKey(e), groupArtistIds: section ? [section.orderId ?? section.id] : [] };
  }, { kind: "mixed" });
  const performerRows = orderedRoster.map((e) => {
    const section = sectionOf.get(e.stageIdentity.id) ?? null;
    const shownIds = section ? shownUnitIdsByGroup.get(rosterArtistId(section)) : undefined;
    const primaryUnit = shownIds
      ? unitsOf.get(e.stageIdentity.id)?.find((a) => shownIds.has(rosterArtistId(a)))
      : undefined;
    const item: PerformersCardItem = {
      id: e.stageIdentity.id,
      slug: e.stageIdentity.slug,
      name: performerName(e),
      displayName: eventDisplayName(e.stageIdentity, locale),
      color: resolveUnitColor(primaryUnit ?? section ?? { color: null }),
      isGuest: e.isGuest,
    };
    return item;
  });

  return {
    units,
    performers: performerRows,
    groupByPerformerId: Object.fromEntries([...sectionOf].flatMap(([id, group]) => group ? [[id, rosterArtistId(group)]] : [])),
    groups: orderedGroups.map((g) => ({
      id: rosterArtistId(g.artist),
      slug: g.artist.slug,
      name: artistName(g.artist),
      displayName: eventDisplayName(g.artist, locale),
      isGuest: !g.hasHost,
    })),
  };
}

/**
 * Total song-typed setlist items (excludes mc/video/interval, plus
 * placeholder song-typed items with no song row attached yet). The
 * predicate matches `<LiveSetlist>`'s subtitle filter exactly so the
 * sidebar pill (`X songs` in `EventHeader`) and the setlist card
 * subtitle (`X songs` next to `Y items`) stay in sync — an admin-
 * created song placeholder without a song picked yet must not inflate
 * one but not the other.
 */
export function deriveSongsCount(items: LiveSetlistItem[]): number {
  return items.filter((i) => i.type === "song" && i.songs.length > 0).length;
}

/**
 * Pre-formatted reaction count string (e.g. `"1.2K"` / `"1.2천"`) for
 * the EventHeader card, or `null` when there are no reactions at all —
 * the card hides the row then. A row of zero-stats on an otherwise
 * empty pre-show page is half of what Google reads as Soft 404, and
 * "💬 0" tells a human nothing either. Sums every reaction across every setlist item
 * and runs the result through `Intl.NumberFormat(locale, { notation:
 * "compact", maximumFractionDigits: 1 })` — passing a string instead
 * of a raw number to the card avoids any SSR-vs-client `Intl`
 * divergence (different ICU versions could produce slightly different
 * output for the same input).
 */
export function deriveReactionsValue(
  reactionCounts: ReactionCountsMap,
  locale: string,
): string | null {
  const total = Object.values(reactionCounts).reduce(
    (sum, perItem) =>
      sum + Object.values(perItem).reduce((s, n) => s + n, 0),
    0,
  );
  if (total === 0) return null;
  return new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(total);
}
