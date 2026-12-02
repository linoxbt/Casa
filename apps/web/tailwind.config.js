// Visual language adapted from the Framer template "Merito" (owner's choice, 2 Dec), rebuilt in our
// own code on the owner's soft white and brass: Funnel Display headings at weight 500 with tight
// tracking and a greyed second line, Funnel Sans body, white cards on soft white, black bands, black
// pill buttons with a round brass arrow chip, ruler ticks and a guilloché ring.
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#F3F1EB", card: "#FFFFFF", panel: "#F6F4EF", chip: "#ECE9E2", tile: "#F7F5F1",
        edge: "rgba(10,10,10,0.09)", ink: "#0A0A0A", text: "#0A0A0A", muted: "#5F5C56", dim: "#8A867E",
        night: "#0A0A0A", night2: "#161718", night3: "#232527",
        brass: "#8C6A2C", gold: "#C9A46A", seam: "#D8C6A2", shade: "#F4ECDD", glow: "#EFE3CC",
        danger: "#C2412F", warn: "#B4581C",
      },
      fontFamily: {
        sans: ['"Funnel Sans Variable"', '"Inter Variable"', "ui-sans-serif", "system-ui", "sans-serif"],
        display: ['"Funnel Display Variable"', '"Funnel Sans Variable"', "ui-sans-serif", "sans-serif"],
        brand: ['"Manrope Variable"', "Manrope", "ui-sans-serif", "sans-serif"],
        mono: ['"JetBrains Mono Variable"', '"JetBrains Mono"', '"SF Mono"', "ui-monospace", "Menlo", "monospace"],
      },
      letterSpacing: { display: "-0.035em", h2: "-0.03em", tightish: "-0.02em" },
      borderRadius: { card: "20px", panel: "12px" },
      maxWidth: { page: "1400px" },
    },
  },
};
