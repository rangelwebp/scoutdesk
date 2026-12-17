import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const empty = { version: 1, leagues: [], seasons: [], clubs: [], players: [], matches: [], matchSets: [], savedSelections: [], importLogs: [], rawImports: [] };

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });

  const { data, error } = await supabase
    .from("workspaces")
    .select("state")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const state = data?.state && typeof data.state === "object" ? data.state : null;
  return NextResponse.json({ state: state && (state as any).version === 1 ? state : null });
}

export async function PUT(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });

  const body = await request.json().catch(() => null) as { state?: unknown } | null;
  const state = body?.state;
  if (!state || typeof state !== "object" || (state as any).version !== 1) {
    return NextResponse.json({ error: "Estado inválido." }, { status: 400 });
  }

  const { error } = await supabase
    .from("workspaces")
    .upsert({ user_id: user.id, state, updated_at: new Date().toISOString() }, { onConflict: "user_id" });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
