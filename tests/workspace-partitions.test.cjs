const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function loadTs(relPath) {
  const sourcePath = path.join(__dirname, "..", relPath);
  const compiled = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const loaded = new Module(sourcePath, module);
  loaded.filename = sourcePath;
  loaded.paths = Module._nodeModulePaths(path.dirname(sourcePath));
  loaded._compile(compiled, sourcePath);
  return loaded.exports;
}

const {
  BLOCK_SIZE,
  META_VERSION,
  blockKeyForRound,
  blockPathForMatch,
  partitionMatches,
  metaFromState,
  isValidMeta,
  stateFromParts,
  staleBlockPaths,
} = loadTs("lib/partitions.ts");

function makeMatch(id, round, leagueId = "sofa:17101", seasonId = "sofa:17101:season:98660") {
  return {
    id,
    leagueId,
    seasonId,
    round,
    homeTeamId: "11",
    awayTeamId: "12",
    players: [{ playerId: "1001", teamId: "11", side: "home", starter: true, stats: { minutesPlayed: id === "m1" ? 0 : undefined } }],
    incidents: [],
    teamStats: [],
  };
}

function v1State() {
  return {
    version: 1,
    leagues: [{ id: "sofa:17101", name: "Liga 3", country: "Portugal", countryCode: "PT", level: null, createdAt: "2026-01-01" }],
    seasons: [{ id: "sofa:17101:season:98660", leagueId: "sofa:17101", name: "2026/27", createdAt: "2026-01-01" }],
    clubs: [{ id: "11", name: "Clube A", leagueIds: ["sofa:17101"], seasonIds: ["sofa:17101:season:98660"] }],
    players: [{ id: "1001", name: "Lucas Boye", slug: "lucas-boye", sofascoreId: "814385" }],
    matches: [
      makeMatch("m1", 1), makeMatch("m2", 3), makeMatch("m3", 5),
      makeMatch("m4", 6), makeMatch("m5", 10), makeMatch("m6", 11),
      makeMatch("m7", 37), makeMatch("m8", null),
      makeMatch("m9", 2, "sofa:38", "sofa:38:season:100"),
    ],
    matchSets: [{ id: "set1", leagueId: "sofa:17101", seasonId: "sofa:17101:season:98660", name: "Grupo H", matchIds: ["m1"], createdAt: "2026-01-01" }],
    savedSelections: [{ id: "sel1", name: "Sub-23", filters: {}, createdAt: "2026-01-01" }],
    importLogs: [],
    rawImports: [],
  };
}

test("blocos fixos de 5 rodadas, determinísticos pelo número da rodada", () => {
  assert.equal(BLOCK_SIZE, 5);
  assert.equal(blockKeyForRound(1), "r01-r05");
  assert.equal(blockKeyForRound(3), "r01-r05");
  assert.equal(blockKeyForRound(5), "r01-r05");
  assert.equal(blockKeyForRound(6), "r06-r10");
  assert.equal(blockKeyForRound(10), "r06-r10");
  assert.equal(blockKeyForRound(11), "r11-r15");
  assert.equal(blockKeyForRound(37), "r36-r40");
  for (const invalid of [null, undefined, 0, -1, 2.5, NaN]) {
    assert.equal(blockKeyForRound(invalid), "sem-rodada");
  }
  // Reimportar a mesma rodada sempre cai no mesmo arquivo.
  assert.equal(blockPathForMatch(makeMatch("a", 3)), blockPathForMatch(makeMatch("b", 3)));
});

test("separa partidas por liga, temporada e bloco de rodadas", () => {
  const groups = partitionMatches(v1State().matches);
  assert.equal(groups.size, 6);
  assert.deepEqual(
    Array.from(groups.entries()).map(([p, ms]) => [p, ms.map((m) => m.id)]),
    [
      ["matches/sofa_17101/sofa_17101_season_98660/r01-r05.json.gz", ["m1", "m2", "m3"]],
      ["matches/sofa_17101/sofa_17101_season_98660/r06-r10.json.gz", ["m4", "m5"]],
      ["matches/sofa_17101/sofa_17101_season_98660/r11-r15.json.gz", ["m6"]],
      ["matches/sofa_17101/sofa_17101_season_98660/r36-r40.json.gz", ["m7"]],
      ["matches/sofa_17101/sofa_17101_season_98660/sem-rodada.json.gz", ["m8"]],
      ["matches/sofa_38/sofa_38_season_100/r01-r05.json.gz", ["m9"]],
    ],
  );
});

test("migra v1 → v2 e remonta o estado completo sem perder ausências nem correções manuais", () => {
  const original = v1State();
  original.players[0].manual = true;
  original.players[0].notes = "Nota privada";

  const groups = partitionMatches(original.matches);
  const blocks = Array.from(groups.entries()).map(([p, matches]) => ({ path: p, hash: `hash-${p}` }));
  const meta = metaFromState(original, blocks);

  assert.equal(META_VERSION, 2);
  assert.equal(meta.version, 2);
  assert.equal(isValidMeta(meta), true);
  assert.equal("matches" in meta, false);
  assert.equal("rawImports" in meta, false);
  assert.deepEqual(meta.players, original.players);
  assert.deepEqual(meta.matchSets, original.matchSets);
  assert.deepEqual(meta.savedSelections, original.savedSelections);
  assert.equal(blocks.length, 6);

  const assembled = stateFromParts(meta, groups);
  assert.equal(assembled.version, 1);
  assert.deepEqual(assembled.leagues, original.leagues);
  assert.deepEqual(assembled.seasons, original.seasons);
  assert.deepEqual(assembled.clubs, original.clubs);
  assert.deepEqual(assembled.players, original.players);
  assert.deepEqual(assembled.matchSets, original.matchSets);
  assert.deepEqual(assembled.savedSelections, original.savedSelections);
  assert.deepEqual(assembled.matches, original.matches);
  // zero legítimo continua zero; campo ausente continua undefined
  assert.equal(assembled.matches.find((m) => m.id === "m1").players[0].stats.minutesPlayed, 0);
  assert.equal(assembled.matches.find((m) => m.id === "m2").players[0].stats.minutesPlayed, undefined);
});

test("dirty-tracking remove apenas blocos que deixaram de existir", () => {
  const before = v1State();
  const beforePaths = Array.from(partitionMatches(before.matches).keys());
  const after = v1State();
  after.matches = after.matches.filter((m) => m.round !== 37 && m.round !== 11);
  after.matches.push(makeMatch("m10", 7));
  const afterPaths = Array.from(partitionMatches(after.matches).keys());

  assert.deepEqual(staleBlockPaths(afterPaths, beforePaths), [
    "matches/sofa_17101/sofa_17101_season_98660/r11-r15.json.gz",
    "matches/sofa_17101/sofa_17101_season_98660/r36-r40.json.gz",
  ]);
  // r01-r05 e r06-r10 são reescritos só se o hash mudar; sem-rodada não é tocado.
  assert.equal(afterPaths.includes("matches/sofa_17101/sofa_17101_season_98660/r06-r10.json.gz"), true);
  assert.equal(afterPaths.includes("matches/sofa_17101/sofa_17101_season_98660/sem-rodada.json.gz"), true);
});
