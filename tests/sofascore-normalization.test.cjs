const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const sourcePath = path.join(__dirname, "..", "lib", "sofascore.ts");
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = new Module(sourcePath, module);
loaded.filename = sourcePath;
loaded.paths = Module._nodeModulePaths(path.dirname(sourcePath));
loaded._compile(compiled, sourcePath);
const { normalizeBundle, metricNumber, playerProfileUrl, clubProfileUrl } = loaded.exports;

function sampleBundle() {
  const event = {
    id: 501, roundInfo: { round: 12 }, startTimestamp: 1800000000,
    tournament: { id: 17101, name: "Liga 3 - Group B", uniqueTournament: { id: 17101, name: "Liga 3" }, category: { name: "Portugal", alpha2: "PT" }, groupName: "Group B" },
    season: { id: 98660, name: "Liga Portugal 3 26/27" },
    homeTeam: { id: 11, name: "Clube A", slug: "clube-a", teamColors: { primary: "#ff0000", secondary: "#ffffff" } }, awayTeam: { id: 12, name: "Clube B", slug: "clube-b", teamColors: { primary: "#0000ff", secondary: "#ffcc00" } },
    homeScore: { current: 2 }, awayScore: { current: 1 }, status: { description: "Encerrado" },
  };
  const player = { id: 1001, name: "Atleta Teste", slug: "atleta-teste", sofascoreId: "kez-bpj", position: "M", country: { name: "Portugal", alpha2: "PT" }, dateOfBirthTimestamp: 915148800 };
  return {
    format: "sofascore-raw-round-export", formatVersion: 2,
    metadata: { tournamentId: 17101, seasonId: 98660, round: 12 },
    roundEvents: { data: { events: [event, { ...event }] } },
    matches: [{ eventId: 501, event, details: {
      lineups: { data: { home: { players: [{ player, position: "M", substitute: false, statistics: { rating: 7.4, accuratePass: 32, minutesPlayed: 90 } }] }, away: { players: [] } } },
      statistics: { data: { statistics: [{ period: "ALL", groups: [{ statisticsItems: [{ key: "touchesInOppBox", homeValue: 14, awayValue: 8 }] }] }] } },
      incidents: { data: { incidents: [
        { id: 1, incidentType: "goal", time: 45, addedTime: 2, isHome: true, player: { id: 1001, name: "Atleta Teste" } },
        { id: 2, incidentType: "substitution", time: 70, isHome: true, playerOut: { id: 1001, name: "Atleta Teste" }, playerIn: { id: 1002, name: "Reserva" } },
        { id: 3, incidentType: "goal", time: 90, addedTime: 4, isHome: false, player: { id: 1002, name: "Reserva" } },
      ] } },
    } }],
  };
}

test("normaliza competição, temporada, grupo e rodada", () => {
  const result = normalizeBundle(sampleBundle());
  assert.equal(result.league.name, "Liga 3");
  assert.equal(result.league.countryCode, "PT");
  assert.equal(result.season.sofascoreId, "98660");
  assert.equal(result.round, 12);
  assert.equal(result.matches[0].groupName, "Group B");
  assert.equal(result.clubs.length, 2);
  assert.deepEqual(result.clubs[0].teamColors, { primary: "#ff0000", secondary: "#ffffff" });
});

test("importa escalações, estatísticas coletivas e incidentes sem duplicar o jogo", () => {
  const result = normalizeBundle(sampleBundle());
  const match = result.matches[0];
  assert.equal(result.matches.length, 1);
  assert.equal(match.players.length, 1);
  assert.equal(match.players[0].stats.accuratePass, 32);
  assert.equal(match.teamStats[0].stats.touchesInOppBox, 14);
  assert.equal(match.incidents.length, 3);
  assert.equal(match.incidents[0].addedTime, 2);
  assert.equal(match.incidents[1].playerOut.name, "Atleta Teste");
  assert.equal(match.incidents[2].time + match.incidents[2].addedTime, 94);
});

test("mantém campos ausentes diferentes de zero real", () => {
  const result = normalizeBundle(sampleBundle());
  const stats = result.matches[0].players[0].stats;
  assert.equal(stats.accuratePass, 32);
  assert.equal(stats.goals, undefined);
  assert.equal(metricNumber(0), 0);
  assert.equal(metricNumber(undefined), null);
});

test("usa o ID numérico do atleta no perfil Sofascore, não o handle social", () => {
  const result = normalizeBundle(sampleBundle());
  const player = result.players[0];
  assert.equal(player.id, "1001");
  assert.equal(player.slug, "atleta-teste");
  assert.equal(player.sofascoreId, "1001");
  assert.equal(
    playerProfileUrl(player),
    "https://www.sofascore.com/pt/football/player/atleta-teste/1001",
  );
  // Nome editado manualmente não altera o slug nem o ID do link.
  assert.equal(
    playerProfileUrl({ ...player, name: "Nome corrigido manualmente" }),
    "https://www.sofascore.com/pt/football/player/atleta-teste/1001",
  );
  // Bases antigas com handle social em sofascoreId continuam linkando pelo ID numérico.
  assert.equal(
    playerProfileUrl({ id: "814385", slug: "lucas-boye", sofascoreId: "kez-bpj" }),
    "https://www.sofascore.com/pt/football/player/lucas-boye/814385",
  );
  assert.equal(
    playerProfileUrl({ id: "manual:abc", slug: undefined, sofascoreId: undefined }),
    "https://www.sofascore.com/",
  );
  assert.equal(
    clubProfileUrl({ slug: "clube-a", sofascoreId: "11" }),
    "https://www.sofascore.com/team/football/clube-a/11",
  );
});
