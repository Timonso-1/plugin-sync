"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { ChevronDown, Search } from "./icons";

export interface Column {
  key: string;
  label: string;
  sortable?: boolean;
  align?: "end";
  /** Auf dem Handy ausblenden, dort zählt der Platz. */
  wide?: boolean;
}

export interface Row {
  id: string | number;
  cells: Record<string, ReactNode>;
  /** Wonach die Suche schaut. */
  text?: string;
  /** Sortierwerte je Spalte. Fehlt einer, landet die Zeile am Ende. */
  sort?: Record<string, string | number | null>;
  href?: string;
}

const PAGE_SIZE = 20;
const collator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

/** Tabelle mit Suche, Sortierung und Seiten. Die Zellen kommen fertig gerendert von der Seite. */
export function DataTable({
  columns,
  rows,
  searchLabel,
  toolbar,
  empty,
  onRowClick,
}: {
  columns: Column[];
  rows: Row[];
  /** Ohne Beschriftung gibt es kein Suchfeld. */
  searchLabel?: string;
  toolbar?: ReactNode;
  empty: ReactNode;
  onRowClick?: (id: Row["id"]) => void;
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: string; down: boolean } | null>(null);
  const [page, setPage] = useState(0);

  const visible = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const found = rows.filter((row) => words.every((word) => row.text?.toLowerCase().includes(word)));
    if (!sort) return found;
    return found.toSorted((a, b) => {
      const [left, right] = [a.sort?.[sort.key] ?? null, b.sort?.[sort.key] ?? null];
      if (left === null || right === null) return Number(left === null) - Number(right === null);
      const order = typeof left === "number" && typeof right === "number" ? left - right : collator.compare(String(left), String(right));
      return sort.down ? -order : order;
    });
  }, [rows, search, sort]);

  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  // Nach einer Aktualisierung können es weniger Seiten sein
  const current = Math.min(page, pages - 1);
  const shown = visible.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  const open = (row: Row) => {
    if (onRowClick) onRowClick(row.id);
    else if (row.href) router.push(row.href);
  };
  /** Buttons, Links und Dialoge in der Zeile sollen sie nicht öffnen. */
  const isOwnTarget = (event: MouseEvent) =>
    !(event.target as Element).closest("a, button, input, select, label, dialog, [popover]");

  return (
    <div>
      {(searchLabel || toolbar) && (
        <div className="toolbar">
          {searchLabel && rows.length > 0 && (
            <label className="search">
              <Search size={15} />
              <input
                type="search"
                value={search}
                placeholder={searchLabel}
                aria-label={searchLabel}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(0);
                }}
              />
            </label>
          )}
          {toolbar && <div className="toolbar-end">{toolbar}</div>}
        </div>
      )}

      {shown.length === 0 ? (
        rows.length === 0 ? (
          empty
        ) : (
          <p className="table-empty muted">Nichts gefunden für „{search}“.</p>
        )
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                {columns.map((column) => {
                  const active = sort?.key === column.key ? sort : null;
                  return (
                    <th
                      key={column.key}
                      scope="col"
                      className={cellClass(column)}
                      aria-sort={active ? (active.down ? "descending" : "ascending") : undefined}
                    >
                      {column.sortable ? (
                        <button
                          type="button"
                          onClick={() => setSort({ key: column.key, down: active ? !active.down : false })}
                        >
                          {column.label}
                          <ChevronDown size={13} className={`sort${active ? " is-on" : ""}${active?.down ? "" : " is-up"}`} />
                        </button>
                      ) : (
                        column.label || <span className="sr-only">Aktionen</span>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => {
                const clickable = Boolean(onRowClick ?? row.href);
                return (
                  <tr
                    key={row.id}
                    className={clickable ? "is-clickable" : undefined}
                    // Mit href führt der Link in der ersten Zelle per Tastatur zum selben Ziel
                    tabIndex={onRowClick ? 0 : undefined}
                    onClick={clickable ? (event) => isOwnTarget(event) && open(row) : undefined}
                    onKeyDown={
                      onRowClick
                        ? (event: KeyboardEvent) => event.key === "Enter" && event.target === event.currentTarget && open(row)
                        : undefined
                    }
                  >
                    {columns.map((column) => (
                      <td key={column.key} className={cellClass(column)}>
                        {row.cells[column.key]}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 && (
        <nav className="pager" aria-label="Seiten">
          <button type="button" className="btn btn-ghost btn-sm" disabled={current === 0} onClick={() => setPage(current - 1)}>
            Zurück
          </button>
          <span className="muted small">
            Seite {current + 1} von {pages}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={current >= pages - 1}
            onClick={() => setPage(current + 1)}
          >
            Weiter
          </button>
        </nav>
      )}
    </div>
  );
}

const cellClass = (column: Column) =>
  [column.align === "end" && "is-end", column.wide && "is-wide"].filter(Boolean).join(" ") || undefined;
