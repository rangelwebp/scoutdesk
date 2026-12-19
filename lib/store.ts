import { createClient } from "@/lib/supabase/browser";
import { finalizeGzipUpload, getRawImports, getWorkspaceState, listRawImportIds, putGzipChunk, putRawImportsGzip, putWorkspaceStateGzip } from "@/app/actions/workspace";
import { emptyState, type ScoutState } from "./types";

const DB_NAME = "rangel-football-scout";
const STORE = "workspace";
const KEY = "main";

function openLegacyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function loadLegacyState(): Promise<ScoutState | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openLegacyDb();
    const result = await new Promise<ScoutState | undefined>((resolve, reject) => {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
      request.onsuccess = () => resolve(request.result as ScoutState | undefined);
      request.onerror = () => reject(request.error);
    });
    db.close();
    if (!result || result.version !== 1) return null;
    return { ...emptyState(), ...result };
  } catch {
    return null;
  }
}

async function clearLegacyState() {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openLegacyDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Migração local é oportunista; a base remota continua sendo a fonte principal.
  }
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any).error || `Erro ${res.status}`);
  return data as T;
}

export async function loadState(): Promise<ScoutState> {
  const state = await getWorkspaceState() as ScoutState | null;
  if (state && state.version === 1) {
    return { ...emptyState(), ...state };
  }

  const legacy = await loadLegacyState();
  if (legacy) {
    await saveState(legacy);
    await clearLegacyState();
    return legacy;
  }

  return emptyState();
}

function stripRawForCloud(state: ScoutState): ScoutState {
  // No storage sincronizamos somente dados normalizados. Os JSONs originais ficam
  // em objetos separados e voltam ao backup exportado por loadRawImports().
  return {
    ...state,
    rawImports: [],
    matches: state.matches.map((m) => ({
      ...m,
      rawEvent: undefined,
      rawDetails: undefined,
      players: m.players.map((a) => ({ ...a, raw: undefined })),
      incidents: m.incidents.map((i) => ({ ...i, raw: undefined })),
    })),
  };
}

// Mantém cada request bem abaixo do limite prático de body de Server Actions/plataformas.
const DIRECT_LIMIT = 900_000;
const CHUNK_SIZE = 900_000;
let knownRawIds: Set<string> | null = null;

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x4000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  }
  return btoa(binary);
}

async function compressJson(value: unknown): Promise<{ gzip?: string; json?: string }> {
  const text = JSON.stringify(value);
  if (typeof CompressionStream === "undefined") return { json: text };
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  return { gzip: toBase64(bytes) };
}

function assertOk(result: unknown) {
  if (result && typeof result === "object" && "ok" in result && (result as any).ok === false) {
    throw new Error((result as any).error || "Falha ao salvar.");
  }
}

async function uploadPayload(payload: { gzip?: string; json?: string }, target: "state" | "raw") {
  const encoded = payload.gzip || payload.json || "";
  const encoding = payload.gzip ? "gzip" : "json";
  if (encoded.length <= DIRECT_LIMIT) {
    const result = target === "state" ? await putWorkspaceStateGzip(payload) : await putRawImportsGzip(payload);
    assertOk(result);
    return;
  }

  const uploadId = crypto.randomUUID();
  const total = Math.ceil(encoded.length / CHUNK_SIZE);
  for (let i = 0; i < total; i++) {
    const result = await putGzipChunk(uploadId, i, total, encoded.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE));
    assertOk(result);
  }
  const final = await finalizeGzipUpload(uploadId, target, total, encoding);
  assertOk(final);
}

let saveChain: Promise<void> = Promise.resolve();

export function saveState(state: ScoutState): Promise<void> {
  const snapshot = state;
  // Serializa os saves: nunca dois uploads concorrentes para o mesmo state.json.
  saveChain = saveChain.catch(() => {}).then(() => persistState(snapshot));
  return saveChain;
}

async function persistState(state: ScoutState) {
  if (!(await getCurrentUserProfile())) throw new Error("Sessão expirada. Entre novamente para salvar.");
  await uploadPayload(await compressJson(stripRawForCloud(state)), "state");

  const rawImports = state.rawImports;
  if (!rawImports.length) return;
  if (knownRawIds === null) knownRawIds = new Set(await listRawImportIds());
  const pending = rawImports.filter(raw => !knownRawIds!.has(raw.id));
  if (!pending.length) return;
  for (const raw of pending) {
    await uploadPayload(await compressJson([raw]), "raw");
    knownRawIds!.add(raw.id);
  }
}

export async function loadRawImports() {
  return getRawImports();
}

export async function getCurrentUserProfile() {
  try {
    return await api<{ id: string; email: string; role: "admin" | "user" }>("/api/me");
  } catch {
    return null;
  }
}

export async function signOut() {
  await fetch("/api/auth/signout", { method: "POST" }).catch(() => {});
  const supabase = createClient();
  await supabase.auth.signOut().catch(() => {});
}

export async function listProfiles() {
  return api<{ id: string; email: string; role: "admin" | "user"; created_at: string }[]>("/api/admin/users");
}

export function downloadBlob(content: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a"); a.href = url; a.download = filename; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function toCsv(rows: Record<string, unknown>[], columns: { key: string; label: string }[]) {
  const quote = (v: unknown) => `"${String(v ?? "").replaceAll('"', '""')}"`;
  return [columns.map((c) => quote(c.label)).join(";"), ...rows.map((r) => columns.map((c) => quote(r[c.key])).join(";"))].join("\r\n");
}
