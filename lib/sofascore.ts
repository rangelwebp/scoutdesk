import type { Club, Country, League, Match, MatchEvent, Player, PlayerAppearance, Season, TeamStatLine } from "./types";
export type NormalizedBundle = { league: League; season: Season; clubs: Club[]; players: Player[]; matches: Match[]; round: number | null; warnings: string[] };
const obj = (v: unknown): Record<string, any> => v && typeof v === "object" ? v as Record<string, any> : {};
const arr = (v: unknown): any[] => Array.isArray(v) ? v : [];
const str = (v: unknown): string | undefined => v === null || v === undefined || v === "" ? undefined : String(v);
const countryOf = (v: any): Country | undefined => v && (v.alpha2 || v.alpha3 || v.name) ? { alpha2: v.alpha2, alpha3: v.alpha3, name: v.name, slug: v.slug } : undefined;
const num = (v: unknown): number | undefined => typeof v === "number" && Number.isFinite(v) ? v : undefined;
const periodLabel: Record<string, string> = { ALL: "Partida inteira", "1ST": "1º tempo", "2ND": "2º tempo", EXTRA1: "1º tempo extra", EXTRA2: "2º tempo extra" };
export function normalizeBundle(input: unknown): NormalizedBundle {
  const root = obj(input), meta = obj(root.metadata), rawEvents = arr(obj(obj(root.roundEvents).data).events);
  const detailItems = arr(root.matches).map(obj);
  const eventById = new Map<string, any>();
  rawEvents.forEach(e => { if (e?.id != null) eventById.set(String(e.id), e); });
  detailItems.forEach(item => { if (item.event?.id != null && !eventById.has(String(item.event.id))) eventById.set(String(item.event.id), item.event); });
  const first = rawEvents[0] || obj(detailItems[0]?.event);
  const tournament = obj(first.tournament), unique = obj(tournament.uniqueTournament), category = obj(tournament.category), country = obj(category.country || category);
  const sofascoreLeague = str(meta.tournamentId || unique.id || tournament.id) || "custom";
  const sofascoreSeason = str(meta.seasonId || first.season?.id) || "custom";
  const inferredName = str(unique.name) || str(tournament.name) || "Competição importada";
  const countryName = str(country.name || category.name) || "País não informado";
  const leagueId = `sofa:${sofascoreLeague}`;
  const seasonId = `${leagueId}:season:${sofascoreSeason}`;
  const league: League = { id: leagueId, name: inferredName, country: countryName, countryCode: str(country.alpha2 || category.alpha2) || "", level: null, sofascoreId: sofascoreLeague, createdAt: new Date().toISOString() };
  const seasonName = str(first.season?.name) || str(meta.seasonName) || `Temporada ${sofascoreSeason}`;
  const season: Season = { id: seasonId, leagueId, name: seasonName, sofascoreId: sofascoreSeason, createdAt: new Date().toISOString() };
  const clubMap = new Map<string, Club>(), playerMap = new Map<string, Player>();
  const round = Number.isFinite(Number(meta.round)) ? Number(meta.round) : Number(first.roundInfo?.round) || null;
  const warnings: string[] = [];
  const matches: Match[] = [];
  for (const [eventId, event] of eventById) {
    const id = String(event.id ?? eventId), home = obj(event.homeTeam), away = obj(event.awayTeam);
    if (!home.id || !away.id) { warnings.push(`Partida ${id}: faltou ID de um clube.`); continue; }
    const homeId = String(home.id), awayId = String(away.id);
    for (const t of [home, away]) {
      const tid = String(t.id), previous = clubMap.get(tid);
      clubMap.set(tid, { ...previous, id: tid, name: str(t.name) || `Clube ${tid}`, shortName: str(t.shortName) || previous?.shortName, slug: str(t.slug) || previous?.slug, country: countryOf(t.country) || previous?.country, teamColors: t.teamColors && (str(t.teamColors.primary) || str(t.teamColors.secondary)) ? { primary: str(t.teamColors.primary) || previous?.teamColors?.primary, secondary: str(t.teamColors.secondary) || previous?.teamColors?.secondary } : previous?.teamColors, sofascoreId: tid, leagueIds: [leagueId], seasonIds: [seasonId] });
    }
    const detail = detailItems.find(x => String(x.eventId ?? x.event?.id) === id), details = obj(detail?.details), lineupResponse = obj(obj(details.lineups).data), appearances: PlayerAppearance[] = [];
    for (const side of ["home", "away"] as const) {
      const teamData = obj(lineupResponse[side]), teamId = side === "home" ? homeId : awayId;
      for (const entry of arr(teamData.players)) {
        const p = obj(entry.player), playerId = str(p.id);
        if (!playerId) continue;
        const pCountry = countryOf(p.country), dobTs = num(p.dateOfBirthTimestamp);
        const existing = playerMap.get(playerId);
        const dob = dobTs ? new Date(dobTs * 1000).toISOString().slice(0, 10) : undefined;
        // p.sofascoreId é um handle social (ex.: "kez-bpj"), não o ID numérico do perfil.
        // O ID de perfil do Sofascore é p.id (ex.: 814385), usado na URL do atleta.
        playerMap.set(playerId, { id: playerId, name: str(p.name) || `Jogador ${playerId}`, shortName: str(p.shortName), slug: str(p.slug), country: pCountry, position: str(entry.position || p.position), dateOfBirth: dob, sofascoreId: playerId, manual: existing?.manual, ageOverride: existing?.ageOverride, notes: existing?.notes, updatedAt: existing?.updatedAt });
        appearances.push({ playerId, teamId, side, position: str(entry.position || p.position), starter: entry.substitute !== true, shirtNumber: entry.shirtNumber ?? entry.jerseyNumber ?? p.jerseyNumber, stats: obj(entry.statistics), country: pCountry, dateOfBirthTimestamp: dobTs, raw: entry });
      }
    }
    const incidentResponse = obj(obj(details.incidents).data), incidents: MatchEvent[] = arr(incidentResponse.incidents).map((inc: any, i: number) => ({ id: String(inc.id ?? `${id}:${i}`), time: num(inc.time), addedTime: num(inc.addedTime), incidentType: str(inc.incidentType), incidentClass: str(inc.incidentClass), text: str(inc.text), isHome: typeof inc.isHome === "boolean" ? inc.isHome : undefined, player: inc.player ? { id: str(inc.player.id), name: str(inc.player.name) } : undefined, playerIn: inc.playerIn ? { id: str(inc.playerIn.id), name: str(inc.playerIn.name) } : undefined, playerOut: inc.playerOut ? { id: str(inc.playerOut.id), name: str(inc.playerOut.name) } : undefined, raw: inc }));
    const statResponse = obj(obj(details.statistics).data), teamStats: TeamStatLine[] = [];
    for (const period of arr(statResponse.statistics)) {
      for (const group of arr(period.groups)) {
        for (const item of arr(group.statisticsItems)) {
          for (const side of ["home", "away"] as const) {
            const teamId = side === "home" ? homeId : awayId;
            let line = teamStats.find(x => x.teamId === teamId && x.period === String(period.period || "ALL"));
            if (!line) { line = { teamId, side, period: String(period.period || "ALL"), stats: {} }; teamStats.push(line); }
            const key = str(item.key || item.name); if (!key) continue;
            const value = item[`${side}Value`];
            if (value !== undefined && value !== null) line.stats[key] = value;
            if (item[`${side}Total`] !== undefined) line.stats[`${key}Total`] = item[`${side}Total`];
            if (item[side] !== undefined && !(`${side}Value` in item)) line.stats[key] = item[side];
          }
        }
      }
    }
    const score = (value: unknown) => num(obj(value).current ?? obj(value).display);
    const matchRound = Number(event.roundInfo?.round) || round;
    const stageName = str(tournament.name) || str(unique.name), groupName = str(tournament.groupName);
    matches.push({ id, leagueId, seasonId, round: matchRound, customLabels: [], date: event.startTimestamp ? new Date(event.startTimestamp * 1000).toISOString() : undefined, homeTeamId: homeId, awayTeamId: awayId, homeScore: score(event.homeScore), awayScore: score(event.awayScore), status: str(event.status?.description || event.status?.type), tournamentName: str(unique.name || tournament.name), stageName, groupName, players: appearances, incidents, teamStats, rawEvent: event, rawDetails: detail?.details });
  }
  if (!matches.length) warnings.push("Não encontrei partidas. Verifique se o JSON é uma exportação do userscript ou contém roundEvents.data.events.");
  return { league, season, clubs: [...clubMap.values()], players: [...playerMap.values()], matches, round, warnings };
}
export const METRIC_LABELS: Record<string, string> = {
  accurateKeeperSweeper: "Saídas do goleiro precisas",
  accurateOppositionHalfPasses: "Passes certos no campo adversário",
  accurateOwnHalfPasses: "Passes certos no próprio campo",
  aerialLost: "Duelos aéreos perdidos",
  ballCarriesCount: "Conduções de bola",
  bestBallCarryProgression: "Melhor progressão em condução",
  blockedScoringAttempt: "Finalizações bloqueadas",
  challengeLost: "Duelos perdidos",
  clearanceOffLine: "Cortes em cima da linha",
  crossNotClaimed: "Cruzamentos não interceptados",
  defensiveValueNormalized: "Índice defensivo",
  dribbleValueNormalized: "Índice de drible",
  duelLost: "Duelos perdidos",
  errorLeadToAGoal: "Erros que originaram gol",
  errorLeadToAShot: "Erros que originaram finalização",
  expectedGoalsOnTarget: "xG no alvo",
  goalkeeperValueNormalized: "Índice do goleiro",
  goalsPrevented: "Gols evitados",
  goodHighClaim: "Bolas altas interceptadas",
  hitWoodwork: "Bolas na trave",
  keeperSaveValue: "Índice de defesas",
  keyPass: "Passes-chave",
  kilometersCovered: "Distância percorrida (km)",
  lastManTackle: "Desarme como último defensor",
  metersCoveredHighSpeedRunningKm: "Corrida em alta velocidade (km)",
  metersCoveredRunningKm: "Distância correndo (km)",
  metersCoveredSprintingKm: "Distância em velocidade máxima (km)",
  numberOfSprints: "Arrancadas",
  outfielderBlock: "Bloqueios defensivos",
  ownGoals: "Gols contra",
  passValueNormalized: "Índice de passe",
  penaltyConceded: "Pênaltis cometidos",
  penaltyFaced: "Pênaltis enfrentados",
  penaltySave: "Pênaltis defendidos",
  penaltyWon: "Pênaltis sofridos",
  progressiveBallCarriesCount: "Conduções progressivas",
  punches: "Socos do goleiro",
  savedShotsFromInsideTheBox: "Defesas em finalizações na área",
  shotOffTarget: "Finalizações para fora",
  latestRating: "Nota da última rodada",
  dispossessed: "Bolas perdidas sob pressão",
  ratingVersions: "Versões da avaliação",
  shotValueNormalized: "Índice de finalização",
  totalBallCarriesDistance: "Distância total em conduções",
  totalContest: "Dribles e disputas tentados",
  totalKeeperSweeper: "Saídas do goleiro",
  totalLongBalls: "Bolas longas tentadas",
  totalOffside: "Impedimentos",
  totalOppositionHalfPasses: "Passes no campo adversário",
  totalOwnHalfPasses: "Passes no próprio campo",
  totalProgression: "Progressões com bola",
  totalProgressiveBallCarriesDistance: "Distância em conduções progressivas",
  totalShots: "Finalizações",
  totalTackle: "Desarmes",
  unsuccessfulTouch: "Domínio perdido",
  wasFouled: "Faltas sofridas",
  wonContest: "Dribles/disputas vencidos",
  wonTackle: "Desarmes certos",
  touchesInOppBox: "Ações com bola na área adversária",
  passes: "Passes tentados (equipe)",
  shotsOnGoal: "Finalizações no alvo (equipe)",
  shotsOffGoal: "Finalizações para fora (equipe)",
  totalShotsInsideBox: "Finalizações dentro da área",
  totalShotsOutsideBox: "Finalizações fora da área",
  accurateThroughBall: "Bolas em profundidade certas",
  aerialDuelsPercentage: "Duelos aéreos ganhos (%)",
  groundDuelsPercentage: "Duelos no chão ganhos (%)",
  duelWonPercent: "Duelos ganhos (%)",
  wonTacklePercent: "Desarmes certos (%)",
  finalThirdPhaseStatistic: "Ações no terço final",
  fouledFinalThird: "Faltas sofridas no terço final",
  freeKicks: "Tiros livres",
  goalKicks: "Tiros de meta",
  goalkeeperSaves: "Defesas do goleiro",
  highClaims: "Bolas altas interceptadas",
  kilometersCoveredOutfieldPlayers: "Distância dos jogadores de linha (km)",
  metersCoveredHighSpeedRunning: "Corrida em alta velocidade (m)",
  metersCoveredSprinting: "Corrida em velocidade máxima (m)",
  offsides: "Impedimentos",
  throwIns: "Arremessos laterais",
  topSpeed: "Velocidade máxima",
  totalShotsOnGoal: "Finalizações no alvo (equipe)",
  yellowCards: "Cartões amarelos",
  redCards: "Cartões vermelhos",
  avgRating: "Nota média da equipe",
  goalsFirstHalf: "Gols no 1º tempo",
  goalsSecondHalf: "Gols no 2º tempo",
  goals90Plus: "Gols nos acréscimos (90+)",
  goalsInRange: "Gols na faixa de minutos",
  accuratePasses: "Passes certos (equipe)",
  accurateCross: "Cruzamentos certos",
  dribblesPercentage: "Dribles certos (%)",
  bigChanceScored: "Grandes chances convertidas",
  diveSaves: "Defesas em mergulho",
  errorsLeadToGoal: "Erros que originaram gol (equipe)",
  errorsLeadToShot: "Erros que originaram finalização (equipe)",
  finalThirdEntries: "Entradas no terço final",
  totalClearance: "Cortes",
  rating: "Nota da atuação",
  minutesPlayed: "Minutos",
  goals: "Gols",
  goalAssist: "Assistências",
  expectedGoals: "xG",
  expectedAssists: "xA",
  totalPass: "Passes tentados",
  accuratePass: "Passes certos",
  accurateLongBalls: "Bolas longas certas",
  totalCross: "Cruzamentos",
  onTargetScoringAttempt: "Finalizações no alvo",
  interceptionWon: "Interceptações",
  ballRecovery: "Recuperações",
  duelWon: "Duelos ganhos",
  aerialWon: "Duelos aéreos ganhos",
  saves: "Defesas",
  goalsConceded: "Gols sofridos",
  touches: "Toques",
  possessionLostCtrl: "Posse perdida",
  bigChanceCreated: "Grandes chances criadas",
  bigChanceMissed: "Grandes chances perdidas",
  fouls: "Faltas",
  ballPossession: "Posse de bola (%)",
  cornerKicks: "Escanteios",
  accurateDribbles: "Dribles certos (equipe)",
  accurateCrossTeam: "Cruzamentos certos (equipe)",
  crosses: "Cruzamentos (equipe)",
  expectedGoalsTeam: "xG (equipe)",
  totalClearanceTeam: "Cortes (equipe)",
  accurateCroTotal: "Total de Cruzamentos Certos",
  accurateCrossTotal: "Total de Cruzamentos Certos",
  accurateLongBallTotal: "Total de Bolas Longas Certas",
  accurateLongBallsTotal: "Total de Bolas Longas Certas",
  aerialDuelPercentageTotal: "Total de Duelos Aéreos Ganhos (%)",
  aerialDuelsPercentageTotal: "Total de Duelos Aéreos Ganhos (%)",
  finalThirdPhaseStatisticTotal: "Total de Ações no Último Terço",
  groundDuelPercentageTotal: "Total de Duelos no Chão Ganhos (%)",
  groundDuelsPercentageTotal: "Total de Duelos no Chão Ganhos (%)",
  wonTacklePercentTotal: "Total de Desarmes Ganhos (%)",
  accurateCro: "Cruzamentos Certos",
  cleanSheets: "Jogos sem sofrer gols",
  cleanSheet: "Jogos sem sofrer gols",
  cleansheets: "Jogos sem sofrer gols",
  points: "Pontos",
  wins: "Vitórias",
  draws: "Empates",
  losses: "Derrotas"
};
const METRIC_WORDS: Record<string, string> = { accurate:"certos", total:"total", expected:"esperados", goals:"gols", goal:"gol", assists:"assistências", assist:"assistência", minutes:"minutos", played:"jogados", on:"no", target:"alvo", scoring:"finalização", attempt:"tentativa", attempts:"tentativas", pass:"passe", passes:"passes", cross:"cruzamento", crosses:"cruzamentos", duel:"duelo", duels:"duelos", won:"ganhos", lost:"perdidos", save:"defesa", saves:"defesas", tackle:"desarme", tackles:"desarmes", interception:"interceptação", interceptions:"interceptações", recovery:"recuperação", recoveries:"recuperações", dribble:"drible", dribbles:"dribles", possession:"posse", rating:"nota", touches:"toques", touch:"toque", in:"na", opp:"adversária", box:"área", shots:"finalizações", shot:"finalização", off:"para fora", blocked:"bloqueadas", fouls:"faltas", foul:"falta", keeper:"goleiro", goalkeeper:"goleiro", error:"erro", errors:"erros", lead:"que originam", created:"criadas", missed:"perdidas", prevented:"evitados", aerial:"aéreos", ball:"bola", own:"próprio", opposition:"adversário", half:"campo", long:"longas", balls:"bolas", clearance:"corte", clearances:"cortes", cards:"cartões", yellow:"amarelos", red:"vermelhos", sprint:"arrancada", sprints:"arrancadas", distance:"distância", covered:"percorrida", kilometers:"quilômetros", percentage:"percentual", team:"equipe", big:"grandes", chance:"chances", chances:"chances", free:"livres", kicks:"chutes", offside:"impedimento", offsides:"impedimentos", high:"altas", claim:"interceptação", claims:"interceptações", successful:"certos", progressive:"progressivas", carries:"conduções", count:"quantidade", normalized:"normalizado", meters:"metros", running:"corrida", speed:"velocidade", top:"máxima", stats:"estatísticas" };
export function metricLabel(key: string) {
  if (METRIC_LABELS[key]) return METRIC_LABELS[key];
  const camel = key.replace(/[-_\s]+(.)/g, (_, c) => c.toUpperCase()).replace(/^(.)/, (_, c) => c.toLowerCase());
  if (METRIC_LABELS[camel]) return METRIC_LABELS[camel];
  const lower = key.toLowerCase();
  const found = Object.entries(METRIC_LABELS).find(([k]) => k.toLowerCase() === lower || k.toLowerCase() === camel.toLowerCase());
  if (found) return found[1];
  return key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[_\s]+/).map(word => METRIC_WORDS[word.toLowerCase()] || word).join(" ");
}
export function metricNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") { const m = value.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/); if (m) return Number(m[0]); }
  return null;
}

const NUMERIC_ID = /^\d+$/;

// URL pública do perfil: /pt/football/player/{slug}/{idNumérico}.
// O slug vem da importação e não é inferido do nome editado manualmente.
// O ID numérico é priorizado a partir de p.id; bases antigas podem ter
// sofascoreId com o handle social (ex.: "kez-bpj"), que não é usado na URL.
export function playerProfileUrl(p: Pick<Player, "id" | "slug" | "sofascoreId">): string {
  const id = NUMERIC_ID.test(p.id) ? p.id : (p.sofascoreId && NUMERIC_ID.test(p.sofascoreId) ? p.sofascoreId : "");
  return id && p.slug
    ? `https://www.sofascore.com/pt/football/player/${encodeURIComponent(p.slug)}/${encodeURIComponent(id)}`
    : "https://www.sofascore.com/";
}

export function clubProfileUrl(c: Pick<Club, "slug" | "sofascoreId">): string {
  return c.sofascoreId && c.slug
    ? `https://www.sofascore.com/team/football/${encodeURIComponent(c.slug)}/${encodeURIComponent(c.sofascoreId)}`
    : "https://www.sofascore.com/";
}
