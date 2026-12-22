"use client";

import { useEffect, useRef } from "react";

/** Brings its content into view when it appears, and only if it is not already visible. */
export function Reveal({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (box && (box.top < 60 || box.bottom > window.innerHeight)) ref.current!.scrollIntoView({ block: box.height > window.innerHeight * 0.8 ? "start" : "center" });
  }, []);
  return <div ref={ref} className={`scroll-mt-16 ${className ?? ""}`}>{children}</div>;
}
