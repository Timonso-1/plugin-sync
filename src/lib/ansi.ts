export interface AnsiSpan {
  text: string;
  color?: string;
  bold?: boolean;
}

/** Die 16 Farben des Terminals, auf dunklem Grund lesbar. */
const COLORS = ["#6b6b72", "#f87171", "#4ade80", "#fbbf24", "#60a5fa", "#e879f9", "#22d3ee", "#d4d4d8"];
const BRIGHT = ["#8b8b93", "#fca5a5", "#86efac", "#fde047", "#93c5fd", "#f0abfc", "#67e8f9", "#fafafa"];

// Alles außer Farben, etwa Cursorbewegungen und Fenstertitel
// eslint-disable-next-line no-control-regex
const NOISE = /\u001b\[[0-9;?]*[A-Za-ln-z]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[=>]|[\u0000-\u0008\u000b-\u001a\u007f]/g;
// eslint-disable-next-line no-control-regex
const COLOR = /\u001b\[([0-9;]*)m/;

/** Zerlegt eine Zeile mit Terminalfarben in gefärbte Abschnitte. */
export function parseAnsi(line: string): AnsiSpan[] {
  const parts = line.replace(NOISE, "").split(COLOR);
  const spans: AnsiSpan[] = [];
  let color: string | undefined;
  let bold = false;
  // split mit einer Gruppe liefert abwechselnd Text und Farbcode
  parts.forEach((part, index) => {
    if (index % 2 === 0) {
      if (part) spans.push({ text: part, ...(color && { color }), ...(bold && { bold }) });
      return;
    }
    const codes = part.split(";").map(Number);
    for (let at = 0; at < codes.length; at++) {
      const code = codes[at];
      if (code === 0) [color, bold] = [undefined, false];
      else if (code === 1) bold = true;
      else if (code === 22) bold = false;
      else if (code === 39) color = undefined;
      else if (code >= 30 && code <= 37) color = COLORS[code - 30];
      else if (code >= 90 && code <= 97) color = BRIGHT[code - 90];
      else if ((code === 38 || code === 48) && codes[at + 1] === 2) {
        const rgb = codes.slice(at + 2, at + 5);
        if (code === 38 && rgb.length === 3 && rgb.every((value) => value >= 0 && value <= 255)) color = `rgb(${rgb.join(" ")})`;
        at += 4;
      } else if ((code === 38 || code === 48) && codes[at + 1] === 5) {
        const value = codes[at + 2];
        if (code === 38 && value < 16) color = value < 8 ? COLORS[value] : BRIGHT[value - 8];
        at += 2;
      }
    }
  });
  return spans;
}
