// Design tokens: spec App. F.1 (dark terminal style, one teal accent, corner-bracket cards).
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#07090D", surface: "#0D1117", surface2: "#141A22", line: "#1F2A36",
        text: "#E6EDF3", muted: "#7D8B99", accent: "#2EE6C5", warn: "#F2B84B", danger: "#FF5C5C", ok: "#3DDC84",
      },
      fontFamily: {
        mono: ['"JetBrains Mono"', "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      borderRadius: { DEFAULT: "2px" },
      maxWidth: { main: "1120px" },
    },
  },
};
