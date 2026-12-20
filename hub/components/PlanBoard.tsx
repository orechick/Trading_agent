"use client";

import { useOptimistic, useTransition } from "react";
import { movePlanItem } from "@/lib/actions";

interface Item { id: number; title: string; kind: "income" | "expense"; amount: number; month: string; repeat_months: number; done: boolean }

const ILS = new Intl.NumberFormat("he-IL", { style: "currency", currency: "ILS", maximumFractionDigits: 0 });

/** Twelve month columns; drag a planned item to another month (or use the arrows on touch screens). */
export function PlanBoard({ months, labels, items }: { months: string[]; labels: string[]; items: Item[] }) {
  const [pending, start] = useTransition();
  const [view, move] = useOptimistic(items, (state, { id, month }: { id: number; month: string }) =>
    state.map((i) => (i.id === id ? { ...i, month } : i)),
  );
  const drop = (id: number, month: string) =>
    start(async () => {
      move({ id, month });
      await movePlanItem(id, month);
    });
  const shift = (i: Item, by: number) => {
    const idx = months.indexOf(i.month);
    const next = months[idx + by];
    if (next) drop(i.id, next);
  };

  return (
    <div className={`overflow-x-auto ${pending ? "opacity-70" : ""}`}>
      <div className="grid min-w-[960px] grid-cols-12 gap-1.5">
        {months.map((m, idx) => {
          const col = view.filter((i) => i.month === m);
          const net = col.reduce((s, i) => s + (i.kind === "income" ? i.amount : -i.amount), 0);
          return (
            <div
              key={m}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const id = Number(e.dataTransfer.getData("text/plain"));
                if (id) drop(id, m);
              }}
              className="min-h-28 rounded-lg border border-dashed border-line bg-paper/60 p-1.5"
            >
              <div className="mb-1 flex items-baseline justify-between text-[11px] text-muted">
                <span className="font-semibold text-ink">{labels[idx]}</span>
                {col.length ? <span className={net >= 0 ? "text-pos" : "text-neg"}>{ILS.format(net)}</span> : null}
              </div>
              <div className="space-y-1">
                {col.map((i) => (
                  <div
                    key={i.id}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", String(i.id))}
                    className={`cursor-grab rounded-md border bg-white px-1.5 py-1 text-[11px] leading-tight shadow-sm active:cursor-grabbing ${i.kind === "income" ? "border-green-200" : "border-red-200"} ${i.done ? "opacity-50 line-through" : ""}`}
                    title="גררו לחודש אחר"
                  >
                    <div className="truncate font-medium">{i.title}</div>
                    <div className="flex items-center justify-between">
                      <span className={i.kind === "income" ? "text-pos" : "text-neg"}>{ILS.format(i.amount)}{i.repeat_months > 1 ? ` ×${i.repeat_months}` : ""}</span>
                      <span className="flex gap-0.5">
                        <button type="button" aria-label="חודש קודם" className="px-0.5 text-muted hover:text-ink" onClick={() => shift(i, -1)}>›</button>
                        <button type="button" aria-label="חודש הבא" className="px-0.5 text-muted hover:text-ink" onClick={() => shift(i, 1)}>‹</button>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
