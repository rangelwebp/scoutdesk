"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { gunzipSync } from "node:zlib";

const BUCKET = "workspaces";
const TABLE = "workspaces";
const STATE_PATH_SUFFIX = "/state.json";
const RAW_PREFIX_SUFFIX = "/raw";

type RawImport = { id: string; filename: string; importedAt: string; data: unknown };
type GzipPayload = { gzip?: string; json?: string };
type UploadTarget = "state" | "raw";
type Encoding = "gzip" | "json";

function statePath(userId: string) {
  return `${userId}${STATE_PATH_SUFFIX}`;
}

function rawPrefix(userId: string) {
  return `${userId}${RAW_PREFIX_SUFFIX}`;
}

function rawObjectPath(userId: string, rawId: string) {
  return `${rawPrefix(userId)}/${rawId}.json`;
}

function rawManifestPath(userId: string) {
  return `${rawPrefix(userId)}/manifest.json`;
}

function uploadDir(userId: string, uploadId: string) {
  return `${userId}/uploads/${uploadId}`;
}

function isValidState(v: unknown): v is { version: 1 } {
  return !!v && typeof v === "object" && (v as any).version === 1;
}

function decodePayload(payload: GzipPayload): unknown {
  if (typeof payload?.gzip === "string" && payload.gzip) {
    return JSON.parse(gunzipSync(Buffer.from(payload.gzip, "base64")).toString("utf8"));
  }
  if (typeof payload?.json === "string" && payload.json) return JSON.parse(payload.json);
  throw new Error("Payload inválido.");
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

async function writeState(userId: string, state: unknown) {
  const admin = createAdminClient();
  const upload = await admin.storage.from(BUCKET).upload(statePath(userId), JSON.stringify(state), {
    upsert: true,
    contentType: "application/json",
    cacheControl: "0",
  });
  if (upload.error) throw new Error(`Falha ao salvar workspace: ${upload.error.message}`);
}

async function storeRawImports(userId: string, rawImports: RawImport[]) {
  const admin = createAdminClient();
  const previous = await admin.storage.from(BUCKET).download(rawManifestPath(userId));
  let previousManifest: Omit<RawImport, "data">[] = [];
  try {
    previousManifest = previous.data ? JSON.parse(await previous.data.text()) : [];
  } catch {
    previousManifest = [];
  }
  const known = new Set((Array.isArray(previousManifest) ? previousManifest : []).map((m) => m.id));

  const manifest: Omit<RawImport, "data">[] = [];
  let changed = !Array.isArray(previousManifest) || previousManifest.length !== rawImports.length;
  for (const raw of rawImports) {
    if (!raw?.id) continue;
    if (!known.has(raw.id)) {
      const res = await admin.storage.from(BUCKET).upload(rawObjectPath(userId, raw.id), JSON.stringify(raw.data), {
        upsert: true,
        contentType: "application/json",
        cacheControl: "0",
      });
      if (res.error) throw new Error(`Falha ao salvar arquivo original ${raw.filename}: ${res.error.message}`);
      changed = true;
    }
    manifest.push({ id: raw.id, filename: raw.filename, importedAt: raw.importedAt });
  }

  if (!changed) return;

  const manifestUpload = await admin.storage.from(BUCKET).upload(rawManifestPath(userId), JSON.stringify(manifest), {
    upsert: true,
    contentType: "application/json",
    cacheControl: "0",
  });
  if (manifestUpload.error) throw new Error(`Falha ao salvar índice de arquivos: ${manifestUpload.error.message}`);

  const listed = await admin.storage.from(BUCKET).list(rawPrefix(userId), { limit: 1000 });
  if (!listed.error) {
    const keep = new Set(manifest.map((m) => `${m.id}.json`));
    const stale = (listed.data || [])
      .map((o) => o.name)
      .filter((name) => name && name !== "manifest.json" && !keep.has(name))
      .map((name) => `${rawPrefix(userId)}/${name}`);
    if (stale.length) await admin.storage.from(BUCKET).remove(stale);
  }
}

export async function getWorkspaceState() {
  const userId = await currentUserId();
  const admin = createAdminClient();

  try {
    await ensureBucket();
    const dl = await admin.storage.from(BUCKET).download(statePath(userId));
    if (!dl.error && dl.data) {
      const parsed = JSON.parse(await dl.data.text());
      if (isValidState(parsed)) return parsed;
    }
  } catch (e) {
    console.error("[workspace.load] storage:", normalizeError(e));
  }

  const supabase = await createClient();
  const { data, error } = await supabase.from(TABLE).select("state").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return isValidState(data?.state) ? data.state : null;
}

export async function listRawImportIds(): Promise<string[]> {
  const userId = await currentUserId();
  const admin = createAdminClient();
  try {
    await ensureBucket();
    const dl = await admin.storage.from(BUCKET).download(rawManifestPath(userId));
    if (dl.error || !dl.data) return [];
    const manifest = JSON.parse(await dl.data.text());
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
    const dl = await admin.storage.from(BUCKET).download(rawManifestPath(userId));
    if (dl.error || !dl.data) return [];
    const manifest = JSON.parse(await dl.data.text()) as Omit<RawImport, "data">[];
    if (!Array.isArray(manifest)) return [];

    const result: RawImport[] = [];
    for (const item of manifest) {
      if (!item?.id) continue;
      const raw = await admin.storage.from(BUCKET).download(rawObjectPath(userId, item.id));
      if (raw.error || !raw.data) continue;
      try {
        result.push({ id: item.id, filename: item.filename || item.id, importedAt: item.importedAt || "", data: JSON.parse(await raw.data.text()) });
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
  const state = decodePayload(payload);
  if (!isValidState(state)) throw new Error("Estado inválido.");
  const userId = await currentUserId();
  await ensureBucket();
  await writeState(userId, state);
  return { ok: true as const };
}

export async function putRawImportsGzip(payload: GzipPayload) {
  const rawImports = decodePayload(payload);
  if (!Array.isArray(rawImports)) throw new Error("Lista de arquivos inválida.");
  const userId = await currentUserId();
  await ensureBucket();
  await storeRawImports(userId, rawImports as RawImport[]);
  return { ok: true as const };
}

export async function putGzipChunk(uploadId: string, index: number, total: number, chunk: string) {
  assertUploadId(uploadId);
  if (!Number.isInteger(index) || !Number.isInteger(total) || index < 0 || total < 1 || index >= total) {
    throw new Error("Parte inválida.");
  }
  if (typeof chunk !== "string" || chunk.length > 4_000_000) throw new Error("Parte muito grande.");
  const userId = await currentUserId();
  await ensureBucket();
  const admin = createAdminClient();
  const res = await admin.storage.from(BUCKET).upload(`${uploadDir(userId, uploadId)}/${index}.txt`, chunk, {
    upsert: true,
    contentType: "text/plain",
    cacheControl: "0",
  });
  if (res.error) throw new Error(`Falha ao enviar parte ${index + 1}: ${res.error.message}`);
  return { ok: true as const };
}

export async function finalizeGzipUpload(uploadId: string, target: UploadTarget, total: number, encoding: Encoding) {
  assertUploadId(uploadId);
  if (!Number.isInteger(total) || total < 1 || total > 500) throw new Error("Quantidade de partes inválida.");
  if (target !== "state" && target !== "raw") throw new Error("Destino inválido.");
  if (encoding !== "gzip" && encoding !== "json") throw new Error("Codificação inválida.");
  const userId = await currentUserId();
  await ensureBucket();
  const admin = createAdminClient();

  const parts: string[] = [];
  for (let i = 0; i < total; i++) {
    const dl = await admin.storage.from(BUCKET).download(`${uploadDir(userId, uploadId)}/${i}.txt`);
    if (dl.error || !dl.data) throw new Error(`Falta a parte ${i + 1} do upload.`);
    parts.push(await dl.data.text());
  }

  const combined = parts.join("");
  const value = encoding === "gzip"
    ? JSON.parse(gunzipSync(Buffer.from(combined, "base64")).toString("utf8"))
    : JSON.parse(combined);

  if (target === "state") {
    if (!isValidState(value)) throw new Error("Estado inválido.");
    await writeState(userId, value);
  } else {
    if (!Array.isArray(value)) throw new Error("Lista de arquivos inválida.");
    await storeRawImports(userId, value as RawImport[]);
  }

  const paths = Array.from({ length: total }, (_, i) => `${uploadDir(userId, uploadId)}/${i}.txt`);
  await admin.storage.from(BUCKET).remove(paths);
  return { ok: true as const };
}

// Mantido para compatibilidade com chamadas antigas (sem compressão).
export async function putWorkspaceState(state: unknown, rawImports?: RawImport[]) {
  if (!isValidState(state)) throw new Error("Estado inválido.");
  const userId = await currentUserId();
  await ensureBucket();
  await writeState(userId, state);
  if (rawImports?.length) await storeRawImports(userId, rawImports);
  return { ok: true as const };
}
