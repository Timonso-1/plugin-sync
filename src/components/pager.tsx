import Link from "next/link";

export function Pager({ page, pages, href }: { page: number; pages: number; href: (page: number) => string }) {
  if (pages <= 1) return null;
  return (
    <nav className="pager" aria-label="Seiten">
      {page > 1 ? (
        <Link href={href(page - 1)} className="btn btn-ghost btn-sm">
          Neuere
        </Link>
      ) : (
        <span />
      )}
      <span className="muted small">
        Seite {page} von {pages}
      </span>
      {page < pages ? (
        <Link href={href(page + 1)} className="btn btn-ghost btn-sm">
          Ältere
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}
