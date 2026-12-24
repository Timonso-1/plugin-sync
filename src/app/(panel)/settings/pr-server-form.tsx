"use client";

import { savePrSettings } from "@/app/module-actions";
import { Field, Toggle } from "@/components/fields";
import { MAX_SERVERS, type PrServerConfig } from "@/modules/pr-server/config";
import SettingsForm from "./settings-form";

export default function PrServerForm({ config, repos, files }: { config: PrServerConfig; repos: string; files: string }) {
  return (
    <SettingsForm
      title="PR-Testserver"
      subtitle="Eigener Server pro Pull Request, wird beim Schließen gelöscht"
      action={savePrSettings}
    >
      <Toggle name="enabled" checked={config.enabled}>
        Modul eingeschaltet
      </Toggle>

      <Area
        label="Repositories"
        name="repos"
        rows={3}
        value={repos}
        placeholder="Timonso-1/simple-base ; build-artifacts ; -all\.jar$ ; luckperms"
        hint="Eine Zeile pro Repo: owner/repo ; Artefakt (Regex) ; JAR (Regex) ; Modrinth-Abhängigkeiten. Nur der erste Teil ist Pflicht."
      />
      <div className="field-pair">
        <Field label="Freigegebene GitHub-Accounts" name="allowed_authors" defaultValue={config.allowedAuthors.join(", ")} placeholder="Timonso-1" hint="PRs aus Forks bekommen nie einen Server" />
        <Field label="Whitelist (Minecraft-Namen)" name="players" defaultValue={config.players.map((player) => player.name).join(", ")} hint="Kommagetrennt" />
      </div>
      <Toggle name="op_players" checked={config.opPlayers}>
        Spieler der Whitelist bekommen OP
      </Toggle>

      <h3>Server in Pelican</h3>
      <div className="field-pair">
        <Field label="Node-ID" name="node_id" type="number" defaultValue={config.nodeId || ""} />
        <Field label="Egg-ID (Paper)" name="egg_id" type="number" defaultValue={config.eggId || ""} />
        <Field label="Port von" name="port_from" type="number" defaultValue={config.portFrom} hint="Allocations in Pelican vorher anlegen" />
        <Field label="Port bis" name="port_to" type="number" defaultValue={config.portTo} />
        <Field label="RAM in MB" name="memory_mb" type="number" defaultValue={config.memoryMb} hint="512 bis 8192" />
        <Field label="Speicherplatz in MB" name="disk_mb" type="number" defaultValue={config.diskMb} />
        <Field label="CPU in Prozent" name="cpu_percent" type="number" defaultValue={config.cpuPercent} hint="100 ist ein Kern" />
        <Field label="Gleichzeitig" name="max_servers" type="number" defaultValue={config.maxServers} hint={`Höchstens ${MAX_SERVERS}`} />
        <Field label="Ablauf in Stunden" name="expiry_hours" type="number" defaultValue={config.expiryHours} hint="Zählt ab dem letzten Commit" />
        <Field label="Adresse für Spieler" name="host" defaultValue={config.host} placeholder="test.example.de" hint="Ohne Port, leer nimmt die aus Pelican" />
      </div>
      <Area
        label="Egg-Variablen"
        name="environment"
        rows={3}
        value={Object.entries(config.environment)
          .map(([key, value]) => `${key}=${value}`)
          .join("\n")}
        placeholder="MINECRAFT_VERSION=latest"
        hint="NAME=Wert, nur was vom Standard des Eggs abweicht. Keine Passwörter eintragen."
      />

      <h3>Testdaten</h3>
      <Field label="Datenbank-Host-ID" name="database_host_id" type="number" defaultValue={config.databaseHostId || ""} hint="Leer legt keine Testdatenbank an" />
      <Area
        label="Zusätzliche Dateien"
        name="files"
        rows={6}
        value={files}
        placeholder={"=== /plugins/simple-base/config.yml\ndatabase:\n  host: {{DB_HOST}}\n  password: {{DB_PASSWORD}}"}
        hint="Jede Datei beginnt mit === /pfad. Platzhalter: {{DB_HOST}}, {{DB_PORT}}, {{DB_NAME}}, {{DB_USER}}, {{DB_PASSWORD}}. Keine echten Zugangsdaten eintragen."
      />
      <Toggle name="accept_eula" checked={config.acceptEula}>
        Ich stimme der Minecraft-EULA (aka.ms/MinecraftEULA) zu
      </Toggle>
    </SettingsForm>
  );
}

function Area({
  label,
  hint,
  value,
  ...area
}: {
  label: string;
  hint: string;
  value: string;
  name: string;
  rows: number;
  placeholder: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <textarea defaultValue={value} spellCheck={false} className="mono" {...area} />
      <small>{hint}</small>
    </label>
  );
}
