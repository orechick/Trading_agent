"use client";

import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart,
  ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { ils } from "@/lib/format";

const short = (v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}K` : String(Math.round(v)));
const axis = { fontSize: 11, fill: "#64748b" };
const TIP = { contentStyle: { direction: "rtl" as const, borderRadius: 8, borderColor: "#e3e8ef", fontSize: 12 } };
const PALETTE = ["#0f766e", "#2563eb", "#b45309", "#7c3aed", "#be123c", "#0891b2", "#4d7c0f", "#c2410c", "#475569", "#a21caf"];

/** SVG text anchors flip under the page's rtl direction and land on the bars, so charts render in an ltr box. */
function Frame({ height, children }: { height: number; children: React.ReactElement }) {
  return <div dir="ltr"><ResponsiveContainer width="100%" height={height}>{children}</ResponsiveContainer></div>;
}

export function CashflowBars({ data }: { data: { label: string; income: number; expense: number; net: number }[] }) {
  return (
    <Frame height={260}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
        <CartesianGrid stroke="#eef1f5" vertical={false} />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} reversed />
        <YAxis tick={axis} tickFormatter={short} tickLine={false} axisLine={false} orientation="right" width={44} />
        <Tooltip {...TIP} formatter={(v: number) => ils(v)} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="income" name="הכנסות" fill="#0f766e" radius={[3, 3, 0, 0]} />
        <Bar dataKey="expense" name="הוצאות" fill="#d98b73" radius={[3, 3, 0, 0]} />
        <Line dataKey="net" name="נטו" stroke="#16202e" strokeWidth={2} dot={{ r: 2 }} />
      </ComposedChart>
    </Frame>
  );
}

export function BalanceArea({ data, floor }: { data: { label: string; balance: number | null }[]; floor?: number }) {
  return (
    <Frame height={240}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
        <CartesianGrid stroke="#eef1f5" vertical={false} />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} reversed />
        <YAxis tick={axis} tickFormatter={short} tickLine={false} axisLine={false} orientation="right" width={44} />
        <Tooltip {...TIP} formatter={(v: number) => ils(v)} />
        {floor ? <ReferenceLine y={floor} stroke="#b45309" strokeDasharray="4 4" label={{ value: "כרית ביטחון", fontSize: 11, fill: "#b45309" }} /> : null}
        <ReferenceLine y={0} stroke="#b91c1c" />
        <Area dataKey="balance" name="יתרה חזויה" stroke="#0f766e" fill="#0f766e22" strokeWidth={2} connectNulls />
      </AreaChart>
    </Frame>
  );
}

export function Donut({ data }: { data: { name: string; value: number }[] }) {
  return (
    <Frame height={240}>
      <PieChart>
        <Pie data={data} dataKey="value" nameKey="name" innerRadius={55} outerRadius={90} paddingAngle={1}>
          {data.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
        </Pie>
        <Tooltip {...TIP} formatter={(v: number) => ils(v)} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
      </PieChart>
    </Frame>
  );
}

export function SimpleBars({ data, name, color = "#0f766e" }: { data: { label: string; value: number }[]; name: string; color?: string }) {
  return (
    <Frame height={220}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
        <CartesianGrid stroke="#eef1f5" vertical={false} />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} reversed />
        <YAxis tick={axis} tickFormatter={short} tickLine={false} axisLine={false} orientation="right" width={44} />
        <Tooltip {...TIP} formatter={(v: number) => ils(v)} />
        <Bar dataKey="value" name={name} fill={color} radius={[3, 3, 0, 0]} />
      </BarChart>
    </Frame>
  );
}

export function ValueLine({ data, name }: { data: { label: string; value: number }[]; name: string }) {
  return (
    <Frame height={220}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
        <CartesianGrid stroke="#eef1f5" vertical={false} />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} reversed />
        <YAxis tick={axis} tickFormatter={short} tickLine={false} axisLine={false} orientation="right" width={44} domain={["auto", "auto"]} />
        <Tooltip {...TIP} formatter={(v: number) => ils(v)} />
        <Area dataKey="value" name={name} stroke="#2563eb" fill="#2563eb1f" strokeWidth={2} />
      </AreaChart>
    </Frame>
  );
}

export function TwoLines({ data, floor }: { data: { label: string; base: number; changed: number }[]; floor: number }) {
  return (
    <Frame height={210}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
        <CartesianGrid stroke="#eef1f5" vertical={false} />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} reversed />
        <YAxis tick={axis} tickFormatter={short} tickLine={false} axisLine={false} orientation="right" width={44} />
        <Tooltip {...TIP} formatter={(v: number) => ils(v)} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <ReferenceLine y={floor} stroke="#b45309" strokeDasharray="4 4" />
        <Line dataKey="base" name="התכנית" stroke="#94a3b8" strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
        <Line dataKey="changed" name="מה אם" stroke="#0f766e" strokeWidth={2.5} dot={false} isAnimationActive={false} />
      </ComposedChart>
    </Frame>
  );
}
