"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

const BUCKET = "workspaces";
const TABLE = "workspaces";
const STATE_PATH_SUFFIX = "/state.json";
const RAW_PREFIX_SUFFIX = "/raw";

type RawImport = { id: string; filename: string; importedAt: string; data: unknown };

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

function isValidState(v: unknown): v is { version: 1 } {
  return !!v && typeof v === "object" && (v as any).version === 1;
}

function normalizeError(e: unknown): string {
  if (e && typeof e === "object") {
    const x = e as any;
    return x.message || x.error_description || x.details || x.code || String(e);
  }
  return String(e);
}

async function currentUserId() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Não autenticado.");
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

  // Fallback para bases gravadas antes do Storage.
  const supabase = await createClient();
  const { data, error } = await supabase.from(TABLE).select("state").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return isValidState(data?.state) ? data.state : null;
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

export async function putWorkspaceState(state: unknown, rawImports?: RawImport[]) {
  if (!isValidState(state)) throw new Error("Estado inválido.");
  const userId = await currentUserId();
  await ensureBucket();
  const admin = createAdminClient();

  const upload = await admin.storage.from(BUCKET).upload(statePath(userId), JSON.stringify(state), {
    upsert: true,
    contentType: "application/json",
    cacheControl: "0",
  });

  if (upload.error) {
    throw new Error(`Falha ao salvar workspace: ${upload.error.message}`);
  }

  // rawImports são gravados como objetos separados para não estourar o limite do state.json.
  if (rawImports && rawImports.length) {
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

    if (changed) {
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
  }

  return { ok: true as const };
}
