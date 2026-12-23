"use client";

import { TriangleAlert } from "@/components/icons";
import { Card, Empty } from "@/components/ui";

/** In Produktion enthält error.message nur einen Platzhalter, die Ursache steht im Server-Log. */
export default function PanelError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <Card>
      <Empty icon={<TriangleAlert size={20} />} title="Diese Seite konnte nicht geladen werden">
        <p>Oft ist die Datenbank nicht erreichbar. Die genaue Ursache steht im Server-Log.</p>
        {error.digest && <p className="mono">Fehler-ID {error.digest}</p>}
        <button type="button" className="btn btn-secondary btn-sm" onClick={reset}>
          Erneut versuchen
        </button>
      </Empty>
    </Card>
  );
}
