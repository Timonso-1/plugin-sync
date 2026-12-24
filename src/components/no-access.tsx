import { ShieldCheck } from "./icons";
import { Card, Empty } from "./ui";

/** Statt einer Seite, für die das Recht fehlt. */
export function NoAccess({ children = "Frag jemanden, der die Zugriffe verwaltet." }: { children?: string }) {
  return (
    <Card>
      <Empty icon={<ShieldCheck size={20} />} title="Dazu fehlt dir das Recht">
        {children}
      </Empty>
    </Card>
  );
}
