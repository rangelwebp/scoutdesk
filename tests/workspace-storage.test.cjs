const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const { gzipSync, gunzipSync } = require("node:zlib");
const ts = require("typescript");

const ROOT = path.join(__dirname, "..");
const USER = "11111111-2222-3333-4444-555555555555";

function loadTs(relPath, overrides = {}) {
  const sourcePath = path.join(ROOT, relPath);
  const compiled = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const loaded = new Module(sourcePath, module);
  loaded.filename = sourcePath;
  loaded.paths = Module._nodeModulePaths(path.dirname(sourcePath));
  loaded.require = (id) => overrides[id] || require(id);
  loaded._compile(compiled, sourcePath);
  return loaded.exports;
}

const partitions = loadTs("lib/partitions.ts");
const types = loadTs("lib/types.ts");

function makeStore(options = {}) {
  const objects = new Map();
  const uploads = [];
  const admin = {
    storage: {
      getBucket: async () => ({ data: { id: "workspaces" }, error: null }),
      createBucket: async () => ({ data: { id: "workspaces" }, error: null }),
      from: () => ({
        upload: async (p, body, opts) => {
          const bytes = Buffer.from(body);
          if (options.maxBytes && bytes.length > options.maxBytes) {
            return { data: null, error: { message: "The object exceeded the maximum allowed size" } };
          }
          uploads.push({ path: p, bytes: bytes.length });
          objects.set(p, { bytes, contentType: opts?.contentType });
          return { data: { path: p }, error: null };
        },
        download: async (p) => {
          const obj = objects.get(p);
          if (!obj) return { data: null, error: { message: "not found" } };
          return { data: new Blob([obj.bytes]), error: null };
        },
        list: async (prefix) => {
          const base = prefix.endsWith("/") ? prefix : `${prefix}/`;
          const names = new Set();
          for (const p of objects.keys()) {
            if (p.startsWith(base)) {
              const rest = p.slice(base.length);
              if (rest && !rest.includes("/")) names.add(rest);
            }
          }
          return { data: Array.from(names).map((name) => ({ name })), error: null };
        },
        remove: async (paths) => {
          for (const p of paths) objects.delete(p);
          return { data: [], error: null };
        },
      }),
    },
  };
  const supabase = {
    auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  };
  const actions = loadTs("app/actions/workspace.ts", {
    "@/lib/supabase/server": { createClient: async () => supabase },
    "@/lib/supabase/admin": { createAdminClient: () => admin },
    "@/lib/partitions": partitions,
    "@/lib/types": types,
  });
  const text = (p) => {
    const obj = objects.get(p);
    if (!obj) return null;
    const isGzip = obj.bytes[0] === 0x1f && obj.bytes[1] === 0x8b;
    return isGzip ? gunzipSync(obj.bytes).toString("utf8") : obj.bytes.toString("utf8");
  };
  return { actions, objects, uploads, text };
}

function makeMatch(id, round) {
  return {
    id,
    leagueId: "sofa:17101",
    seasonId: "sofa:17101:season:98660",
    round,
    homeTeamId: "11",
    awayTeamId: "12",
    players: [{ playerId: "1001", teamId: "11", side: "home", starter: true, stats: { goals: id === "m1" ? 0 : undefined } }],
    incidents: [],
    teamStats: [],
  };
}

function legacyState(rounds) {
  return {
    ...types.emptyState(),
    leagues: [{ id: "sofa:17101", name: "Liga 3", country: "Portugal", countryCode: "PT", level: null, createdAt: "2026-01-01" }],
    seasons: [{ id: "sofa:17101:season:98660", leagueId: "sofa:17101", name: "2026/27", createdAt: "2026-01-01" }],
    players: [{ id: "1001", name: "Lucas Boye", slug: "lucas-boye", sofascoreId: "814385", manual: true }],
    matches: rounds.map((r, i) => makeMatch(`m${i + 1}`, r)),
  };
}

function gzipBase64(value) {
  return gzipSync(Buffer.from(JSON.stringify(value), "utf8")).toString("base64");
}

test("migra state.json v1 para meta.json + blocos gzipados, mantendo o v1 como backup", async () => {
  const store = makeStore();
  const state = legacyState([1, 3, 6, 10, null]);
  store.objects.set(`${USER}/state.json`, { bytes: Buffer.from(JSON.stringify(state)), contentType: "application/json" });

  const loaded = await store.actions.getWorkspaceState();
  assert.equal(loaded.version, 1);
  assert.equal(loaded.matches.length, 5);
  assert.equal(loaded.players[0].manual, true);
  assert.equal(loaded.matches[0].players[0].stats.goals, 0);
  assert.equal(loaded.matches[1].players[0].stats.goals, undefined);

  const meta = JSON.parse(store.text(`${USER}/meta.json`));
  assert.equal(meta.version, 2);
  assert.equal(meta.blocks.length, 3);
  assert.deepEqual(meta.blocks.map((b) => b.path), [
    "matches/sofa_17101/sofa_17101_season_98660/r01-r05.json.gz",
    "matches/sofa_17101/sofa_17101_season_98660/r06-r10.json.gz",
    "matches/sofa_17101/sofa_17101_season_98660/sem-rodada.json.gz",
  ]);
  for (const ref of meta.blocks) {
    const obj = store.objects.get(`${USER}/${ref.path}`);
    assert.equal(obj.contentType, "application/gzip");
    assert.equal(obj.bytes[0], 0x1f);
    assert.equal(obj.bytes[1], 0x8b);
    assert.deepEqual(JSON.parse(store.text(`${USER}/${ref.path}`)).matches.map((m) => m.id).length > 0, true);
  }
  assert.equal(store.objects.has(`${USER}/state.json`), true, "v1 permanece como backup");
});

test("save incremental grava só blocos alterados e não repete partidas", async () => {
  const store = makeStore();
  const initial = legacyState([1, 2, 6, 7, null]);
  store.objects.set(`${USER}/state.json`, { bytes: Buffer.from(JSON.stringify(initial)), contentType: "application/json" });
  await store.actions.getWorkspaceState(); // migra

  store.uploads.length = 0;
  const updated = legacyState([1, 2, 6, 7, null, 3]); // rodada 3 entra no r01-r05
  const res = await store.actions.putWorkspaceStateGzip({ gzip: gzipBase64(updated) });
  assert.equal(res.ok, true);
  assert.deepEqual(store.uploads.map((u) => u.path), [
    `${USER}/matches/sofa_17101/sofa_17101_season_98660/r01-r05.json.gz`,
    `${USER}/meta.json`,
  ]);

  const reloaded = await store.actions.getWorkspaceState();
  assert.equal(reloaded.matches.length, 6);
  assert.equal(new Set(reloaded.matches.map((m) => m.id)).size, 6);
});

test("comprime arquivos originais em raw/ e converte legados sem alterar o JSON", async () => {
  const store = makeStore();
  const raw = { format: "sofascore-raw-round-export", metadata: { round: 1 }, matches: [] };
  const manifest = [{ id: "raw1", filename: "rodada-1.json", importedAt: "2026-01-01" }];
  store.objects.set(`${USER}/raw/manifest.json`, { bytes: Buffer.from(JSON.stringify(manifest)), contentType: "application/json" });
  store.objects.set(`${USER}/raw/raw1.json`, { bytes: Buffer.from(JSON.stringify(raw)), contentType: "application/json" });

  const loaded = await store.actions.getRawImports();
  assert.equal(loaded.length, 1);
  assert.deepEqual(loaded[0].data, raw);
  assert.equal(store.objects.has(`${USER}/raw/raw1.json.gz`), true);
  assert.equal(store.objects.has(`${USER}/raw/raw1.json`), false);
  assert.deepEqual(JSON.parse(store.text(`${USER}/raw/raw1.json.gz`)), raw);

  const second = { format: "sofascore-raw-round-export", metadata: { round: 2 }, matches: [] };
  const res = await store.actions.putRawImportsGzip({
    gzip: gzipBase64([{ id: "raw2", filename: "rodada-2.json", importedAt: "2026-01-02", data: second }]),
  });
  assert.equal(res.ok, true);
  assert.equal(store.objects.get(`${USER}/raw/raw2.json.gz`).contentType, "application/gzip");
  assert.deepEqual(JSON.parse(store.text(`${USER}/raw/raw2.json.gz`)), second);
  assert.deepEqual((await store.actions.listRawImportIds()).sort(), ["raw1", "raw2"]);
});

test("blocos pequenos continuam salvando mesmo com limite baixo por objeto", async () => {
  // Limite de 100 KB por objeto: um state.json único de várias rodadas falharia.
  const store = makeStore({ maxBytes: 100_000 });
  const rounds = Array.from({ length: 30 }, (_, i) => i + 1);
  const state = legacyState(rounds);
  store.objects.set(`${USER}/state.json`, { bytes: Buffer.from(JSON.stringify(state)), contentType: "application/json" });

  const loaded = await store.actions.getWorkspaceState();
  assert.equal(loaded.matches.length, 30);
  const meta = JSON.parse(store.text(`${USER}/meta.json`));
  assert.equal(meta.blocks.length, 6); // r01-r05 ... r26-r30
  const biggest = Math.max(...Array.from(store.objects.values()).map((o) => o.bytes.length));
  assert.ok(biggest <= 100_000, `maior objeto ${biggest} bytes deve ficar abaixo do limite`);
});
