import type { Club, League } from "./types";

function key(value?: string) {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

const COUNTRY_CODES: Record<string, string> = {
  belgium: "BE", belgique: "BE", belgie: "BE", belgica: "BE",
  portugal: "PT", brazil: "BR", brasil: "BR", argentina: "AR",
  spain: "ES", espana: "ES", france: "FR", germany: "DE", deutschland: "DE",
  italy: "IT", italia: "IT", netherlands: "NL", holland: "NL", england: "GB",
};

function countryIdentity(country: string, alpha2?: string) {
  const code = alpha2?.trim().toUpperCase();
  if (code) return code;
  const normalized = key(country);
  return COUNTRY_CODES[normalized] || normalized;
}

export function leagueIdentityMatches(existing: League, incoming: League) {
  if (existing.sofascoreId && incoming.sofascoreId) {
    return existing.sofascoreId === incoming.sofascoreId;
  }
  const existingName = key(existing.name);
  const incomingName = key(incoming.name);
  if (!existingName || !incomingName) return false;
  const namesMatch = existingName === incomingName ||
    (Math.min(existingName.length, incomingName.length) >= 4 &&
      (existingName.includes(incomingName) || incomingName.includes(existingName)));
  if (!namesMatch) return false;
  const existingCountry = countryIdentity(existing.country, existing.countryCode);
  const incomingCountry = countryIdentity(incoming.country, incoming.countryCode);
  return Boolean(existingCountry && incomingCountry && existingCountry === incomingCountry);
}

export function findMatchingLeague(leagues: League[], incoming: League) {
  return leagues.find(league => league.sofascoreId && incoming.sofascoreId && league.sofascoreId === incoming.sofascoreId)
    || leagues.find(league => leagueIdentityMatches(league, incoming));
}

export function mergeClubRecords(current: Club[], imported: Club[], leagueId: string, seasonId: string) {
  const clubs = current.slice();
  for (const club of imported) {
    const index = clubs.findIndex(existing => existing.id === club.id || Boolean(existing.sofascoreId && club.sofascoreId && existing.sofascoreId === club.sofascoreId));
    const previous = index >= 0 ? clubs[index] : undefined;
    const merged: Club = {
      ...club,
      ...previous,
      id: previous?.id || club.id,
      name: previous?.manual ? previous.name : club.name,
      shortName: previous?.shortName || club.shortName,
      slug: previous?.slug || club.slug,
      sofascoreId: previous?.sofascoreId || club.sofascoreId,
      country: previous?.manual && previous.country ? previous.country : (club.country || previous?.country),
      teamColors: club.teamColors?.primary || club.teamColors?.secondary ? { primary: club.teamColors.primary, secondary: club.teamColors.secondary } : previous?.teamColors,
      leagueIds: Array.from(new Set([...(previous?.leagueIds || []), leagueId])),
      seasonIds: Array.from(new Set([...(previous?.seasonIds || []), seasonId])),
    };
    if (index >= 0) clubs[index] = merged;
    else clubs.push(merged);
  }
  return clubs;
}
