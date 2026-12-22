import type { Config } from "tailwindcss";

export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#16202e",
        navy: "#14233a",
        muted: "#64748b",
        line: "#e3e8ef",
        paper: "#f6f7f9",
        brand: { DEFAULT: "#0f766e", soft: "#e6f4f2", dark: "#0b5650" },
        pos: "#15803d",
        neg: "#b91c1c",
        warn: "#b45309",
      },
      fontFamily: { sans: ["var(--font-heebo)", "system-ui", "sans-serif"] },
    },
  },
  plugins: [],
} satisfies Config;
