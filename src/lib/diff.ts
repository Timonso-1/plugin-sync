export interface DiffLine {
  type: "same" | "added" | "removed" | "gap";
  text: string;
  /** Zeilennummer in der neuen Fassung, bei entfernten Zeilen in der alten. */
  line: number | null;
}

const CONTEXT = 3;
/** Darüber wäre die genaue Berechnung zu langsam, dann gilt der geänderte Abschnitt als komplett ersetzt. */
const MAX_CELLS = 4_000_000;

/** Unterschiede zweier Texte Zeile für Zeile. Lange gleiche Abschnitte werden zu einer Lücke. */
export function diffLines(before: string, after: string): DiffLine[] {
  const old = before.split("\n");
  const next = after.split("\n");
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  let end = 0;
  while (end < old.length - start && end < next.length - start && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;

  const lines: DiffLine[] = [];
  const same = (index: number) => lines.push({ type: "same", text: next[index], line: index + 1 });
  for (let index = 0; index < start; index++) same(index);
  const [a, b] = [old.slice(start, old.length - end), next.slice(start, next.length - end)];
  const removed = (index: number) => lines.push({ type: "removed", text: a[index], line: start + index + 1 });
  const added = (index: number) => lines.push({ type: "added", text: b[index], line: start + index + 1 });

  if (a.length * b.length > MAX_CELLS) {
    a.forEach((_, index) => removed(index));
    b.forEach((_, index) => added(index));
  } else {
    // Länge der längsten gemeinsamen Folge ab Zeile i und j
    const width = b.length + 1;
    const lengths = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        lengths[i * width + j] =
          a[i] === b[j] ? lengths[(i + 1) * width + j + 1] + 1 : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
      }
    }
    let [i, j] = [0, 0];
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        same(start + j);
        i++;
        j++;
      } else if (j >= b.length || (i < a.length && lengths[(i + 1) * width + j] >= lengths[i * width + j + 1])) removed(i++);
      else added(j++);
    }
  }
  for (let index = next.length - end; index < next.length; index++) same(index);
  return collapse(lines);
}

function collapse(lines: DiffLine[]): DiffLine[] {
  const near = new Uint8Array(lines.length);
  lines.forEach((line, index) => {
    if (line.type !== "same") near.fill(1, Math.max(0, index - CONTEXT), index + CONTEXT + 1);
  });
  const result: DiffLine[] = [];
  lines.forEach((line, index) => {
    if (near[index]) result.push(line);
    else if (result.at(-1)?.type !== "gap") result.push({ type: "gap", text: "", line: null });
  });
  return result.length === 1 && result[0].type === "gap" ? [] : result;
}
