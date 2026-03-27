import type { Config } from "tailwindcss"

const config: Config = {
  content: [
    "./*.{ts,tsx}",
    "./popup.tsx",
    "./tabs/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./contents/**/*.{ts,tsx}",
    "./options/**/*.{ts,tsx}",
    "./sidepanel/**/*.{ts,tsx}"
  ],
  theme: {
    extend: {}
  },
  plugins: []
}

export default config
