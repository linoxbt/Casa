// Visual language adapted from the free Framer template "Held Crypto Wallet" (self-custody), rebuilt
// in our own code: near-black surfaces, Manrope Light headings with tight tracking, Inter body,
// JetBrains Mono numerals, hairline-bordered cards, pill buttons, one lime accent used sparingly.
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#0A0A0A", card: "#0E0E10", panel: "#19191B", chip: "#232326", tile: "#1C1C1E",
        edge: "rgba(255,255,255,0.08)", text: "#FDFDFD", muted: "#9B9C9B", dim: "#6F6F70",
        lime: "#D1EE58", neon: "#D2F34A", moss: "#3A5027", glow: "#2E331F", olive: "#0f140b",
        danger: "#FF6B5B", warn: "#E8B54B",
      },
      fontFamily: {
        sans: ['"Inter Variable"', "Inter", "ui-sans-serif", "system-ui", "-apple-system", "sans-serif"],
        display: ['"Manrope Variable"', "Manrope", '"Inter Variable"', "ui-sans-serif", "sans-serif"],
        mono: ['"JetBrains Mono Variable"', '"JetBrains Mono"', '"SF Mono"', "ui-monospace", "Menlo", "monospace"],
      },
      letterSpacing: { display: "-0.045em", h2: "-0.03em", tightish: "-0.02em" },
      borderRadius: { card: "22px", panel: "12px" },
      maxWidth: { page: "1040px" },
    },
  },
};
