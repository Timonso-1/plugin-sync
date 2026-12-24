// Startet Panel und Worker als getrennte Prozesse. Endet einer, werden beide beendet,
// damit Docker bzw. Coolify den Container neu startet und nichts halb weiterläuft.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const web = existsSync("server.js") ? ["server.js"] : ["node_modules/next/dist/bin/next", "start"];
const children = [web, ["dist/worker.mjs"]].map((args) => spawn(process.execPath, args, { stdio: "inherit" }));

let exitCode = null;
function stop(code) {
  if (exitCode !== null) return;
  exitCode = code;
  for (const child of children) if (child.exitCode === null) child.kill("SIGTERM");
}

for (const child of children) {
  child.on("exit", (code) => {
    stop(code ?? 1);
    if (children.every((entry) => entry.exitCode !== null || entry.signalCode !== null)) process.exit(exitCode);
  });
}
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => stop(0));
