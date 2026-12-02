// Visual language adapted from the free Framer template "Held Crypto Wallet" (self-custody), rebuilt
// in our own code: (light theme on soft white since the owner's change), Manrope Light headings with tight tracking, Inter body,
// JetBrains Mono numerals, hairline-bordered cards, pill buttons, one brass accent used sparingly.
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#F7F5F0", card: "#FDFCF9", panel: "#F1EEE7", chip: "#EAE6DD", tile: "#F4F1EB",
        edge: "rgba(28,26,23,0.10)", ink: "#1C1A17", text: "#1C1A17", muted: "#6B665D", dim: "#8E897F",
        brass: "#8C6A2C", seam: "#D8C6A2", shade: "#F2EADB", glow: "#EFE3CC",
        danger: "#C2412F", warn: "#B4581C",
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
