type RatingAppearance = { playerId: string; stats: Record<string, unknown> };
type RoundData = { round: number | null; players: RatingAppearance[] };

function ratingNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const match = value.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
    if (match) return Number(match[0]);
  }
  return null;
}

/**
 * Resolve the latest imported round by its round number, not by import order.
 * The map includes only players who have an appearance in that round; a player
 * absent from it must not inherit a rating from an earlier round.
 */
export function latestRoundRatings(matches: RoundData[]) {
  const rounds = matches
    .map(match => match.round)
    .filter((round): round is number => typeof round === "number" && Number.isFinite(round));
  const round = rounds.length ? Math.max(...rounds) : null;
  const ratings = new Map<string, number | null>();

  if (round !== null) {
    for (const match of matches) {
      if (match.round !== round) continue;
      for (const player of match.players) {
        ratings.set(player.playerId, ratingNumber(player.stats.rating));
      }
    }
  }

  return { round, ratings };
}
