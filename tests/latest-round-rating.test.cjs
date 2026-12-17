const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const sourcePath = path.join(__dirname, "..", "lib", "analytics.ts");
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = new Module(sourcePath, module);
loaded.filename = sourcePath;
loaded.paths = Module._nodeModulePaths(path.dirname(sourcePath));
loaded._compile(compiled, sourcePath);
const { latestRoundRatings } = loaded.exports;

const appearance = (playerId, rating) => ({ playerId, stats: { rating } });

test("latest round is determined by round number, independent of import order", () => {
  const result = latestRoundRatings([
    { round: 10, players: [appearance("david", 6.8)] },
    { round: 13, players: [appearance("david", 7.7)] },
    { round: 14, players: [appearance("other", 8.1)] },
    { round: 11, players: [appearance("david", 7.1)] },
  ]);

  assert.equal(result.round, 14);
  assert.equal(result.ratings.has("david"), false);
  assert.equal(result.ratings.get("other"), 8.1);
});

test("a player absent in the latest round never inherits an earlier rating", () => {
  const result = latestRoundRatings([
    { round: 14, players: [appearance("teammate", 7.0)] },
    { round: 13, players: [appearance("david", 7.7)] },
    { round: 12, players: [appearance("david", 6.9)] },
  ]);

  assert.equal(result.round, 14);
  assert.equal(result.ratings.get("david") ?? null, null);
});

test("a missing rating in the latest round remains missing, not a previous score", () => {
  const result = latestRoundRatings([
    { round: 13, players: [appearance("david", 7.7)] },
    { round: 14, players: [appearance("david", undefined)] },
  ]);

  assert.equal(result.round, 14);
  assert.equal(result.ratings.has("david"), true);
  assert.equal(result.ratings.get("david"), null);
});
