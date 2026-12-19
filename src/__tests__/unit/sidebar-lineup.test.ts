import { describe, it, expect } from "vitest";
import {
  deriveLineupFromRoster,
  deriveSidebarUnitsAndPerformers,
} from "@/lib/sidebarDerivations";
import { colors } from "@/styles/tokens";
import type {
  EventRosterEntry,
  LiveSetlistItem,
  RosterArtist,
} from "@/lib/types/setlist";

// Fixture shaped after the real 15th Fes roster: two host groups, a
// cross-group collab group (AiScReam-style) linking one member of
// each, main + derivative units, solo "artists", and one guest.
function artist(
  id: number,
  slug: string,
  type: RosterArtist["type"],
  opts: Partial<RosterArtist> = {},
): RosterArtist {
  return {
    id,
    slug,
    type,
    color: null,
    parentArtistId: null,
    isMainUnit: false,
    isDeleted: false,
    originalName: slug,
    originalShortName: null,
    originalLanguage: "ja",
    translations: [],
    ...opts,
  };
}

const hasu = artist(1, "hasunosora", "group", { originalName: "蓮ノ空" });
const niji = artist(24, "nijigasaki", "group", { originalName: "虹ヶ咲" });
const ikizurai = artist(44, "ikizurai-bu", "group");
const collab = artist(200, "aiscream", "group");
const ceriseColor = "#e91e8c";
const cerise = artist(2, "cerise-bouquet", "unit", {
  parentArtistId: 1,
  isMainUnit: true,
  color: ceriseColor,
});
const gelato = artist(3, "kaho-megu-gelato", "unit", { parentArtistId: 1 });
const azuna = artist(25, "azuna", "unit", { parentArtistId: 24, isMainUnit: true });
const chaki = artist(45, "chaki", "unit", { parentArtistId: 44 });
const callMe = artist(46, "call-me", "unit", { parentArtistId: 44 });
const solo = (id: number, parent: number) =>
  artist(id, `solo-${id}`, "solo", { parentArtistId: parent });

function member(
  id: string,
  links: RosterArtist[],
  isGuest = false,
): EventRosterEntry {
  return {
    isGuest,
    stageIdentity: {
      id,
      slug: `slug-${id}`,
      originalName: id,
      originalShortName: null,
      originalLanguage: "ja",
      translations: [],
      artistLinks: links.map((a) => ({ artist: a })),
    },
  };
}

const roster: EventRosterEntry[] = [
  member("kaho", [hasu, cerise, gelato, solo(100, 1)]),
  member("ginko", [hasu, cerise, solo(101, 1)]),
  // Collab group listed FIRST for this member — the headcount rule must
  // still file her under 蓮ノ空.
  member("ceras", [collab, hasu, solo(102, 1)]),
  member("ayumu", [niji, azuna, collab, solo(103, 24)]),
  member("shizuku", [niji, azuna]),
  member("yuu", [niji, solo(104, 24)], true),
  member("polka", [ikizurai, chaki, callMe]),
].map((row, index) => ({ ...row, stageIdentity: { ...row.stageIdentity, sortOrder: index } }));

describe("deriveLineupFromRoster", () => {
  const lineup = deriveLineupFromRoster(roster, "ko", "?", "??");

  it("files every member under their home group, never the collab group", () => {
    expect(lineup.groups.map((g) => g.slug)).toEqual([
      "hasunosora",
      "nijigasaki",
      "ikizurai-bu",
    ]);
  });

  it("emits a group header row followed by that group's units", () => {
    expect(lineup.units.map((u) => [u.kind, u.slug])).toEqual([
      ["group", "hasunosora"],
      // Main-unit filter: Cerise shown, the derivative pair hidden.
      ["unit", "cerise-bouquet"],
      ["group", "nijigasaki"],
      ["unit", "azuna"],
      ["group", "ikizurai-bu"],
      // No main unit flagged → all of the group's units shown.
      ["unit", "chaki"],
      ["unit", "call-me"],
    ]);
  });

  it("lists host members per group/unit and keeps guests out of them", () => {
    const bySlug = new Map(lineup.units.map((u) => [u.slug, u]));
    expect(bySlug.get("hasunosora")!.members).toEqual(["kaho", "ginko", "ceras"]);
    expect(bySlug.get("cerise-bouquet")!.members).toEqual(["kaho", "ginko"]);
    expect(bySlug.get("nijigasaki")!.members).toEqual(["ayumu", "shizuku"]);
    expect(bySlug.get("nijigasaki")!.isGuest).toBe(false);
  });

  it("never shows solo artists as units", () => {
    expect(lineup.units.some((u) => u.slug.startsWith("solo-"))).toBe(false);
  });

  it("orders pills by section, guests last, with slugs for member links", () => {
    expect(lineup.performers.map((p) => p.id)).toEqual([
      "kaho",
      "ginko",
      "ceras",
      "ayumu",
      "shizuku",
      "polka",
      "yuu",
    ]);
    expect(lineup.performers.at(-1)!.isGuest).toBe(true);
    expect(lineup.performers[0].slug).toBe("slug-kaho");
  });

  it("tints a pill by its shown unit, else its group", () => {
    const kaho = lineup.performers.find((p) => p.id === "kaho")!;
    expect(kaho.color).toBe(ceriseColor);
    // ceras has no shown unit → falls back to the group's resolved color
    // (deterministic palette pick, never empty).
    const ceras = lineup.performers.find((p) => p.id === "ceras")!;
    expect(ceras.color).toMatch(/^#/);
  });

  it("marks a group with only guest members as guest and sorts it last", () => {
    const other = artist(300, "visiting", "group");
    const l = deriveLineupFromRoster(
      [member("guest-a", [other], true), member("host", [hasu])],
      "ko",
      "?",
      "??",
    );
    expect(l.groups.map((g) => [g.slug, g.isGuest])).toEqual([
      ["hasunosora", false],
      ["visiting", true],
    ]);
  });

  it("ignores soft-deleted artists", () => {
    const deleted = artist(400, "deleted-group", "group", { isDeleted: true });
    const l = deriveLineupFromRoster([member("x", [deleted, hasu])], "ko", "?", "??");
    expect(l.groups.map((g) => g.slug)).toEqual(["hasunosora"]);
  });

  it("returns empty lists for an empty roster", () => {
    expect(deriveLineupFromRoster([], "ko", "?", "??")).toEqual({
      units: [],
      performers: [],
      groups: [],
      groupByPerformerId: {},
    });
  });
});

describe("deriveSidebarUnitsAndPerformers", () => {
  it("still derives nothing from an empty setlist — the lineup is a separate path", () => {
    const items: LiveSetlistItem[] = [];
    expect(
      deriveSidebarUnitsAndPerformers(
        items,
        [{ stageIdentityId: "kaho", isGuest: false }],
        "ko",
        "?",
        "??",
      ),
    ).toEqual({ units: [], performers: [] });
  });

  it("uses the scheduled unit or group color until a credited unit supplies a color", () => {
    const groupColor = "#ee8800";
    const group = { ...hasu, color: groupColor };
    const rosterWithColors = [
      member("kaho", [group, cerise, gelato]),
      member("ceras", [group]),
      member("ginko", [group, cerise]),
    ];
    const lineup = deriveLineupFromRoster(rosterWithColors, "ko", "?", "??");
    const eventPerformers = lineup.performers.map(({ id, color }) => ({
      stageIdentityId: id,
      isGuest: false,
      rosterColor: color,
    }));
    const item: LiveSetlistItem = {
      id: 1,
      position: 1,
      type: "song",
      stageType: "full_group",
      confirmCount: 0,
      isEncore: false,
      unitName: null,
      status: "confirmed",
      performanceType: "live_performance",
      createdAt: "2026-11-14T00:00:00Z",
      songs: [],
      performers: [rosterWithColors[0], rosterWithColors[1], member("unlisted", [])]
        .map(({ stageIdentity }) => ({
          stageIdentity: {
            ...stageIdentity,
            artistLinks: stageIdentity.artistLinks.map(({ artist }) => ({ artistId: artist.id })),
          },
          realPerson: null,
        })),
      artists: [{ artist: group }],
    };
    const derive = (items: LiveSetlistItem[]) => Object.fromEntries(
      deriveSidebarUnitsAndPerformers(items, eventPerformers, "ko", "?", "??")
        .performers.map(({ id, color }) => [id, color]),
    );

    expect(derive([item])).toEqual({ kaho: ceriseColor, ceras: groupColor, unlisted: colors.primary });

    const performedUnit = { ...gelato, color: "#008877" };
    expect(derive([item, { ...item, id: 2, stageType: "unit", artists: [{ artist: performedUnit }] }])).toEqual({
      kaho: performedUnit.color,
      ceras: groupColor,
      unlisted: colors.primary,
    });
  });
});

// A unit transfer: Seras leaves Edel Note (last day 2026-12-29) for
// DOLLCHESTRA (from 2026-12-30) while both units keep their catalogs.
describe("unit transfer", () => {
  const edelColor = "#7f4fc9";
  const dollColor = "#1f63c6";
  const edel = artist(7, "edel-note", "unit", { parentArtistId: 1, isMainUnit: true, color: edelColor });
  const doll = artist(5, "dollchestra", "unit", { parentArtistId: 1, isMainUnit: true, color: dollColor });
  type Link = { artist: RosterArtist; startDate?: string; endDate?: string };
  const dated = (id: string, links: Link[]): EventRosterEntry => ({
    ...member(id, []),
    stageIdentity: { ...member(id, []).stageIdentity, artistLinks: links },
  });
  const ceras = dated("ceras", [
    { artist: hasu },
    { artist: edel, startDate: "2025-04-01", endDate: "2026-12-29" },
    { artist: doll, startDate: "2026-12-30" },
  ]);
  const izumi = dated("izumi", [{ artist: hasu }, { artist: edel, startDate: "2025-04-01", endDate: "2026-12-29" }]);
  const kosuzu = dated("kosuzu", [{ artist: hasu }, { artist: doll, startDate: "2024-04-01" }]);
  // Story-calendar end date while still on stage: must keep her unit.
  const kaho = dated("kaho", [
    { artist: hasu, endDate: "2026-03-31" },
    { artist: cerise, startDate: "2023-03-29", endDate: "2026-03-31" },
  ]);
  const maika = dated("maika", [{ artist: hasu }, { artist: cerise, startDate: "2026-12-30" }]);
  const transferRoster = [ceras, izumi, kosuzu, kaho, maika];

  const unitsOn = (day: string | null) => Object.fromEntries(
    deriveLineupFromRoster(transferRoster, "ko", "?", "??", day).units
      .filter((u) => u.kind === "unit").map((u) => [u.slug, u.members]),
  );

  it("pre-show lineup follows the event's day across the transfer boundary", () => {
    expect(unitsOn("2026-12-29")).toEqual({
      "cerise-bouquet": ["kaho"],
      dollchestra: ["kosuzu"],
      "edel-note": ["ceras", "izumi"],
    });
    expect(unitsOn("2026-12-30")).toEqual({
      "cerise-bouquet": ["kaho", "maika"],
      dollchestra: ["ceras", "kosuzu"],
      // Izumi has no current unit link here, so her ended one stays.
      "edel-note": ["izumi"],
    });
  });

  it("an undated event keeps every link, as before", () => {
    expect(unitsOn(null)["edel-note"]).toEqual(["ceras", "izumi"]);
    expect(unitsOn(null).dollchestra).toEqual(["ceras", "kosuzu"]);
  });

  it("tints a transferred member's pre-show pill with the unit of the event's day", () => {
    const pill = (day: string) =>
      deriveLineupFromRoster(transferRoster, "ko", "?", "??", day).performers.find((p) => p.id === "ceras")!.color;
    expect(pill("2026-11-28")).toBe(edelColor);
    expect(pill("2027-01-22")).toBe(dollColor);
  });

  const toItemPerformer = ({ stageIdentity }: EventRosterEntry) => ({
    stageIdentity: {
      ...stageIdentity,
      artistLinks: stageIdentity.artistLinks.map(({ artist }) => ({ artistId: artist.id })),
    },
    realPerson: null,
  });
  const item = (id: number, unit: RosterArtist, performers: EventRosterEntry[]): LiveSetlistItem => ({
    id,
    position: id,
    type: "song",
    stageType: "unit",
    confirmCount: 0,
    isEncore: false,
    unitName: null,
    status: "confirmed",
    performanceType: "live_performance",
    createdAt: "2026-11-28T00:00:00Z",
    songs: [],
    performers: performers.map(toItemPerformer),
    artists: [{ artist: unit }],
  });
  const performers = [ceras, izumi, kosuzu].map((e) => ({ stageIdentityId: e.stageIdentity.id, isGuest: false }));
  const sidebar = (items: LiveSetlistItem[]) => {
    const { units, performers: pills } = deriveSidebarUnitsAndPerformers(items, performers, "ko", "?", "??");
    return {
      units: Object.fromEntries(units.map((u) => [u.slug, u.members])),
      colors: Object.fromEntries(pills.map((p) => [p.id, p.color])),
    };
  };

  it("keeps an older show's units when the member later joins a unit credited at it", () => {
    // Ceras carries BOTH links (the transfer is recorded) — matching
    // every link against every credited unit would list her twice.
    // Positive control: the parent-group link and both unit links reach the sidebar.
    expect(toItemPerformer(ceras).stageIdentity.artistLinks).toHaveLength(3);
    const older = sidebar([item(1, edel, [ceras, izumi]), item(2, doll, [kosuzu])]);
    expect(older.units).toEqual({ "edel-note": ["ceras", "izumi"], dollchestra: ["kosuzu"] });
    expect(older.colors.ceras).toBe(edelColor);
  });

  it("lists the member under the new unit once she performs as it", () => {
    const later = sidebar([item(1, doll, [ceras, kosuzu]), item(2, edel, [ceras, izumi])]);
    expect(later.units).toEqual({ dollchestra: ["ceras", "kosuzu"], "edel-note": ["ceras", "izumi"] });
    // Pill: first of her links (edel-note before dollchestra) that she
    // performed as — both here, so the link order decides, as before.
    expect(later.colors.ceras).toBe(edelColor);
    expect(sidebar([item(1, doll, [ceras, kosuzu])]).colors.ceras).toBe(dollColor);
  });
});
