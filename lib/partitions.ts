import type { Match, ScoutState } from "./types";

// Blocos fixos de rodadas por liga/temporada. Alterar BLOCK_SIZE não exige
// migração: a chave do bloco é determinística pelo número da rodada.
export const BLOCK_SIZE = 5;
export const META_VERSION = 2;

export type BlockRef = { path: string; hash: string };
export type WorkspaceMeta = {
  version: 2;
  leagues: ScoutState["leagues"];
  seasons: ScoutState["seasons"];
  clubs: ScoutState["clubs"];
  players: ScoutState["players"];
  matchSets: ScoutState["matchSets"];
  savedSelections: ScoutState["savedSelections"];
  importLogs: ScoutState["importLogs"];
  /** Caminhos relativos ao diretório do usuário, com hash do JSON do bloco. */
  blocks: BlockRef[];
};

const pad = (n: number) => String(n).padStart(2, "0");

export function segmentForId(id: string): string {
  return String(id || "").replace(/[^a-zA-Z0-9_-]/g, "_") || "desconhecido";
}

export function blockKeyForRound(round: number | null | undefined): string {
  if (typeof round !== "number" || !Number.isFinite(round) || !Number.isInteger(round) || round < 1) {
    return "sem-rodada";
  }
  const start = Math.floor((round - 1) / BLOCK_SIZE) * BLOCK_SIZE + 1;
  return `r${pad(start)}-r${pad(start + BLOCK_SIZE - 1)}`;
}

export function blockPath(leagueId: string, seasonId: string, key: string): string {
  return `matches/${segmentForId(leagueId)}/${segmentForId(seasonId)}/${key}.json.gz`;
}

export function blockPathForMatch(m: Pick<Match, "leagueId" | "seasonId" | "round">): string {
  return blockPath(m.leagueId, m.seasonId, blockKeyForRound(m.round));
}

export function partitionMatches(matches: Match[]): Map<string, Match[]> {
  const groups = new Map<string, Match[]>();
  for (const match of matches) {
    const path = blockPathForMatch(match);
    const group = groups.get(path);
    if (group) group.push(match);
    else groups.set(path, [match]);
  }
  return groups;
}

export function metaFromState(state: ScoutState, blocks: BlockRef[]): WorkspaceMeta {
  return {
    version: META_VERSION,
    leagues: state.leagues,
    seasons: state.seasons,
    clubs: state.clubs,
    players: state.players,
    matchSets: state.matchSets,
    savedSelections: state.savedSelections,
    importLogs: state.importLogs,
    blocks,
  };
}

export function isValidMeta(v: unknown): v is WorkspaceMeta {
  return !!v && typeof v === "object"
    && (v as any).version === META_VERSION
    && Array.isArray((v as any).blocks)
    && Array.isArray((v as any).leagues)
    && Array.isArray((v as any).seasons)
    && Array.isArray((v as any).clubs)
    && Array.isArray((v as any).players);
}

export function stateFromParts(meta: WorkspaceMeta, blocks: Map<string, Match[]>): ScoutState {
  const matches: Match[] = [];
  for (const ref of meta.blocks) {
    const group = blocks.get(ref.path);
    if (group) matches.push(...group);
  }
  // A UI continua consumindo ScoutState v1 completo; rawImports voltam de raw/.
  return {
    version: 1,
    leagues: meta.leagues || [],
    seasons: meta.seasons || [],
    clubs: meta.clubs || [],
    players: meta.players || [],
    matches,
    matchSets: meta.matchSets || [],
    savedSelections: meta.savedSelections || [],
    importLogs: meta.importLogs || [],
    rawImports: [],
  };
}

export function staleBlockPaths(desired: Iterable<string>, known: Iterable<string>): string[] {
  const keep = new Set(desired);
  return Array.from(new Set(known)).filter((path) => !keep.has(path));
}
