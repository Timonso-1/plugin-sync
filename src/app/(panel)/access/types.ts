import type { Grant } from "@/lib/permissions";

export type GrantItem = Grant & { id: number };

export interface RoleItem {
  id: number;
  name: string;
  description: string | null;
  isAdmin: boolean;
  /** IDs der Personen mit dieser Rolle. */
  members: string[];
  grants: GrantItem[];
}

export interface PersonItem {
  id: string;
  name: string;
  /** Steht in ALLOWED_USERS und lässt sich im Panel nicht ändern. */
  isOwner: boolean;
  lastLogin: string;
  grants: GrantItem[];
}

export interface AccessData {
  roles: RoleItem[];
  people: PersonItem[];
  servers: { id: number; name: string }[];
}
