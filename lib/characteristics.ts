import { metricLabel, metricNumber } from "./sofascore";
import type { Match } from "./types";

export type PositionGroup = "D" | "M" | "F" | "G";
export type CharacteristicId =
  | "def-construtor"
  | "def-recuperador"
  | "def-apoio-ofensivo"
  | "mid-recuperador"
  | "mid-box-to-box"
  | "mid-criador"
  | "att-finalizador"
  | "att-driblador-progressor"
  | "gk-defensor-finalizacoes"
  | "gk-construtor";

export type ComponentKind = "per90" | "percent" | "peak";
export type ComponentDef = {
  key: string;
  label: string;
  weight: number; // 0-100
  kind: ComponentKind;
  // for per90/peak: metric aliases
  metric?: string[];
  // for percent: numerator/denominator aliases
  numerator?: string[];
  denominator?: string[];
  // optional denominator min for percent display stability (not required beyond coverage rules)
  note?: string;
};

export type CharacteristicDef = {
  id: CharacteristicId;
  position: PositionGroup;
  positionLabel: string;
  name: string;
  description: string;
  components: ComponentDef[];
};

export type ComponentResult = {
  key: string;
  label: string;
  kind: ComponentKind;
  weight: number;
  rawValue: number | null;
  percentile: number | null;
  available: boolean;
  reason?: string;
  numerator?: number | null;
  denominator?: number | null;
  minutes?: number | null;
};

export type CharacteristicScore = {
  id: CharacteristicId;
  index: number | null; // rounded int 0-100
  status: "complete" | "partial" | "unavailable";
  coverageWeight: number; // available weight sum
  availableComponents: number;
  totalComponents: number;
  comparablePlayers: number;
  minutes: number;
  apps: number;
  components: ComponentResult[];
  reasons: string[];
};

export type PlayerSample = {
  playerId: string;
  positionCategory: PositionGroup | "";
  minutes: number;
  apps: number;
  // canonical metric sums over the selected sample
  sums: Record<string, number>;
  // for percent components we keep sums of numerator/denominator by component key? handled via metric sums
  // peak representative value (max across appearances) by metric key
  peaks: Record<string, number>;
};

export const MIN_COMPARABLE_PLAYERS = 20;

function aliasesFor(metric: string): string[] {
  const map: Record<string, string[]> = {
    saves: ["saves", "goalkeeperSaves"],
    goalkeeperSaves: ["saves", "goalkeeperSaves"],
    accurateCross: ["accurateCross", "accurateCro"],
    accurateCro: ["accurateCross", "accurateCro"],
    accurateLongBalls: ["accurateLongBalls", "accurateLongBall"],
    accurateLongBall: ["accurateLongBalls", "accurateLongBall"],
    duelLost: ["duelLost", "challengeLost"],
    challengeLost: ["duelLost", "challengeLost"],
    cleanSheet: ["cleanSheet", "cleanSheets", "cleansheets"],
    cleanSheets: ["cleanSheet", "cleanSheets", "cleansheets"],
  };
  return map[metric] || [metric];
}

// Read a canonical metric value from a single appearance stats object.
// Never sums aliases: returns the first alias with a numeric value.
export function readMetric(stats: Record<string, unknown>, metric: string): number | null {
  for (const key of aliasesFor(metric)) {
    const n = metricNumber(stats[key]);
    if (n != null) return n;
  }
  return null;
}

// Read first available from a list of metric keys (different metrics, not aliases) - used when a component
// accepts alternative source metrics. Picks the first metric key that has any value.
export function readFirstMetric(stats: Record<string, unknown>, metrics: string[]): { key: string; value: number } | null {
  for (const metric of metrics) {
    const v = readMetric(stats, metric);
    if (v != null) return { key: metric, value: v };
  }
  return null;
}

export function hasAnyMetric(stats: Record<string, unknown>, metrics: string[]): boolean {
  return readFirstMetric(stats, metrics) != null;
}

export const CHARACTERISTICS: CharacteristicDef[] = [
  {
    id: "def-construtor",
    position: "D",
    positionLabel: "Defensor",
    name: "Construtor / progressor",
    description: "Números associados à participação na progressão da bola.",
    components: [
      { key: "progressiveCarriesPer90", label: "Conduções progressivas por 90", weight: 35, kind: "per90", metric: ["progressiveBallCarriesCount"] },
      { key: "accurateOppHalfPassesPer90", label: "Passes certos no campo adversário por 90", weight: 30, kind: "per90", metric: ["accurateOppositionHalfPasses"] },
      { key: "totalProgressionPer90", label: "Progressões com bola por 90", weight: 20, kind: "per90", metric: ["totalProgression"], note: "Usado apenas quando disponível como contagem distinta." },
      { key: "bestCarryProgressionPeak", label: "Melhor progressão em condução (pico)", weight: 15, kind: "peak", metric: ["bestBallCarryProgression"], note: "Pico no recorte; não é volume acumulado." },
    ],
  },
  {
    id: "def-recuperador",
    position: "D",
    positionLabel: "Defensor",
    name: "Recuperador / duelista",
    description: "Ações de recuperação e disputa defensiva (sem afirmar função tática específica).",
    components: [
      { key: "wonTacklePer90", label: "Desarmes ganhos por 90", weight: 30, kind: "per90", metric: ["wonTackle"] },
      { key: "interceptionsPer90", label: "Interceptações por 90", weight: 25, kind: "per90", metric: ["interceptionWon"] },
      { key: "recoveriesPer90", label: "Recuperações por 90", weight: 25, kind: "per90", metric: ["ballRecovery"] },
      { key: "duelWonPct", label: "Duelos ganhos (%)", weight: 20, kind: "percent", numerator: ["duelWon"], denominator: ["duelWon", "duelLost"] },
    ],
  },
  {
    id: "def-apoio-ofensivo",
    position: "D",
    positionLabel: "Defensor",
    name: "Apoio ofensivo / progressor pelos lados",
    description: "Apoio ofensivo observado nos números; não confirma lateral/zagueiro.",
    components: [
      { key: "crossesPer90", label: "Cruzamentos por 90", weight: 30, kind: "per90", metric: ["totalCross"] },
      { key: "progressiveCarriesPer90", label: "Conduções progressivas por 90", weight: 25, kind: "per90", metric: ["progressiveBallCarriesCount"] },
      { key: "accurateOppHalfPassesPer90", label: "Passes certos no campo adversário por 90", weight: 20, kind: "per90", metric: ["accurateOppositionHalfPasses"] },
      { key: "crossAccuracyPct", label: "Precisão de cruzamentos (%)", weight: 15, kind: "percent", numerator: ["accurateCross"], denominator: ["totalCross"] },
      { key: "finalThirdPer90", label: "Ações no terço final por 90", weight: 10, kind: "per90", metric: ["finalThirdPhaseStatistic"] },
    ],
  },
  {
    id: "mid-recuperador",
    position: "M",
    positionLabel: "Meia",
    name: "Recuperador",
    description: "Recuperação e disputas defensivas no meio-campo.",
    components: [
      { key: "wonTacklePer90", label: "Desarmes ganhos por 90", weight: 30, kind: "per90", metric: ["wonTackle"] },
      { key: "interceptionsPer90", label: "Interceptações por 90", weight: 25, kind: "per90", metric: ["interceptionWon"] },
      { key: "recoveriesPer90", label: "Recuperações por 90", weight: 25, kind: "per90", metric: ["ballRecovery"] },
      { key: "duelWonPct", label: "Duelos ganhos (%)", weight: 20, kind: "percent", numerator: ["duelWon"], denominator: ["duelWon", "duelLost"] },
    ],
  },
  {
    id: "mid-box-to-box",
    position: "M",
    positionLabel: "Meia",
    name: "Área a área",
    description: "Combinação de atividade, recuperação e contribuição de progressão (característica estatística).",
    components: [
      { key: "distancePer90", label: "Distância percorrida por 90 (km)", weight: 35, kind: "per90", metric: ["kilometersCovered"] },
      { key: "recoveriesPer90", label: "Recuperações por 90", weight: 25, kind: "per90", metric: ["ballRecovery"] },
      { key: "progressiveCarriesPer90", label: "Conduções progressivas por 90", weight: 20, kind: "per90", metric: ["progressiveBallCarriesCount"] },
      { key: "goalContribPer90", label: "Participações em gol por 90 (gols+assist.)", weight: 20, kind: "per90", metric: ["goals", "goalAssist"], note: "Soma de gols e assistências por 90." },
    ],
  },
  {
    id: "mid-criador",
    position: "M",
    positionLabel: "Meia",
    name: "Criador",
    description: "Criação de chances e passes progressivos.",
    components: [
      { key: "keyPassPer90", label: "Passes-chave por 90", weight: 30, kind: "per90", metric: ["keyPass"] },
      { key: "xaPer90", label: "xA por 90", weight: 30, kind: "per90", metric: ["expectedAssists"] },
      { key: "accurateOppHalfPassesPer90", label: "Passes certos no campo adversário por 90", weight: 20, kind: "per90", metric: ["accurateOppositionHalfPasses"] },
      { key: "bigChanceCreatedPer90", label: "Grandes chances criadas por 90", weight: 20, kind: "per90", metric: ["bigChanceCreated"] },
    ],
  },
  {
    id: "att-finalizador",
    position: "F",
    positionLabel: "Atacante",
    name: "Finalizador",
    description: "Presença de finalização e conversão no recorte.",
    components: [
      { key: "goalsPer90", label: "Gols por 90", weight: 25, kind: "per90", metric: ["goals"] },
      { key: "xgPer90", label: "xG por 90", weight: 25, kind: "per90", metric: ["expectedGoals"] },
      { key: "shotsOnTargetPer90", label: "Finalizações no alvo por 90", weight: 20, kind: "per90", metric: ["onTargetScoringAttempt"] },
      { key: "shotOnTargetPct", label: "Taxa de finalizações no alvo (%)", weight: 15, kind: "percent", numerator: ["onTargetScoringAttempt"], denominator: ["totalShots"] },
      { key: "shotConversionPct", label: "Conversão de finalizações (%)", weight: 15, kind: "percent", numerator: ["goals"], denominator: ["totalShots"] },
    ],
  },
  {
    id: "att-driblador-progressor",
    position: "F",
    positionLabel: "Atacante",
    name: "Driblador / progressor",
    description: "Condução e sucesso em disputas (disputas, não apenas dribles).",
    components: [
      { key: "progressiveCarriesPer90", label: "Conduções progressivas por 90", weight: 30, kind: "per90", metric: ["progressiveBallCarriesCount"] },
      { key: "wonContestPer90", label: "Disputas vencidas por 90", weight: 25, kind: "per90", metric: ["wonContest"] },
      { key: "wonContestPct", label: "Taxa de disputas vencidas (%)", weight: 25, kind: "percent", numerator: ["wonContest"], denominator: ["totalContest"] },
      { key: "wasFouledPer90", label: "Faltas sofridas por 90", weight: 20, kind: "per90", metric: ["wasFouled"] },
    ],
  },
  {
    id: "gk-defensor-finalizacoes",
    position: "G",
    positionLabel: "Goleiro",
    name: "Defensor de finalizações",
    description: "Defesas e gols evitados observados no recorte.",
    components: [
      { key: "goalsPreventedPer90", label: "Gols evitados por 90", weight: 35, kind: "per90", metric: ["goalsPrevented"] },
      { key: "savesInsideBoxPer90", label: "Defesas em finalizações dentro da área por 90", weight: 35, kind: "per90", metric: ["savedShotsFromInsideTheBox"] },
      { key: "savesPer90", label: "Defesas por 90", weight: 30, kind: "per90", metric: ["saves"] },
    ],
  },
  {
    id: "gk-construtor",
    position: "G",
    positionLabel: "Goleiro",
    name: "Construtor / distribuidor",
    description: "Distribuição com bola observada no recorte.",
    components: [
      { key: "accuratePassPer90", label: "Passes certos por 90", weight: 30, kind: "per90", metric: ["accuratePass"] },
      { key: "passAccuracyPct", label: "Precisão de passe (%)", weight: 30, kind: "percent", numerator: ["accuratePass"], denominator: ["totalPass"] },
      { key: "accurateLongBallsPer90", label: "Bolas longas certas por 90", weight: 20, kind: "per90", metric: ["accurateLongBalls"] },
      { key: "longBallAccuracyPct", label: "Precisão de bola longa (%)", weight: 20, kind: "percent", numerator: ["accurateLongBalls"], denominator: ["totalLongBalls"] },
    ],
  },
];

export const CHARACTERISTIC_BY_ID = new Map(CHARACTERISTICS.map((c) => [c.id, c]));

export function characteristicsForPosition(pos: PositionGroup | "all"): CharacteristicDef[] {
  if (pos === "all") return CHARACTERISTICS;
  return CHARACTERISTICS.filter((c) => c.position === pos);
}

export function positionGroupOf(position?: string): PositionGroup | "" {
  const p = (position || "").toLowerCase().trim();
  if (!p) return "";
  if (["g", "gk", "gol", "goalkeeper"].includes(p) || p.includes("goalkeeper") || p.includes("goleiro")) return "G";
  if (["d", "def"].includes(p) || p.includes("defen") || p.includes("back")) return "D";
  if (["m", "mid"].includes(p) || p.includes("mid") || p.includes("meio")) return "M";
  if (["f", "fw", "att"].includes(p) || p.includes("forward") || p.includes("attack") || p.includes("atac")) return "F";
  return "";
}

type AppearanceLike = { playerId: string; position?: string; stats: Record<string, unknown> };

export function buildSamples(matches: Match[], playerPositionFallback: Map<string, string | undefined>): Map<string, PlayerSample> {
  const map = new Map<string, PlayerSample>();
  for (const m of matches) {
    for (const a of m.players) {
      let s = map.get(a.playerId);
      if (!s) {
        const pos = positionGroupOf(a.position || playerPositionFallback.get(a.playerId));
        s = { playerId: a.playerId, positionCategory: pos, minutes: 0, apps: 0, sums: {}, peaks: {} };
        map.set(a.playerId, s);
      }
      s.apps += 1;
      // position: prefer a known position seen in sample
      if (!s.positionCategory) s.positionCategory = positionGroupOf(a.position || playerPositionFallback.get(a.playerId));
      const minutes = readMetric(a.stats, "minutesPlayed");
      if (minutes != null && minutes > 0) s.minutes += minutes;

      // sums/peaks for all numeric stats present (canonicalized by key name as-is; aliases handled at read time)
      for (const [k, raw] of Object.entries(a.stats || {})) {
        const n = metricNumber(raw);
        if (n == null) continue;
        s.sums[k] = (s.sums[k] || 0) + n;
        if (!(k in s.peaks) || n > s.peaks[k]) s.peaks[k] = n;
      }
    }
  }
  return map;
}

function sumMetricFromSample(sample: PlayerSample, metric: string): number | null {
  // sum across aliases but NEVER double-count: pick the alias that has any sum present, preferring first alias.
  for (const key of aliasesFor(metric)) {
    if (Object.prototype.hasOwnProperty.call(sample.sums, key)) return sample.sums[key];
  }
  return null;
}

function peakMetricFromSample(sample: PlayerSample, metric: string): number | null {
  for (const key of aliasesFor(metric)) {
    if (Object.prototype.hasOwnProperty.call(sample.peaks, key)) return sample.peaks[key];
  }
  return null;
}

function per90(sum: number, minutes: number): number | null {
  if (!Number.isFinite(sum) || !Number.isFinite(minutes) || minutes <= 0) return null;
  return (sum / minutes) * 90;
}

function percent(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return null;
  return (numerator / denominator) * 100;
}

function percentileRank(values: Array<{ id: string; value: number }>, id: string): number | null {
  // Percentile: percent of group with value strictly below + half of ties. Range 0-100.
  if (values.length === 0) return null;
  const target = values.find((v) => v.id === id);
  if (!target) return null;
  let below = 0;
  let equal = 0;
  for (const v of values) {
    if (v.value < target.value) below += 1;
    else if (v.value === target.value) equal += 1;
  }
  // average-rank percentile: (below + 0.5*equal) / n * 100
  return ((below + 0.5 * equal) / values.length) * 100;
}

export function evaluateCharacteristic(
  def: CharacteristicDef,
  samples: Map<string, PlayerSample>,
  eligibleIds: string[],
  minMinutes: number,
  minApps: number,
): Map<string, CharacteristicScore> {
  const out = new Map<string, CharacteristicScore>();

  // comparable group: same position, meets minimum sample, has minutes > 0 (for per90 profiles) / apps ok
  const comparable = eligibleIds.filter((id) => {
    const s = samples.get(id);
    if (!s) return false;
    if (s.positionCategory !== def.position) return false;
    if (s.apps < minApps) return false;
    if (s.minutes < minMinutes) return false;
    if (s.minutes <= 0) return false; // per90 safety
    return true;
  });

  const comparableSet = new Set(comparable);
  const groupSize = comparable.length;

  // precompute component raw values for comparable players
  const componentValues = new Map<string, Map<string, number>>(); // componentKey -> playerId -> raw
  const componentMeta = new Map<string, { available: boolean; reason?: string }>();

  for (const comp of def.components) {
    const values = new Map<string, number>();
    for (const pid of comparable) {
      const s = samples.get(pid)!;
      const raw = computeComponentRaw(comp, s);
      if (raw != null && Number.isFinite(raw)) values.set(pid, raw);
    }
    componentValues.set(comp.key, values);
  }

  for (const id of eligibleIds) {
    const s = samples.get(id);
    const reasons: string[] = [];
    const components: ComponentResult[] = [];
    if (!s) {
      out.set(id, { id: def.id, index: null, status: "unavailable", coverageWeight: 0, availableComponents: 0, totalComponents: def.components.length, comparablePlayers: groupSize, minutes: 0, apps: 0, components: [], reasons: ["Jogador sem amostra no recorte."] });
      continue;
    }
    if (s.positionCategory !== def.position) {
      out.set(id, { id: def.id, index: null, status: "unavailable", coverageWeight: 0, availableComponents: 0, totalComponents: def.components.length, comparablePlayers: groupSize, minutes: s.minutes, apps: s.apps, components: [], reasons: ["Posição incompatível com a característica."] });
      continue;
    }
    if (s.apps < minApps || s.minutes < minMinutes || s.minutes <= 0) {
      out.set(id, { id: def.id, index: null, status: "unavailable", coverageWeight: 0, availableComponents: 0, totalComponents: def.components.length, comparablePlayers: groupSize, minutes: s.minutes, apps: s.apps, components: [], reasons: ["Amostra insuficiente (minutos/jogos)."] });
      continue;
    }

    const inComparable = comparableSet.has(id);
    if (!inComparable) reasons.push("Jogador fora do grupo comparável.");

    let availableWeight = 0;
    let availableComponents = 0;

    for (const comp of def.components) {
      const raw = computeComponentRaw(comp, s);
      const values = componentValues.get(comp.key) || new Map();
      let pct: number | null = null;
      let available = false;
      let reason: string | undefined;
      if (raw == null || !Number.isFinite(raw)) {
        reason = missingReason(comp, s);
      } else if (groupSize < MIN_COMPARABLE_PLAYERS) {
        reason = `Grupo comparável insuficiente (${groupSize}/${MIN_COMPARABLE_PLAYERS}).`;
      } else if (!values.has(id)) {
        reason = "Valor indisponível para comparação.";
      } else {
        pct = percentileRank(Array.from(values.entries()).map(([pid, value]) => ({ id: pid, value })), id);
        if (pct == null || !Number.isFinite(pct)) reason = "Não foi possível calcular percentil.";
        else available = true;
      }

      const { numerator, denominator } = componentParts(comp, s);
      if (available) { availableWeight += comp.weight; availableComponents += 1; }
      components.push({
        key: comp.key,
        label: comp.label,
        kind: comp.kind,
        weight: comp.weight,
        rawValue: raw,
        percentile: pct,
        available,
        reason,
        numerator,
        denominator,
        minutes: s.minutes,
      });
    }

    const totalComponents = def.components.length;
    const coverageOk = isCoverageOk(def, availableComponents, availableWeight);
    let index: number | null = null;
    let status: CharacteristicScore["status"] = "unavailable";

    if (!coverageOk) {
      if (groupSize < MIN_COMPARABLE_PLAYERS) reasons.push(`Grupo comparável insuficiente (${groupSize} jogadores; mínimo ${MIN_COMPARABLE_PLAYERS}).`);
      reasons.push("Cobertura insuficiente para calcular o índice com segurança.");
    } else {
      const weightSum = components.filter((c) => c.available && c.percentile != null).reduce((acc, c) => acc + c.weight, 0);
      if (weightSum > 0) {
        const weighted = components.filter((c) => c.available && c.percentile != null).reduce((acc, c) => acc + (c.percentile as number) * c.weight, 0);
        index = Math.round(weighted / weightSum);
        status = availableWeight >= 100 || availableComponents === totalComponents ? "complete" : "partial";
        if (status === "partial") reasons.push("Índice parcial: alguns componentes não estavam disponíveis.");
      } else {
        reasons.push("Nenhum componente válido para cálculo.");
      }
    }

    out.set(id, {
      id: def.id,
      index,
      status,
      coverageWeight: availableWeight,
      availableComponents,
      totalComponents,
      comparablePlayers: groupSize,
      minutes: s.minutes,
      apps: s.apps,
      components,
      reasons,
    });
  }

  return out;
}

function isCoverageOk(def: CharacteristicDef, availableComponents: number, availableWeight: number): boolean {
  const total = def.components.length;
  if (total <= 2) return availableComponents === total;
  if (availableComponents < 3) return false;
  if (availableWeight < 70) return false;
  return true;
}

function computeComponentRaw(comp: ComponentDef, sample: PlayerSample): number | null {
  if (comp.kind === "per90") {
    if (comp.key === "goalContribPer90") {
      const goals = sumMetricFromSample(sample, "goals");
      const assists = sumMetricFromSample(sample, "goalAssist");
      if (goals == null && assists == null) return null;
      return per90((goals || 0) + (assists || 0), sample.minutes);
    }
    const metric = comp.metric?.[0];
    if (!metric) return null;
    const sum = sumMetricFromSample(sample, metric);
    if (sum == null) return null;
    return per90(sum, sample.minutes);
  }
  if (comp.kind === "percent") {
    const { numerator, denominator } = componentParts(comp, sample);
    if (numerator == null || denominator == null) return null;
    return percent(numerator, denominator);
  }
  if (comp.kind === "peak") {
    const metric = comp.metric?.[0];
    if (!metric) return null;
    const peak = peakMetricFromSample(sample, metric);
    if (peak == null) return null;
    return peak;
  }
  return null;
}

function componentParts(comp: ComponentDef, sample: PlayerSample): { numerator: number | null; denominator: number | null } {
  if (comp.kind !== "percent") return { numerator: null, denominator: null };
  const numKey = comp.numerator?.[0];
  const denKeys = comp.denominator || [];
  if (!numKey || denKeys.length === 0) return { numerator: null, denominator: null };
  const numerator = sumMetricFromSample(sample, numKey);
  // denominator may be sum of multiple metrics (e.g. duelWon + duelLost). Do NOT sum aliases.
  let denominator: number | null = null;
  for (const dk of denKeys) {
    const v = sumMetricFromSample(sample, dk);
    if (v == null) { denominator = null; break; }
    denominator = (denominator ?? 0) + v;
  }
  // if any denominator part missing, denominator is null (handled above)
  return { numerator, denominator };
}

function missingReason(comp: ComponentDef, sample: PlayerSample): string {
  if (comp.kind === "per90") {
    if (comp.key === "goalContribPer90") return "Gols/assistências ou minutos indisponíveis.";
    return "Métrica ou minutos indisponíveis.";
  }
  if (comp.kind === "percent") {
    const { numerator, denominator } = componentParts(comp, sample);
    if (numerator == null) return "Numerador indisponível.";
    if (denominator == null) return "Denominador indisponível.";
    if (denominator === 0) return "Denominador zero.";
    return "Dados insuficientes para percentual.";
  }
  if (comp.kind === "peak") return "Métrica indisponível.";
  return "Dados insuficientes.";
}

export function formatComponentValue(c: ComponentResult): string {
  if (c.rawValue == null || !Number.isFinite(c.rawValue)) return "—";
  if (c.kind === "percent") return `${c.rawValue.toFixed(1)}%`;
  if (c.kind === "peak") return c.rawValue.toFixed(2);
  return c.rawValue.toFixed(2);
}
