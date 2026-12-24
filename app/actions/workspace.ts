"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  isValidMeta,
  metaFromState,
  partitionMatches,
  staleBlockPaths,
  stateFromParts,
  type BlockRef,
  type WorkspaceMeta,
} from "@/lib/partitions";
import { emptyState, type Match, type ScoutState } from "@/lib/types";

const BUCKET = "workspaces";
const TABLE = "workspaces";
const STATE_PATH_SUFFIX = "/state.json"; // v1 legado (mantido como backup na migração)
const META_PATH_SUFFIX = "/meta.json"; // v2 (gravado por último como commit)
const RAW_PREFIX_SUFFIX = "/raw";

type RawImport = { id: string; filename: string; importedAt: string; data: unknown };
type GzipPayload = { gzip?: string; json?: string };
type UploadTarget = "state" | "raw";
type Encoding = "gzip" | "json";
type AdminClient = ReturnType<typeof createAdminClient>;

function objectPath(userId: string, relative: string) {
  return `${userId}/${relative}`;
}

function statePath(userId: string) {
  return `${userId}${STATE_PATH_SUFFIX}`;
}

function metaPath(userId: string) {
  return `${userId}${META_PATH_SUFFIX}`;
}

function rawPrefix(userId: string) {
  return `${userId}${RAW_PREFIX_SUFFIX}`;
}

function rawObjectPath(userId: string, rawId: string) {
  return `${rawPrefix(userId)}/${rawId}.json.gz`;
}

function rawLegacyObjectPath(userId: string, rawId: string) {
  return `${rawPrefix(userId)}/${rawId}.json`;
}

function rawManifestPath(userId: string) {
  return `${rawPrefix(userId)}/manifest.json`;
}

function uploadDir(userId: string, uploadId: string) {
  return `${userId}/uploads/${uploadId}`;
}

function isValidState(v: unknown): v is { version: 1 } {
  return !!v && typeof v === "object"
    && (v as any).version === 1
    && Array.isArray((v as any).matches);
}

function decodePayload(payload: GzipPayload): unknown {
  if (typeof payload?.gzip === "string" && payload.gzip) {
    return JSON.parse(gunzipSync(Buffer.from(payload.gzip, "base64")).toString("utf8"));
  }
  if (typeof payload?.json === "string" && payload.json) return JSON.parse(payload.json);
  throw new Error("Payload inválido.");
}

function isGzip(bytes: Uint8Array) {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

function gzipBase64(value: unknown): string {
  return gzipSync(Buffer.from(JSON.stringify(value), "utf8")).toString("base64");
}

function sha256(text: string) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function normalizeError(e: unknown): string {
  if (e && typeof e === "object") {
    const x = e as any;
    return x.message || x.error_description || x.details || x.code || String(e);
  }
  return String(e);
}

function assertUploadId(uploadId: string) {
  if (!/^[a-zA-Z0-9-]{1,80}$/.test(uploadId)) throw new Error("ID de upload inválido.");
}

async function currentUserId() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Sessão expirada. Entre novamente para salvar.");
  return user.id;
}

async function ensureBucket() {
  const admin = createAdminClient();
  const { data } = await admin.storage.getBucket(BUCKET);
  if (data) return;
  const { error } = await admin.storage.createBucket(BUCKET, { public: false });
  if (error && !/already exists/i.test(error.message)) {
    throw new Error(`Não foi possível preparar o armazenamento: ${error.message}`);
  }
}

async function downloadText(admin: AdminClient, path: string): Promise<string | null> {
  const dl = await admin.storage.from(BUCKET).download(path);
  if (dl.error || !dl.data) return null;
  const bytes = new Uint8Array(await dl.data.arrayBuffer());
  return isGzip(bytes) ? gunzipSync(bytes).toString("utf8") : new TextDecoder().decode(bytes);
}

async function uploadGzipObject(admin: AdminClient, path: string, text: string) {
  const body = gzipSync(Buffer.from(text, "utf8"));
  const upload = await admin.storage.from(BUCKET).upload(path, body, {
    upsert: true,
    contentType: "application/gzip",
    cacheControl: "0",
  });
  if (upload.error) {
    const sizeMb = (body.byteLength / (1024 * 1024)).toFixed(2);
    throw new Error(`Falha ao salvar ${path} (${sizeMb} MB): ${upload.error.message}. Verifique o limite por objeto do bucket "workspaces" no Supabase Storage.`);
  }
}

// Garante que nenhum payload bruto entre nos blocos normalizados (ficam em raw/).
function sanitizeState(state: ScoutState): ScoutState {
  return {
    version: 1,
    leagues: state.leagues,
    seasons: state.seasons,
    clubs: state.clubs,
    players: state.players,
    matches: state.matches.map((m) => ({
      ...m,
      rawEvent: undefined,
      rawDetails: undefined,
      players: m.players.map((a) => ({ ...a, raw: undefined })),
      incidents: m.incidents.map((i) => ({ ...i, raw: undefined })),
    })),
    matchSets: state.matchSets,
    savedSelections: state.savedSelections,
    importLogs: state.importLogs,
    rawImports: [],
  };
}

async function readMeta(admin: AdminClient, userId: string): Promise<WorkspaceMeta | null> {
  const text = await downloadText(admin, metaPath(userId));
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return isValidMeta(parsed) ? parsed : null;
  } catch (e) {
    console.error("[workspace.meta]", normalizeError(e));
    return null;
  }
}

async function assembleFromMeta(admin: AdminClient, userId: string, meta: WorkspaceMeta): Promise<ScoutState> {
  const blocks = new Map<string, Match[]>();
  const queue = meta.blocks.slice();
  const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
    while (queue.length) {
      const ref = queue.shift();
      if (!ref) break;
      const text = await downloadText(admin, objectPath(userId, ref.path));
      if (text == null) throw new Error(`Falta o bloco de partidas ${ref.path}.`);
      let list: unknown;
      try {
        const parsed = JSON.parse(text);
        list = Array.isArray(parsed) ? parsed : (parsed as any)?.matches;
      } catch {
        throw new Error(`Bloco de partidas ilegível: ${ref.path}.`);
      }
      if (!Array.isArray(list)) throw new Error(`Bloco de partidas inválido: ${ref.path}.`);
      if (ref.hash && sha256(text) !== ref.hash) {
        console.error(`[workspace.blocks] hash divergente em ${ref.path}`);
      }
      blocks.set(ref.path, list as Match[]);
    }
  });
  await Promise.all(workers);
  return stateFromParts(meta, blocks);
}

async function cleanupOrphanBlocks(admin: AdminClient, userId: string, keep: Set<string>) {
  const dirs = new Set<string>();
  for (const p of keep) {
    const parts = p.split("/");
    if (parts.length >= 3) dirs.add(parts.slice(0, -1).join("/"));
  }
  let checks = 0;
  for (const dir of dirs) {
    if (++checks > 40) break;
    const listed = await admin.storage.from(BUCKET).list(objectPath(userId, dir), { limit: 1000 });
    if (listed.error) continue;
    const stale = (listed.data || [])
      .map((o) => o.name)
      .filter((name) => name && !keep.has(`${dir}/${name}`))
      .map((name) => objectPath(userId, `${dir}/${name}`));
    if (stale.length) await admin.storage.from(BUCKET).remove(stale);
  }
}

// Escrita incremental: only blocos cujo conteúdo mudou + meta.json por último
// como marca de commit. Nunca reescreve rodadas antigas ao importar uma nova.
async function writePartitionedState(userId: string, incoming: ScoutState) {
  const state = sanitizeState(incoming);
  const admin = createAdminClient();
  const previousMeta = await readMeta(admin, userId);
  const previousHashes = new Map((previousMeta?.blocks || []).map((b) => [b.path, b.hash]));

  const groups = partitionMatches(state.matches);
  const blocks: BlockRef[] = [];
  for (const [relativePath, matches] of groups) {
    const text = JSON.stringify({ matches });
    const hash = sha256(text);
    if (previousHashes.get(relativePath) !== hash) {
      await uploadGzipObject(admin, objectPath(userId, relativePath), text);
    }
    blocks.push({ path: relativePath, hash });
  }

  // meta.json por último: se qualquer bloco falhar, o meta anterior permanece íntegro.
  await uploadGzipObject(admin, metaPath(userId), JSON.stringify(metaFromState(state, blocks)));

  const stale = staleBlockPaths(blocks.map((b) => b.path), previousHashes.keys());
  if (stale.length) {
    await admin.storage.from(BUCKET).remove(stale.map((p) => objectPath(userId, p)));
  }
}

async function readLegacyV1State(admin: AdminClient, userId: string): Promise<ScoutState | null> {
  const text = await downloadText(admin, statePath(userId));
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    if (!isValidState(parsed)) return null;
    return sanitizeState({ ...emptyState(), ...(parsed as any) });
  } catch {
    return null;
  }
}

async function storeRawImports(userId: string, rawImports: RawImport[]) {
  const admin = createAdminClient();
  const manifestText = await downloadText(admin, rawManifestPath(userId));
  let previousManifest: Omit<RawImport, "data">[] = [];
  try {
    previousManifest = manifestText ? JSON.parse(manifestText) : [];
  } catch {
    previousManifest = [];
  }
  const previousList = Array.isArray(previousManifest) ? previousManifest : [];
  const known = new Set(previousList.map((m) => m.id));
  const byId = new Map(previousList.map((m) => [m.id, m]));

  let changed = false;
  for (const raw of rawImports) {
    if (!raw?.id) continue;
    if (!known.has(raw.id)) {
      await uploadGzipObject(admin, rawObjectPath(userId, raw.id), JSON.stringify(raw.data));
      changed = true;
    }
    byId.set(raw.id, { id: raw.id, filename: raw.filename, importedAt: raw.importedAt });
  }

  const manifest = Array.from(byId.values());
  if (!changed && manifest.length === previousList.length) return;

  await uploadGzipObject(admin, rawManifestPath(userId), JSON.stringify(manifest));

  const listed = await admin.storage.from(BUCKET).list(rawPrefix(userId), { limit: 1000 });
  if (!listed.error) {
    const keep = new Set(manifest.map((m) => `${m.id}.json.gz`));
    const keepLegacy = new Set(manifest.map((m) => `${m.id}.json`));
    const stale = (listed.data || [])
      .map((o) => o.name)
      .filter((name) => name && name !== "manifest.json" && !keep.has(name) && !keepLegacy.has(name))
      .map((name) => `${rawPrefix(userId)}/${name}`);
    if (stale.length) await admin.storage.from(BUCKET).remove(stale);
  }
}

export async function getWorkspaceState() {
  const userId = await currentUserId();
  const admin = createAdminClient();

  let meta: WorkspaceMeta | null = null;
  try {
    await ensureBucket();
    meta = await readMeta(admin, userId);
  } catch (e) {
    console.error("[workspace.load] storage:", normalizeError(e));
  }

  if (meta) {
    const state = await assembleFromMeta(admin, userId, meta);
    cleanupOrphanBlocks(admin, userId, new Set(meta.blocks.map((b) => b.path))).catch((e) =>
      console.error("[workspace.cleanup]", normalizeError(e)),
    );
    return state;
  }

  // Migração automática v1 → v2: converte state.json em meta.json + blocos e
  // mantém o state.json original como backup até o usuário confirmar.
  try {
    const legacy = await readLegacyV1State(admin, userId);
    if (legacy) {
      await writePartitionedState(userId, legacy);
      return legacy;
    }
  } catch (e) {
    console.error("[workspace.migrate]", normalizeError(e));
  }

  const supabase = await createClient();
  const { data, error } = await supabase.from(TABLE).select("state").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return isValidState(data?.state) ? sanitizeState({ ...emptyState(), ...(data.state as any) }) : null;
}

export async function listRawImportIds(): Promise<string[]> {
  const userId = await currentUserId();
  const admin = createAdminClient();
  try {
    await ensureBucket();
    const text = await downloadText(admin, rawManifestPath(userId));
    if (!text) return [];
    const manifest = JSON.parse(text);
    if (!Array.isArray(manifest)) return [];
    return manifest.map((m: any) => m?.id).filter((id: unknown): id is string => typeof id === "string");
  } catch (e) {
    console.error("[workspace.raw.list]", normalizeError(e));
    return [];
  }
}

export async function getRawImports(): Promise<RawImport[]> {
  const userId = await currentUserId();
  const admin = createAdminClient();
  try {
    await ensureBucket();
    const text = await downloadText(admin, rawManifestPath(userId));
    if (!text) return [];
    const manifest = JSON.parse(text) as Omit<RawImport, "data">[];
    if (!Array.isArray(manifest)) return [];

    const result: RawImport[] = [];
    for (const item of manifest) {
      if (!item?.id) continue;
      let rawText = await downloadText(admin, rawObjectPath(userId, item.id));
      const isLegacy = rawText == null;
      if (isLegacy) rawText = await downloadText(admin, rawLegacyObjectPath(userId, item.id));
      if (rawText == null) continue;
      try {
        result.push({
          id: item.id,
          filename: item.filename || item.id,
          importedAt: item.importedAt || "",
          data: JSON.parse(rawText),
        });
        // Comprime também os arquivos brutos já armazenados antes da v2.
        if (isLegacy) {
          await uploadGzipObject(admin, rawObjectPath(userId, item.id), rawText);
          await admin.storage.from(BUCKET).remove([rawLegacyObjectPath(userId, item.id)]);
        }
      } catch {
        // Arquivo corrompido não impede o carregamento dos demais.
      }
    }
    return result;
  } catch (e) {
    console.error("[workspace.raw.load]", normalizeError(e));
    return [];
  }
}

export async function putWorkspaceStateGzip(payload: GzipPayload) {
  try {
    const state = decodePayload(payload);
    if (!isValidState(state)) return { ok: false as const, error: "Estado inválido." };
    const userId = await currentUserId();
    await ensureBucket();
    await writePartitionedState(userId, state as ScoutState);
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: normalizeError(e) || "Falha ao salvar estado." };
  }
}

export async function putRawImportsGzip(payload: GzipPayload) {
  try {
    const rawImports = decodePayload(payload);
    if (!Array.isArray(rawImports)) return { ok: false as const, error: "Lista de arquivos inválida." };
    const userId = await currentUserId();
    await ensureBucket();
    await storeRawImports(userId, rawImports as RawImport[]);
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: normalizeError(e) || "Falha ao salvar arquivos originais." };
  }
}

export async function putGzipChunk(uploadId: string, index: number, total: number, chunk: string) {
  try {
    assertUploadId(uploadId);
    if (!Number.isInteger(index) || !Number.isInteger(total) || index < 0 || total < 1 || index >= total) {
      return { ok: false as const, error: "Parte inválida." };
    }
    if (typeof chunk !== "string" || chunk.length > 4_000_000) return { ok: false as const, error: "Parte muito grande." };
    const userId = await currentUserId();
    await ensureBucket();
    const admin = createAdminClient();
    const res = await admin.storage.from(BUCKET).upload(`${uploadDir(userId, uploadId)}/${index}.txt`, chunk, {
      upsert: true,
      contentType: "text/plain",
      cacheControl: "0",
    });
    if (res.error) return { ok: false as const, error: `Falha ao enviar parte ${index + 1}: ${res.error.message}` };
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: normalizeError(e) || "Falha ao enviar parte do upload." };
  }
}

export async function finalizeGzipUpload(uploadId: string, target: UploadTarget, total: number, encoding: Encoding) {
  try {
    assertUploadId(uploadId);
    if (!Number.isInteger(total) || total < 1 || total > 500) return { ok: false as const, error: "Quantidade de partes inválida." };
    if (target !== "state" && target !== "raw") return { ok: false as const, error: "Destino inválido." };
    if (encoding !== "gzip" && encoding !== "json") return { ok: false as const, error: "Codificação inválida." };
    const userId = await currentUserId();
    await ensureBucket();
    const admin = createAdminClient();

    const parts: string[] = [];
    for (let i = 0; i < total; i++) {
      const dl = await admin.storage.from(BUCKET).download(`${uploadDir(userId, uploadId)}/${i}.txt`);
      if (dl.error || !dl.data) return { ok: false as const, error: `Falta a parte ${i + 1} do upload.` };
      parts.push(await dl.data.text());
    }

    const combined = parts.join("");
    const value = encoding === "gzip"
      ? JSON.parse(gunzipSync(Buffer.from(combined, "base64")).toString("utf8"))
      : JSON.parse(combined);

    if (target === "state") {
      if (!isValidState(value)) return { ok: false as const, error: "Estado inválido." };
      await writePartitionedState(userId, value as ScoutState);
    } else {
      if (!Array.isArray(value)) return { ok: false as const, error: "Lista de arquivos inválida." };
      await storeRawImports(userId, value as RawImport[]);
    }

    const paths = Array.from({ length: total }, (_, i) => `${uploadDir(userId, uploadId)}/${i}.txt`);
    await admin.storage.from(BUCKET).remove(paths);
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: normalizeError(e) || "Falha ao finalizar upload." };
  }
}

// Mantido para compatibilidade com chamadas antigas (sem compressão).
export async function putWorkspaceState(state: unknown, rawImports?: RawImport[]) {
  if (!isValidState(state)) throw new Error("Estado inválido.");
  const userId = await currentUserId();
  await ensureBucket();
  await writePartitionedState(userId, state as ScoutState);
  if (rawImports?.length) await storeRawImports(userId, rawImports);
  return { ok: true as const };
}
