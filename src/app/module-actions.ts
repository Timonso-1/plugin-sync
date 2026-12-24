"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { getServer, listServers } from "@/lib/db";
import { authorize, authorizeOn, DENIED } from "@/lib/session";
import { safeJarName } from "@/lib/util";
import { getModuleConfig, saveModuleConfig } from "@/modules/config";
import { parsePrForm } from "@/modules/pr-server/form";
import { enqueuePrDelete, enqueuePrDeploy } from "@/modules/pr-server/service";
import { getPrServer } from "@/modules/pr-server/store";
import { isProject } from "@/modules/server-updater/papermc";
import { enqueueSoftwareCheck, enqueueSoftwareDetect, enqueueSoftwareUpdate } from "@/modules/server-updater/service";
import { deleteSoftware, getSoftware, saveSoftware } from "@/modules/server-updater/store";
import type { FormState } from "./actions";

const refreshAll = () => revalidatePath("/", "layout");
const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const DISABLED = { error: "Das Modul ist abgeschaltet." };

// --- Einstellungen ---

export async function saveUpdaterSettings(_previous: FormState, form: FormData): Promise<FormState> {
  const user = await authorize("manageSettings");
  if (!user) return DENIED;
  await audit(user, "settings.updater", form.get("enabled") === "on" ? "eingeschaltet" : "ausgeschaltet");
  await saveModuleConfig("server-updater", {
    enabled: form.get("enabled") === "on",
    allowUnstable: form.get("allow_unstable") === "on",
  });
  refreshAll();
  return { ok: "Gespeichert." };
}

export async function savePrSettings(_previous: FormState, form: FormData): Promise<FormState> {
  const user = await authorize("manageSettings");
  if (!user) return DENIED;
  const result = await parsePrForm(form, await getModuleConfig("pr-server"));
  if ("error" in result) return { error: result.error };
  if (result.value.enabled) {
    const missing = ["PELICAN_APPLICATION_KEY", "GITHUB_WEBHOOK_SECRET"].filter((name) => !process.env[name]);
    if (!process.env.GITHUB_PR_TOKEN && !process.env.GITHUB_TOKEN) missing.push("GITHUB_PR_TOKEN");
    if (missing.length) return { error: `In der Umgebung fehlt: ${missing.join(", ")}` };
  }
  await audit(user, "settings.pr", result.value.enabled ? "eingeschaltet" : "ausgeschaltet");
  await saveModuleConfig("pr-server", result.value);
  refreshAll();
  return { ok: "Gespeichert." };
}

// --- Server-Software ---

export async function configureSoftware(serverId: number, _previous: FormState, form: FormData): Promise<FormState> {
  const user = await authorizeOn("software", serverId);
  if (!user) return DENIED;
  const server = (await listServers()).find((entry) => entry.id === serverId);
  if (!server) return { error: "Server nicht gefunden." };
  if ((await getSoftware(serverId))?.pending) return { error: "Auf diesem Server läuft gerade ein Update." };

  const project = text(form, "project");
  if (!project) {
    await audit(user, "software.edit", `${server.name}, nicht mehr überwacht`);
    await deleteSoftware(serverId);
    refreshAll();
    return { ok: "Wird nicht mehr überwacht." };
  }
  const jar = safeJarName(text(form, "jar_name"));
  if (!isProject(project) || !jar) return { error: "Software und JAR-Dateinamen angeben." };
  await audit(user, "software.edit", `${server.name}, ${project}`);
  await saveSoftware(serverId, project, jar, form.get("auto_update") === "on");
  await enqueueSoftwareDetect(server);
  refreshAll();
  return { ok: "Gespeichert, die Version wird erkannt." };
}

export async function checkSoftwareNow(_previous: FormState): Promise<FormState> {
  const user = await authorizeOn("software", "*");
  if (!user) return DENIED;
  if (!(await getModuleConfig("server-updater")).enabled) return DISABLED;
  await audit(user, "software.update", "Prüfung aller Server");
  const created = await enqueueSoftwareCheck();
  refreshAll();
  return { ok: created ? "Läuft, Details unter Verlauf, Hintergrund." : "Ist schon eingeplant." };
}

export async function updateSoftwareNow(serverId: number, _previous: FormState, form: FormData): Promise<FormState> {
  const user = await authorizeOn("software", serverId);
  if (!user) return DENIED;
  if (!(await getModuleConfig("server-updater")).enabled) return DISABLED;
  const [server, row] = await Promise.all([getServer(serverId), getSoftware(serverId)]);
  const version = text(form, "version");
  if (!server || server.kind !== "managed" || !row) return { error: "Server ist nicht eingerichtet." };
  if (!/^[\w.+-]{1,60}$/.test(version)) return { error: "Keine Version ausgewählt." };
  await audit(user, "software.update", `${server.name} auf ${version}`);
  const created = await enqueueSoftwareUpdate(server, { version, manual: true });
  refreshAll();
  return { ok: created ? "Eingeplant, Details unter Verlauf, Hintergrund." : "Ist schon eingeplant." };
}

// --- PR-Testserver ---

export async function deletePrServer(id: number, _previous: FormState): Promise<FormState> {
  const user = await authorize("managePrServers");
  if (!user) return DENIED;
  const row = await getPrServer(id);
  if (!row || row.status === "deleted") return { error: "Gibt es nicht mehr." };
  await audit(user, "pr.delete", `${row.repo}#${row.pr_number}`);
  await enqueuePrDelete(row, "manual");
  refreshAll();
  return { ok: "Wird gelöscht." };
}

export async function redeployPrServer(id: number, _previous: FormState): Promise<FormState> {
  const user = await authorize("managePrServers");
  if (!user) return DENIED;
  if (!(await getModuleConfig("pr-server")).enabled) return DISABLED;
  const row = await getPrServer(id);
  if (!row) return { error: "Gibt es nicht mehr." };
  await audit(user, "pr.deploy", `${row.repo}#${row.pr_number}`);
  await enqueuePrDeploy(row.repo, row.pr_number);
  refreshAll();
  return { ok: "Eingeplant." };
}
