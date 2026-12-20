import { monthLabel } from "@/lib/format";
import { projection, scenarios } from "@/lib/queries";

export const dynamic = "force-dynamic";

const cell = (v: string | number) => {
  const s = typeof v === "number" ? v.toFixed(0) : v;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The annual plan as CSV (one row per month), for the selected scenario. Auth is enforced by middleware. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const year = /^\d{4}$/.test(url.searchParams.get("year") ?? "") ? url.searchParams.get("year")! : String(new Date().getFullYear());
  const scenarioId = Number(url.searchParams.get("scenario")) || null;
  const [rows, scen] = await Promise.all([projection(`${year}-01`, 12, scenarioId), scenarios()]);
  const header = ["חודש", "סטטוס", "הכנסות", "הכנסות מתוכננות", "הוצאות", "הוצאות מתוכננות", "נטו", "פריסת הכנסות", "תזרים מנוהל", "הפקדות להשקעות", "יתרה חזויה"];
  const lines = rows.map((r) =>
    [monthLabel(r.month), r.status === "past" ? "בפועל" : r.status === "current" ? "נוכחי" : "תחזית", r.income, r.planIncome, r.expense, r.planExpense, r.net, r.spreadAdj, r.managedNet, r.deposits, r.balance ?? ""].map(cell).join(","),
  );
  const name = scenarioId ? scen.find((s) => s.id === scenarioId)?.name ?? "scenario" : "base";
  return new Response("\uFEFF" + [header.join(","), ...lines].join("\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="annual-${year}-${encodeURIComponent(name)}.csv"`,
    },
  });
}
