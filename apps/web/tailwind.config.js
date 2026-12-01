// Visual language adapted from the free Framer template "Held Crypto Wallet" (self-custody), rebuilt
// in our own code: near-black surfaces, Manrope Light headings with tight tracking, Inter body,
// JetBrains Mono numerals, hairline-bordered cards, pill buttons, one brass accent used sparingly.
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#0B0B0A", card: "#131311", panel: "#1A1917", chip: "#252320", tile: "#1D1C1A",
        edge: "rgba(255,250,235,0.08)", text: "#F4F1EA", muted: "#A29E95", dim: "#74706A",
        brass: "#C9A46A", seam: "#4F4026", shade: "#221C12", glow: "#2A2416",
        danger: "#FF6B5B", warn: "#E8894F",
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
