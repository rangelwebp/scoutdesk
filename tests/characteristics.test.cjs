const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function loadTs(file) {
  const sourcePath = path.join(__dirname, "..", file);
  const compiled = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: sourcePath,
  }).outputText;
  const loaded = new Module(sourcePath, module);
  loaded.filename = sourcePath;
  loaded.paths = Module._nodeModulePaths(path.dirname(sourcePath));
  const originalRequire = loaded.require.bind(loaded);
  loaded.require = (id) => {
    if (id.startsWith("./")) {
      const base = path.resolve(path.dirname(sourcePath), id);
      const tsPath = base.endsWith(".ts") ? base : base + ".ts";
      if (fs.existsSync(tsPath)) return loadTs(path.relative(path.join(__dirname, ".."), tsPath));
    }
    return originalRequire(id);
  };
  loaded._compile(compiled, sourcePath);
  return loaded.exports;
}

const characteristics = loadTs("lib/characteristics.ts");
const { buildSamples, evaluateCharacteristic, CHARACTERISTIC_BY_ID, characteristicsForPosition, readMetric } = characteristics;

function mkMatch(id, round, players) {
  return { id, round, players };
}
function mkApp(playerId, position, minutes, stats) {
  return { playerId, position, side: "home", starter: true, stats: { minutesPlayed: minutes, ...stats } };
}

test("per90 uses sum of metrics / sum of minutes * 90 across appearances", () => {
  const def = CHARACTERISTIC_BY_ID.get("def-construtor");
  const matches = [
    mkMatch("m1", 1, [mkApp("p1", "D", 45, { progressiveBallCarriesCount: 2, accurateOppositionHalfPasses: 10, totalProgression: 3, bestBallCarryProgression: 5 })]),
    mkMatch("m2", 2, [mkApp("p1", "D", 45, { progressiveBallCarriesCount: 4, accurateOppositionHalfPasses: 10, totalProgression: 1, bestBallCarryProgression: 9 })]),
  ];
  // build 20 comparable players to satisfy min group
  for (let i = 2; i <= 20; i++) {
    matches[0].players.push(mkApp("p"+i, "D", 90, { progressiveBallCarriesCount: 1, accurateOppositionHalfPasses: 1, totalProgression: 1, bestBallCarryProgression: 1 }));
  }
  const samples = buildSamples(matches, new Map());
  const ids = Array.from(samples.keys());
  const scores = evaluateCharacteristic(def, samples, ids, 1, 1);
  const s = scores.get("p1");
  const carries = s.components.find(c => c.key === "progressiveCarriesPer90");
  // (2+4) / (45+45) * 90 = 6
  assert.equal(Number(carries.rawValue.toFixed(6)), 6);
  // peak should be 9 (max), not sum
  const peak = s.components.find(c => c.key === "bestCarryProgressionPeak");
  assert.equal(peak.rawValue, 9);
});

test("percent is aggregated by summed numerator/denominator, not average of match percentages", () => {
  const def = CHARACTERISTIC_BY_ID.get("att-finalizador");
  const matches = [
    mkMatch("m1", 1, [mkApp("p1", "F", 90, { goals: 1, expectedGoals: 1, onTargetScoringAttempt: 1, totalShots: 2 })]), // 50%
    mkMatch("m2", 2, [mkApp("p1", "F", 90, { goals: 0, expectedGoals: 0, onTargetScoringAttempt: 1, totalShots: 8 })]), // 12.5%
  ];
  for (let i = 2; i <= 20; i++) matches[0].players.push(mkApp("p"+i, "F", 90, { goals: 0, expectedGoals: 0, onTargetScoringAttempt: 1, totalShots: 2 }));
  const samples = buildSamples(matches, new Map());
  const scores = evaluateCharacteristic(def, samples, Array.from(samples.keys()), 1, 1);
  const s = scores.get("p1");
  const pct = s.components.find(c => c.key === "shotOnTargetPct");
  // aggregated = (1+1)/(2+8)*100 = 20%, NOT average(50,12.5)=31.25
  assert.equal(Number(pct.rawValue.toFixed(6)), 20);
  assert.equal(pct.numerator, 2);
  assert.equal(pct.denominator, 10);
});

test("missing denominator, denominator zero and zero minutes produce unavailable (no NaN/Infinity)", () => {
  const def = CHARACTERISTIC_BY_ID.get("att-finalizador");
  const matches = [
    mkMatch("m1", 1, [
      mkApp("p1", "F", 90, { goals: 1, expectedGoals: 1, onTargetScoringAttempt: 1, totalShots: 0 }), // denom zero
      mkApp("p2", "F", 0, { goals: 1, expectedGoals: 1, onTargetScoringAttempt: 1, totalShots: 1 }), // zero minutes
    ]),
  ];
  for (let i = 3; i <= 22; i++) matches[0].players.push(mkApp("p"+i, "F", 90, { goals: 1, expectedGoals: 1, onTargetScoringAttempt: 1, totalShots: 2 }));
  const samples = buildSamples(matches, new Map());
  const scores = evaluateCharacteristic(def, samples, Array.from(samples.keys()), 1, 1);
  const p1 = scores.get("p1");
  const conv = p1.components.find(c => c.key === "shotConversionPct");
  assert.equal(conv.rawValue, null);
  assert.equal(conv.available, false);
  assert.match(conv.reason, /zero|indisponível|insuficiente|Denominador/i);
  const p2 = scores.get("p2");
  assert.equal(p2.status, "unavailable");
  assert.equal(p2.index, null);
  // no NaN/Infinity anywhere
  for (const c of p1.components) {
    if (c.rawValue != null) assert.ok(Number.isFinite(c.rawValue));
    if (c.percentile != null) assert.ok(Number.isFinite(c.percentile));
  }
});

test("aliases are not summed twice", () => {
  const def = CHARACTERISTIC_BY_ID.get("gk-construtor");
  const matches = [
    mkMatch("m1", 1, [mkApp("p1", "G", 90, { accuratePass: 20, totalPass: 30, accurateLongBalls: 5, accurateLongBall: 5, totalLongBalls: 10, saves: 3 })]),
  ];
  for (let i = 2; i <= 20; i++) matches[0].players.push(mkApp("p"+i, "G", 90, { accuratePass: 10, totalPass: 20, accurateLongBalls: 2, totalLongBalls: 8, saves: 2 }));
  const samples = buildSamples(matches, new Map());
  const scores = evaluateCharacteristic(def, samples, Array.from(samples.keys()), 1, 1);
  const s = scores.get("p1");
  const long = s.components.find(c => c.key === "accurateLongBallsPer90");
  // should be 5 per 90, not 10
  assert.equal(Number(long.rawValue.toFixed(6)), 5);
});

test("missing data is never converted to zero", () => {
  const def = CHARACTERISTIC_BY_ID.get("mid-criador");
  const matches = [
    mkMatch("m1", 1, [mkApp("p1", "M", 90, { keyPass: 2 /* no expectedAssists, no accurateOppositionHalfPasses, no bigChanceCreated */ })]),
  ];
  for (let i = 2; i <= 20; i++) matches[0].players.push(mkApp("p"+i, "M", 90, { keyPass: 1, expectedAssists: 0.1, accurateOppositionHalfPasses: 5, bigChanceCreated: 1 }));
  const samples = buildSamples(matches, new Map());
  const scores = evaluateCharacteristic(def, samples, Array.from(samples.keys()), 1, 1);
  const s = scores.get("p1");
  const xa = s.components.find(c => c.key === "xaPer90");
  assert.equal(xa.rawValue, null);
  assert.equal(xa.available, false);
  // keyPass exists
  const kp = s.components.find(c => c.key === "keyPassPer90");
  assert.equal(Number(kp.rawValue.toFixed(6)), 2);
});

test("weighted index renormalizes by available weights and enforces coverage", () => {
  const def = CHARACTERISTIC_BY_ID.get("def-recuperador"); // 4 components
  // p1 has only 2 components available => should be unavailable (<3 and <70%)
  const matches = [mkMatch("m1", 1, [mkApp("p1", "D", 90, { wonTackle: 3, interceptionWon: 2 })])];
  for (let i = 2; i <= 20; i++) matches[0].players.push(mkApp("p"+i, "D", 90, { wonTackle: 1, interceptionWon: 1, ballRecovery: 1, duelWon: 1, duelLost: 1 }));
  const samples = buildSamples(matches, new Map());
  const scores = evaluateCharacteristic(def, samples, Array.from(samples.keys()), 1, 1);
  const s = scores.get("p1");
  assert.equal(s.index, null);
  assert.equal(s.status, "unavailable");
  assert.match(s.reasons.join(" "), /Cobertura insuficiente/);
});

test("percentiles are consistent and handle ties", () => {
  const def = CHARACTERISTIC_BY_ID.get("def-construtor");
  const matches = [mkMatch("m1", 1, [])];
  // 20 players with same values => tie
  for (let i = 1; i <= 20; i++) {
    matches[0].players.push(mkApp("p"+i, "D", 90, { progressiveBallCarriesCount: 2, accurateOppositionHalfPasses: 5, totalProgression: 2, bestBallCarryProgression: 3 }));
  }
  // one better
  matches[0].players.push(mkApp("top", "D", 90, { progressiveBallCarriesCount: 10, accurateOppositionHalfPasses: 20, totalProgression: 10, bestBallCarryProgression: 9 }));
  const samples = buildSamples(matches, new Map());
  const scores = evaluateCharacteristic(def, samples, Array.from(samples.keys()), 1, 1);
  const top = scores.get("top");
  assert.ok(top.index >= 95);
  // tied players should have same index (middle percentile)
  const p1 = scores.get("p1");
  const p2 = scores.get("p2");
  assert.equal(p1.index, p2.index);
  assert.ok(p1.index > 0 && p1.index < 100);
});

test("comparison is restricted to same position group", () => {
  const def = CHARACTERISTIC_BY_ID.get("gk-defensor-finalizacoes");
  const matches = [mkMatch("m1", 1, [
    mkApp("gk1", "G", 90, { goalsPrevented: 1, savedShotsFromInsideTheBox: 2, saves: 3 }),
  ])];
  for (let i = 2; i <= 20; i++) matches[0].players.push(mkApp("gk"+i, "G", 90, { goalsPrevented: 0, savedShotsFromInsideTheBox: 1, saves: 2 }));
  // add outfielders with big numbers that must not affect GK
  for (let i = 1; i <= 20; i++) matches[0].players.push(mkApp("d"+i, "D", 90, { goalsPrevented: 99, savedShotsFromInsideTheBox: 99, saves: 99 }));
  const samples = buildSamples(matches, new Map());
  const scores = evaluateCharacteristic(def, samples, Array.from(samples.keys()), 1, 1);
  assert.ok(scores.has("gk1"));
  // defender should be unavailable due to position
  const d1 = scores.get("d1");
  assert.equal(d1.status, "unavailable");
  assert.match(d1.reasons.join(" "), /Posição incompatível/);
});

test("group smaller than 20 is unavailable", () => {
  const def = CHARACTERISTIC_BY_ID.get("mid-recuperador");
  const matches = [mkMatch("m1", 1, [])];
  for (let i = 1; i <= 10; i++) matches[0].players.push(mkApp("p"+i, "M", 90, { wonTackle: i, interceptionWon: 1, ballRecovery: 1, duelWon: 2, duelLost: 1 }));
  const samples = buildSamples(matches, new Map());
  const scores = evaluateCharacteristic(def, samples, Array.from(samples.keys()), 1, 1);
  const s = scores.get("p1");
  assert.equal(s.index, null);
  assert.equal(s.status, "unavailable");
  assert.match(s.reasons.join(" "), /Grupo comparável insuficiente/);
});

test("characteristicsForPosition groups/options behave as expected", () => {
  const all = characteristicsForPosition("all");
  assert.ok(all.length >= 10);
  assert.ok(all.some(c => c.position === "D"));
  assert.ok(all.some(c => c.position === "M"));
  assert.ok(all.some(c => c.position === "F"));
  assert.ok(all.some(c => c.position === "G"));
  const defs = characteristicsForPosition("D");
  assert.ok(defs.length >= 1);
  assert.ok(defs.every(c => c.position === "D"));
  const gks = characteristicsForPosition("G");
  assert.ok(gks.every(c => c.position === "G"));
  assert.ok(!gks.some(c => c.position === "M"));
});

test("invalid characteristic for changed position can be detected", () => {
  const def = CHARACTERISTIC_BY_ID.get("mid-criador");
  assert.equal(def.position, "M");
  const defsForD = characteristicsForPosition("D").map(c => c.id);
  assert.equal(defsForD.includes("mid-criador"), false);
});
