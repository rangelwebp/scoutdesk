const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const sourcePath = path.join(__dirname, "..", "lib", "import.ts");
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = new Module(sourcePath, module);
loaded.filename = sourcePath;
loaded.paths = Module._nodeModulePaths(path.dirname(sourcePath));
loaded._compile(compiled, sourcePath);
const { findMatchingLeague, leagueIdentityMatches, mergeClubRecords } = loaded.exports;

const league = { id: "manual:pt", name: "Liga 3", country: "Portugal", countryCode: "PT", level: 3, createdAt: "2026-01-01" };
const incomingPortugal = { id: "sofa:17101", name: "Liga 3", country: "Portugal", countryCode: "PT", level: null, sofascoreId: "17101", createdAt: "2026-01-02" };
const incomingBelgium = { id: "sofa:38", name: "Pro League", country: "Belgium", countryCode: "BE", level: null, sofascoreId: "38", createdAt: "2026-01-02" };

test("associa uma competição importada ao cadastro manual compatível", () => {
  assert.equal(leagueIdentityMatches(league, incomingPortugal), true);
  assert.equal(findMatchingLeague([league], incomingPortugal).id, "manual:pt");
});

test("não confunde ligas diferentes nem ignora o país", () => {
  assert.equal(leagueIdentityMatches(league, incomingBelgium), false);
  assert.equal(findMatchingLeague([league], incomingBelgium), undefined);
});

test("insere clubes novos e relaciona-os à liga/temporada de destino", () => {
  const imported = [
    { id: "101", name: "Clube A", sofascoreId: "101", leagueIds: ["sofa:17101"], seasonIds: ["sofa:17101:season:2026"], country: { alpha2: "PT", name: "Portugal" } },
    { id: "102", name: "Clube B", sofascoreId: "102", leagueIds: ["sofa:17101"], seasonIds: ["sofa:17101:season:2026"] },
  ];
  const first = mergeClubRecords([], imported, "manual:pt", "manual:pt:season:2026");
  assert.equal(first.length, 2);
  assert.deepEqual(first.map(club => club.name), ["Clube A", "Clube B"]);
  assert.ok(first.every(club => club.leagueIds.includes("manual:pt")));
  assert.ok(first.every(club => club.seasonIds.includes("manual:pt:season:2026")));
  const repeated = mergeClubRecords(first, imported, "manual:pt", "manual:pt:season:2026");
  assert.equal(repeated.length, 2);
});


test("prioriza as cores reais do Sofascore ao mesclar clubes existentes", () => {
  const previous = [{ id: "local:101", sofascoreId: "101", name: "Clube A", leagueIds: [], seasonIds: [], teamColors: { primary: "#39434b", secondary: "#39434b" } }];
  const imported = [{ id: "101", sofascoreId: "101", name: "Clube A", leagueIds: [], seasonIds: [], teamColors: { primary: "#ff0000", secondary: "#ffffff" } }];
  const merged = mergeClubRecords(previous, imported, "liga", "temporada");
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].teamColors, { primary: "#ff0000", secondary: "#ffffff" });
  assert.equal(merged[0].id, "local:101");
});
