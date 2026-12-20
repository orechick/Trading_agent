"use client";

/** A select that submits its form as soon as the value changes. */
export function AutoSelect({ name, defaultValue, children, className = "input" }: { name: string; defaultValue?: string; children: React.ReactNode; className?: string }) {
  return (
    <select name={name} defaultValue={defaultValue} className={className} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
      {children}
    </select>
  );
}
