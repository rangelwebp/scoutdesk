import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });

  const { data: profile } = await supabase
    .from("profiles")
    .select("id,email,role")
    .eq("id", user.id)
    .maybeSingle<{ id: string; email: string; role: "admin" | "user" }>();

  return NextResponse.json({
    id: user.id,
    email: profile?.email || user.email || "",
    role: profile?.role || "user",
  });
}
