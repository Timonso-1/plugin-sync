import JSZip from "jszip";

export async function makeJar(name: string, version: string, padding = 0): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("plugin.yml", `name: ${name}\nversion: "${version}"\nmain: dev.timonso.Test\n`);
  if (padding) zip.file("padding.bin", "x".repeat(padding));
  return zip.generateAsync({ type: "nodebuffer", compression: "STORE" });
}
