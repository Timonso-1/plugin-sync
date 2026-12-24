"use client";

import { useState, type ReactNode } from "react";
import { savePrSettings } from "@/app/module-actions";
import { Field, Toggle } from "@/components/fields";
import { MAX_SERVERS, type PrServerConfig } from "@/modules/pr-server/config";
import SettingsForm from "./settings-form";

export default function PrServerForm({ config, repos, files }: { config: PrServerConfig; repos: string; files: string }) {
  const [enabled, setEnabled] = useState(config.enabled);
  return (
    <SettingsForm
      title="PR-Testserver"
      subtitle="Jeder Pull Request bekommt einen eigenen Minecraft-Server zum Ausprobieren. Ist er geschlossen, wird der Server gelöscht."
      action={savePrSettings}
    >
      <Toggle name="enabled" checked={config.enabled} onChange={setEnabled}>
        Eingeschaltet
      </Toggle>

      {/* Nur versteckt: Die Werte sollen beim Ausschalten erhalten bleiben */}
      <div className="settings-groups" hidden={!enabled}>
        <Group title="Für welche Pull Requests" text="Welche Repos und Personen einen Testserver bekommen.">
          <Area
            label="Repositories"
            name="repos"
            rows={3}
            value={repos}
            placeholder="Timonso-1/simple-base ; build-artifacts ; -all\.jar$ ; luckperms"
            hint="Eine Zeile pro Repo: owner/repo ; Artefakt (Regex) ; JAR (Regex) ; Modrinth-Abhängigkeiten. Nur der erste Teil ist Pflicht."
          />
          <Field label="Freigegebene GitHub-Accounts" name="allowed_authors" defaultValue={config.allowedAuthors.join(", ")} placeholder="Timonso-1" hint="PRs aus Forks bekommen nie einen Server" />
        </Group>

        <Group title="Wer darf drauf" text="Die Whitelist ist immer an.">
          <div className="field-pair">
            <Field label="Whitelist (Minecraft-Namen)" name="players" defaultValue={config.players.map((player) => player.name).join(", ")} hint="Kommagetrennt" />
            <Field label="Adresse für Spieler" name="host" defaultValue={config.host} placeholder="test.example.de" hint="Ohne Port, leer nimmt die aus Pelican" />
          </div>
          <Toggle name="op_players" checked={config.opPlayers}>
            Spieler der Whitelist bekommen OP
          </Toggle>
        </Group>

        <Group title="Wo in Pelican" text="Auf welchem Node und mit welchem Egg die Testserver entstehen.">
          <div className="field-pair">
            <Field label="Node-ID" name="node_id" type="number" defaultValue={config.nodeId || ""} />
            <Field label="Egg-ID (Paper)" name="egg_id" type="number" defaultValue={config.eggId || ""} />
            <Field label="Port von" name="port_from" type="number" defaultValue={config.portFrom} hint="Allocations in Pelican vorher anlegen" />
            <Field label="Port bis" name="port_to" type="number" defaultValue={config.portTo} />
          </div>
        </Group>

        <Group title="Grenzen" text="Wie viel ein Testserver verbrauchen darf und wie lange er bleibt.">
          <div className="field-pair">
            <Field label="RAM in MB" name="memory_mb" type="number" defaultValue={config.memoryMb} hint="512 bis 8192" />
            <Field label="Speicherplatz in MB" name="disk_mb" type="number" defaultValue={config.diskMb} />
            <Field label="CPU in Prozent" name="cpu_percent" type="number" defaultValue={config.cpuPercent} hint="100 ist ein Kern" />
            <Field label="Gleichzeitig" name="max_servers" type="number" defaultValue={config.maxServers} hint={`Höchstens ${MAX_SERVERS}`} />
            <Field label="Ablauf in Stunden" name="expiry_hours" type="number" defaultValue={config.expiryHours} hint="Zählt ab dem letzten Commit" />
          </div>
        </Group>

        <Group title="Für Spezialfälle" text="Das meiste davon brauchst du nur, wenn dein Plugin eine Datenbank oder eigene Dateien erwartet.">
          <Field label="Datenbank-Host-ID" name="database_host_id" type="number" defaultValue={config.databaseHostId || ""} hint="Leer legt keine Testdatenbank an" />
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
          <Area
            label="Zusätzliche Dateien"
            name="files"
            rows={6}
            value={files}
            placeholder={"=== /plugins/simple-base/config.yml\ndatabase:\n  host: {{DB_HOST}}\n  password: {{DB_PASSWORD}}"}
            hint="Jede Datei beginnt mit === /pfad. Platzhalter: {{DB_HOST}}, {{DB_PORT}}, {{DB_NAME}}, {{DB_USER}}, {{DB_PASSWORD}}. Keine echten Zugangsdaten eintragen."
          />
        </Group>

        <Group title="Zustimmung" text="Ohne sie startet kein Minecraft-Server.">
          <Toggle name="accept_eula" checked={config.acceptEula}>
            Ich stimme der Minecraft-EULA (aka.ms/MinecraftEULA) zu
          </Toggle>
        </Group>
      </div>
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

function Group({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <section className="settings-group">
      <div>
        <h3>{title}</h3>
        <p className="muted small">{text}</p>
      </div>
      <div className="form">{children}</div>
    </section>
  );
}
