"use client";

/** Shown when a page can't load its data, most often because the database is unreachable. */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="card mx-auto mt-10 max-w-md p-6 text-center">
      <h1 className="text-lg font-bold">לא ניתן לטעון את הנתונים כרגע</h1>
      <p className="mt-2 text-sm text-muted">מסד הנתונים לא הגיב. הנתונים שלך לא השתנו. אפשר לנסות שוב בעוד רגע.</p>
      <button className="btn mt-4" onClick={reset}>נסה שוב</button>
      {error.digest ? <p className="mt-3 text-xs text-muted">קוד שגיאה: {error.digest}</p> : null}
    </div>
  );
}
