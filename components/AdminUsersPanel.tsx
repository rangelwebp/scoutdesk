"use client";

import { useEffect, useState } from "react";
import { listProfiles } from "@/lib/store";

type Profile = { id: string; email: string; role: "admin" | "user" };
type Row = { id: string; email: string; role: "admin" | "user"; created_at: string };

export default function AdminUsersPanel({ profile, notify }: { profile: Profile | null; notify: (message: string) => void }) {
  const [users, setUsers] = useState<Row[]>([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (profile?.role !== "admin") return;
    listProfiles().then(setUsers).catch(() => {});
  }, [profile?.role]);

  if (profile?.role !== "admin") return null;

  async function createUser(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Não foi possível criar o usuário.");
      notify(`Usuário ${email} criado.`);
      setEmail("");
      setPassword("");
      setUsers(await listProfiles());
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao criar usuário.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="panel admin-panel">
      <div className="eyebrow">ADMINISTRAÇÃO</div>
      <h2>Usuários com acesso</h2>
      <p>Apenas você, como administrador, pode criar novos acessos. Os novos usuários entram com e-mail e senha.</p>
      <form className="admin-form" onSubmit={createUser}>
        <label className="field"><span>E-mail do novo usuário</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="usuario@exemplo.com" required /></label>
        <label className="field"><span>Senha inicial</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Mínimo 8 caracteres" minLength={8} required /></label>
        <button className="button primary" type="submit" disabled={loading}>{loading ? "Criando..." : "Criar usuário"}</button>
      </form>
      <div className="admin-list">
        {users.map((u) => (
          <div className="admin-user-row" key={u.id}>
            <div><b>{u.email}</b> <small>({u.role === "admin" ? "administrador" : "usuário"})</small></div>
            <small>{new Date(u.created_at).toLocaleString("pt-BR")}</small>
          </div>
        ))}
        {!users.length && <div className="muted-note">Nenhum perfil carregado.</div>}
      </div>
    </section>
  );
}
