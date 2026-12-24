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
            <small>Slug oder komplette Projekt-URL</small>
          </label>
          <label className="field">
            <span>{source === "hangar" ? "Plattform" : "Loader"}</span>
            <input name="loaders" defaultValue={initial ? (initial.loaders ?? "") : "paper"} />
            <small>{source === "hangar" ? "paper, velocity oder waterfall" : "Kommagetrennt, z. B. paper oder velocity"}</small>
          </label>
          <label className="field">
            <span>Spielversion</span>
            <input name="game_version" placeholder="1.21.10" defaultValue={initial?.game_version ?? ""} />
            <small>Optional, leer bedeutet neueste Version</small>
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
            <small>owner/repo oder URL, private Repos benötigen GITHUB_TOKEN</small>
          </label>
          <label className="field">
            <span>Asset-Filter (Regex)</span>
            <input name="asset_pattern" placeholder="-all\.jar$" defaultValue={initial?.asset_pattern ?? ""} />
            <small>Optional, Standard ist die erste .jar ohne -sources/-javadoc</small>
          </label>
        </div>
      )}

      <label className="switch-row">
        <input
          type="checkbox"
          name="stable_only"
          defaultChecked={values ? Boolean(values.stable_only) : true}
          className="switch"
        />
        <span>Nur stabile Releases (keine Beta/Alpha)</span>
      </label>
    </>
  );
}
