import { ActionForm } from "@/components/ActionForm";
import { Submit } from "@/components/Submit";
import { login } from "@/lib/actions";

export default function LoginPage() {
  return (
    <div className="mx-auto mt-24 max-w-sm">
      <div className="card p-6">
        <h1 className="text-xl font-bold text-brand">Financial Hub</h1>
        <p className="mt-1 text-sm text-muted">ניהול תזרים, תכנון והשקעות במקום אחד</p>
        <ActionForm action={login} className="mt-5 space-y-3">
          <div>
            <label className="label" htmlFor="password">סיסמה</label>
            <input id="password" name="password" type="password" className="input" autoFocus required autoComplete="current-password" />
          </div>
          <Submit className="btn w-full" pendingText="נכנס…">כניסה</Submit>
        </ActionForm>
      </div>
    </div>
  );
}
