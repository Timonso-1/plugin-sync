import JSZip from "jszip";

/** Sonst hinge die Prüfsumme davon ab, in welcher Sekunde die JAR entsteht. */
const FIXED = { date: new Date("2026-01-01T00:00:00Z") };

/** JAR mit genau diesen Dateien. */
export function makeZip(files: Record<string, string>): Promise<Buffer> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) zip.file(name, content, FIXED);
  return zip.generateAsync({ type: "nodebuffer", compression: "STORE" });
}

export async function makeJar(name: string, version: string, padding = 0): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("plugin.yml", `name: ${name}\nversion: "${version}"\nmain: dev.timonso.Test\n`, FIXED);
  if (padding) zip.file("padding.bin", "x".repeat(padding), FIXED);
  return zip.generateAsync({ type: "nodebuffer", compression: "STORE" });
}
