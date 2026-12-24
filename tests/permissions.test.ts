import { describe, expect, it } from "vitest";
import { Ability, ADMIN, toPermissions } from "@/lib/permissions";

const ability = (...grants: [string, number | null][]) =>
  new Ability(grants.flatMap(([action, server_id]) => toPermissions({ action, server_id })));

describe("Ability", () => {
  it("trennt Server und Aktionen", () => {
    const user = ability(["deploy", 3]);
    expect(user.canOn("deploy", 3)).toBe(true);
    expect(user.canOn("deploy", 33)).toBe(false);
    expect(user.canOn("deploy", "*")).toBe(false);
    expect(user.canOn("remove", 3)).toBe(false);
    expect(user.can("managePlugins")).toBe(false);
    expect(user.canSomewhere("deploy")).toBe(true);
    expect(user.canSomewhere("restart")).toBe(false);
  });

  it("schließt Ansehen ein, wenn dort etwas erlaubt ist", () => {
    expect(ability(["restart", 3]).canOn("view", 3)).toBe(true);
    expect(ability(["restart", 3]).canOn("view", 4)).toBe(false);
  });

  it("gilt ohne Server für alle, aber nur für diese Aktion", () => {
    const user = ability(["view", null]);
    expect(user.canOn("view", 99)).toBe(true);
    expect(user.canOn("view", "*")).toBe(true);
    expect(user.canOn("deploy", 99)).toBe(false);
  });

  it("gibt Administratoren alles und allen anderen nie Administratorrechte", () => {
    const admin = new Ability([ADMIN]);
    expect(admin.isAdmin && admin.can("manageAccess") && admin.canOn("software", 1) && admin.canSomewhere("edit")).toBe(true);
    expect(ability(["manageAccess", null], ["view", null], ["deploy", null]).isAdmin).toBe(false);
  });

  it("ignoriert unbekannte Aktionen und manipulierte Server-IDs", () => {
    expect(toPermissions({ action: "*", server_id: null })).toEqual([]);
    expect(toPermissions({ action: "constructor", server_id: null })).toEqual([]);
    const user = ability(["deploy", 3]);
    for (const id of ["3", "3.deploy", "*.", { id: 3 }, [3], Number.NaN, null]) {
      expect(user.canOn("deploy", id as number)).toBe(false);
    }
  });

  it("lässt nur weitergeben, was man selbst hat", () => {
    const user = ability(["deploy", 3], ["manageAccess", null]);
    expect(user.coversAll(toPermissions({ action: "deploy", server_id: 3 }))).toBe(true);
    expect(user.coversAll(toPermissions({ action: "deploy", server_id: null }))).toBe(false);
    expect(user.coversAll(toPermissions({ action: "restart", server_id: 3 }))).toBe(false);
    expect(user.coversAll([ADMIN])).toBe(false);
  });
});
