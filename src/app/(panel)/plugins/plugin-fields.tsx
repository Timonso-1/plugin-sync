"use client";

import { useState } from "react";
import { GithubIcon } from "@/components/brand-icons";
import type { PluginRow, PluginSource } from "@/lib/db";

type Values = Pick<PluginRow, "source" | "ref" | "asset_pattern" | "loaders" | "game_version" | "stable_only">;

/** Felder zur Quelle eines Plugins, gemeinsam genutzt von "Hinzufügen" und "Bearbeiten". */
export default function PluginFields({ values }: { values?: Values }) {
  const [source, setSource] = useState<PluginSource>(values?.source ?? "modrinth");
  // Werte der jeweils anderen Quelle wären nach dem Umschalten falsch
  const initial = values?.source === source ? values : undefined;

  const hasExtras = Boolean(initial && (initial.asset_pattern || initial.game_version || !initial.stable_only));

  return (
    <>
      <input type="hidden" name="source" value={source} />
      <div className="segmented">
        <button
          type="button"
          aria-pressed={source === "modrinth"}
          className={source === "modrinth" ? "is-on" : undefined}
          onClick={() => setSource("modrinth")}
        >
          Modrinth
        </button>
        <button
          type="button"
          aria-pressed={source === "hangar"}
          className={source === "hangar" ? "is-on" : undefined}
          onClick={() => setSource("hangar")}
        >
          Hangar
        </button>
        <button
          type="button"
          aria-pressed={source === "github"}
          className={source === "github" ? "is-on" : undefined}
          onClick={() => setSource("github")}
        >
          <GithubIcon size={14} /> GitHub
        </button>
      </div>

      {source !== "github" ? (
        <div key={source} className="form">
          <label className="field">
            <span>Projekt</span>
            <input name="ref" required placeholder="worldedit" autoComplete="off" defaultValue={initial?.ref} />
            <small>Name aus der Adresse oder die ganze Adresse der Projektseite</small>
          </label>
          <label className="field">
            <span>Für welche Software?</span>
            <input name="loaders" defaultValue={initial ? (initial.loaders ?? "") : "paper"} />
            <small>{source === "hangar" ? "paper, velocity oder waterfall" : "Zum Beispiel paper oder velocity, mehrere mit Komma"}</small>
          </label>
        </div>
      ) : (
        <div key="github" className="form">
          <label className="field">
            <span>Repository</span>
            <input
              name="ref"
              required
              placeholder="Timonso-1/mein-plugin"
              autoComplete="off"
              defaultValue={initial?.ref}
            />
            <small>Name oder ganze Adresse. Private Repos brauchen GITHUB_TOKEN.</small>
          </label>
        </div>
      )}

      <details className="more" open={hasExtras}>
        <summary>Weitere Angaben</summary>
        <div className="form">
          {source === "github" ? (
              <label key="jar" className="field">
                <span>Welche JAR? (Regex)</span>
                <input name="asset_pattern" placeholder="-all\.jar$" defaultValue={initial?.asset_pattern ?? ""} />
                <small>Nur nötig, wenn ein Release mehrere JARs hat. Leer nimmt die erste ohne -sources und -javadoc.</small>
              </label>
          ) : (
              <label key={source} className="field">
                <span>Minecraft-Version</span>
                <input name="game_version" placeholder="1.21.10" defaultValue={initial?.game_version ?? ""} />
                <small>Nur Versionen dafür nehmen. Leer nimmt immer die neueste.</small>
              </label>
          )}
          <label className="switch-row">
            <input
              type="checkbox"
              name="stable_only"
              defaultChecked={values ? Boolean(values.stable_only) : true}
              className="switch"
            />
            <span>Nur fertige Versionen, keine Beta oder Alpha</span>
          </label>
        </div>
      </details>
    </>
  );
}
