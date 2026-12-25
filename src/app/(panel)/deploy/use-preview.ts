"use client";

import { useEffect, useMemo, useState } from "react";
import { previewDeploy } from "@/app/actions";
import type { PluginMeta } from "@/lib/jar";
import type { ServerPreview } from "@/lib/precheck";

/** null heißt: keine Plugin-Beschreibung gefunden. */
type Read = ReadonlyMap<File, PluginMeta | null>;
interface Loaded {
  metas: Read;
  servers: ReadonlyMap<number, ServerPreview>;
  error: string | null;
}

const NONE: ServerPreview[] = [];

/** crypto.subtle gibt es nur über https und auf localhost. */
async function sha512(file: File): Promise<string | undefined> {
  if (!globalThis.crypto?.subtle) return undefined;
  const digest = await crypto.subtle.digest("SHA-512", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Liest die JARs im Browser und fragt für jeden gewählten Server ab, was ein Upload dort ändern würde. */
export function usePreview(files: File[], selected: Set<number>) {
  const [metas, setMetas] = useState<Read>(new Map());
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    const unread = files.filter((file) => !metas.has(file));
    if (!unread.length && metas.size === files.length) return;
    let current = true;
    void (async () => {
      const next = new Map(files.flatMap((file) => (metas.has(file) ? [[file, metas.get(file) ?? null] as const] : [])));
      if (unread.length) {
        const { readPluginMeta } = await import("@/lib/jar");
        // Nacheinander, große JARs liegen dabei komplett im Speicher
        for (const file of unread) next.set(file, await file.arrayBuffer().then(readPluginMeta, () => null));
      }
      if (current) setMetas(next);
    })();
    return () => {
      current = false;
    };
  }, [files, metas]);

  const reading = files.some((file) => !metas.has(file));
  const invalid = files.filter((file) => metas.get(file) === null);
  // Ergebnisse gelten nur für genau diese Dateien
  const known = loaded?.metas === metas ? loaded : null;
  const ready = files.length > 0 && !reading && metas.size === files.length && invalid.length === 0;
  const missing = useMemo(() => [...selected].filter((id) => !known?.servers.has(id)), [selected, known]);

  useEffect(() => {
    if (!ready || !missing.length || known?.error) return;
    let current = true;
    // Kurz warten, falls gleich noch ein Server angeklickt wird
    const timer = setTimeout(async () => {
      // Nacheinander, große JARs liegen dabei komplett im Speicher
      const jars = [];
      for (const file of files) {
        jars.push({ meta: metas.get(file)!, fileName: file.name, size: file.size, sha512: await sha512(file).catch(() => undefined) });
      }
      const result = await previewDeploy(missing, jars).catch(() => ({ error: "Die Prüfung ist nicht erreichbar." }));
      if (!current) return;
      const servers = new Map(known?.servers);
      if (!("error" in result)) {
        for (const id of missing) {
          // Ein inzwischen gelöschter Server fehlt in der Antwort und würde sonst endlos neu abgefragt
          const gone = { serverId: id, software: null, items: [], error: "Diesen Server gibt es nicht mehr." };
          servers.set(id, result.find((entry) => entry.serverId === id) ?? gone);
        }
      }
      setLoaded({ metas, servers, error: "error" in result ? result.error : null });
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [ready, missing, known, files, metas]);

  const error = known?.error ?? null;
  return {
    invalid,
    /** Nach einem Deploy liegen andere Versionen auf den Servern. */
    recheck: () => setLoaded(null),
    previews: ready && known ? [...known.servers.values()].filter((entry) => selected.has(entry.serverId)) : NONE,
    error,
    checking: files.length > 0 && invalid.length === 0 && (reading || (selected.size > 0 && missing.length > 0 && !error)),
  };
}
