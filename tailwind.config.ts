import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: { extend: { colors: { ink: "#111315", panel: "#191c1e", mint: "#b7f56b" } } },
  plugins: [],
};
export default config;
