import { revalidatePath } from "next/cache";
import type { DeployState } from "@/app/actions";
import { audit } from "@/lib/audit";
import { listServers } from "@/lib/db";
import { deployToServers, type JarPackage } from "@/lib/deploy";
import { readPluginMeta } from "@/lib/jar";
import { MAX_UPLOAD_BYTES } from "@/lib/limits";
import { isSameOrigin } from "@/lib/request";
import { currentUser, DENIED } from "@/lib/session";
import { errorMessage, formatBytes, safeJarName } from "@/lib/util";

export const dynamic = "force-dynamic";

const reply = (state: NonNullable<DeployState>, status = 200) => Response.json(state, { status });

/**
 * Nimmt JARs entgegen und verteilt sie. Bewusst keine Server Action: Next liest deren Body komplett,
 * bevor die Anmeldung geprüft wird. Hier kommt die Prüfung zuerst.
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return reply({ error: "Anfrage von einer fremden Seite abgelehnt." }, 403);
  const user = await currentUser();
  if (!user) return reply({ error: "Deine Sitzung ist abgelaufen, bitte neu anmelden." }, 401);
  if (!user.ability.canSomewhere("deploy")) return reply(DENIED, 403);

  const length = Number(request.headers.get("content-length"));
  if (!length) return reply({ error: "Die Größe des Uploads fehlt." }, 411);
  // Etwas Luft für die übrigen Formularfelder
  if (length > MAX_UPLOAD_BYTES + 1024 * 1024) {
    return reply({ error: `Der Upload ist zu groß, erlaubt sind ${formatBytes(MAX_UPLOAD_BYTES)}.` }, 413);
  }

  try {
    const form = await request.formData();
    const jars = await readJars(form);
    if ("error" in jars) return reply(jars, 400);
    const wanted = new Set(form.getAll("servers").map(Number));
    const servers = (await listServers()).filter((server) => wanted.has(server.id));
    if (!servers.length) return reply({ error: "Kein Server ausgewählt." }, 400);

    if (servers.some((server) => !user.ability.canOn("deploy", server.id))) return reply(DENIED, 403);

    const plugins = jars.list.map(({ meta }) => `${meta.name} ${meta.version ?? ""}`.trim()).join(", ");
    await audit(user, "deploy.upload", `${plugins} auf ${servers.map((server) => server.name).join(", ")}`);
    const results = await deployToServers(servers, jars.list, { restart: form.get("restart") === "on", trigger: "manual" });
    revalidatePath("/", "layout");
    return reply({ results });
  } catch (error) {
    console.error("[deploy]", error);
    return reply({ error: errorMessage(error) }, 500);
  }
}

async function readJars(form: FormData): Promise<{ list: JarPackage[] } | { error: string }> {
  const files = form.getAll("jars").filter((entry): entry is File => entry instanceof File && entry.size > 0);
  if (!files.length) return { error: "Keine JAR ausgewählt." };

  const list: JarPackage[] = [];
  for (const file of files) {
    const fileName = safeJarName(file.name);
    if (!fileName) return { error: `${file.name}: kein gültiger JAR-Dateiname.` };
    const data = Buffer.from(await file.arrayBuffer());
    const meta = await readPluginMeta(data);
    if (!meta) return { error: `${file.name}: keine plugin.yml, paper-plugin.yml oder velocity-plugin.json gefunden.` };
    if (list.some((jar) => jar.meta.name.toLowerCase() === meta.name.toLowerCase())) {
      return { error: `Plugin "${meta.name}" ist mehrfach ausgewählt.` };
    }
    if (list.some((jar) => jar.fileName === fileName)) return { error: `Dateiname "${fileName}" ist doppelt.` };
    list.push({ meta, fileName, data });
  }
  return { list };
}
