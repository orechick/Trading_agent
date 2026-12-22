export default function Loading() {
  return (
    <div className="animate-pulse" role="status" aria-label="טוען">
      <div className="mb-5 h-8 w-48 rounded-lg bg-slate-200" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-24 rounded-xl bg-slate-200/70" />)}</div>
      <div className="mt-4 h-72 rounded-xl bg-slate-200/70" />
    </div>
  );
}
