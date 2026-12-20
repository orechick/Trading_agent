"use client";

import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart,
  ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

const fmt = (v: number) => `₪${Math.round(v).toLocaleString("he-IL")}`;
const short = (v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}K` : String(Math.round(v)));
const axis = { fontSize: 11, fill: "#64748b" };
const PALETTE = ["#0f766e", "#2563eb", "#b45309", "#7c3aed", "#be123c", "#0891b2", "#4d7c0f", "#c2410c", "#475569", "#a21caf"];

export function CashflowBars({ data }: { data: { label: string; income: number; expense: number; net: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
        <CartesianGrid stroke="#eef1f5" vertical={false} />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} reversed />
        <YAxis tick={axis} tickFormatter={short} tickLine={false} axisLine={false} orientation="right" width={44} />
        <Tooltip formatter={(v: number) => fmt(v)} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="income" name="הכנסות" fill="#15803d" radius={[3, 3, 0, 0]} />
        <Bar dataKey="expense" name="הוצאות" fill="#b91c1c" radius={[3, 3, 0, 0]} />
        <Line dataKey="net" name="נטו" stroke="#16202e" strokeWidth={2} dot={{ r: 2 }} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function BalanceArea({ data, floor }: { data: { label: string; balance: number | null }[]; floor?: number }) {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
        <CartesianGrid stroke="#eef1f5" vertical={false} />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} reversed />
        <YAxis tick={axis} tickFormatter={short} tickLine={false} axisLine={false} orientation="right" width={44} />
        <Tooltip formatter={(v: number) => fmt(v)} />
        {floor ? <ReferenceLine y={floor} stroke="#b45309" strokeDasharray="4 4" label={{ value: "כרית ביטחון", fontSize: 11, fill: "#b45309" }} /> : null}
        <ReferenceLine y={0} stroke="#b91c1c" />
        <Area dataKey="balance" name="יתרה חזויה" stroke="#0f766e" fill="#0f766e22" strokeWidth={2} connectNulls />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function Donut({ data }: { data: { name: string; value: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <PieChart>
        <Pie data={data} dataKey="value" nameKey="name" innerRadius={55} outerRadius={90} paddingAngle={1}>
          {data.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
        </Pie>
        <Tooltip formatter={(v: number) => fmt(v)} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
      </PieChart>
    </ResponsiveContainer>
  );
}

export function SimpleBars({ data, name, color = "#0f766e" }: { data: { label: string; value: number }[]; name: string; color?: string }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
        <CartesianGrid stroke="#eef1f5" vertical={false} />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} reversed />
        <YAxis tick={axis} tickFormatter={short} tickLine={false} axisLine={false} orientation="right" width={44} />
        <Tooltip formatter={(v: number) => fmt(v)} />
        <Bar dataKey="value" name={name} fill={color} radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function ValueLine({ data, name }: { data: { label: string; value: number }[]; name: string }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
        <CartesianGrid stroke="#eef1f5" vertical={false} />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} reversed />
        <YAxis tick={axis} tickFormatter={short} tickLine={false} axisLine={false} orientation="right" width={44} domain={["auto", "auto"]} />
        <Tooltip formatter={(v: number) => fmt(v)} />
        <Area dataKey="value" name={name} stroke="#2563eb" fill="#2563eb1f" strokeWidth={2} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
