import { Suspense } from "react";
import LoginForm from "./LoginForm";

export default function LoginPage() {
  return (
    <main className="login-shell">
      <div className="login-card">
        <div className="login-brand">
          <span className="brand-mark">S</span>
          <div>
            <strong>scout<span>desk</span></strong>
            <small>PERSONAL ANALYTICS</small>
          </div>
        </div>
        <div className="login-copy">
          <div className="eyebrow">ACESSO PRIVADO</div>
          <h1>Entrar no ScoutDesk</h1>
          <p>Use seu e-mail e senha. Apenas usuários autorizados pelo administrador podem acessar esta base.</p>
        </div>
        <Suspense fallback={<div className="muted-note">Carregando...</div>}>
          <LoginForm />
        </Suspense>
      </div>
    </main>
  );
}
