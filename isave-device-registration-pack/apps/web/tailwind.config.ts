import type { Config } from "tailwindcss";
const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: { extend: { colors: { border: "hsl(214 32% 91%)", input: "hsl(214 32% 91%)", ring: "hsl(221 83% 53%)", background: "hsl(0 0% 100%)", foreground: "hsl(222 47% 11%)", primary: { DEFAULT: "hsl(221 83% 53%)", foreground: "white" } } } },
  plugins: [],
};
export default config;
