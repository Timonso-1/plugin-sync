"use client";

// Alle Icons laufen über dieses Client-Modul. lucide-react nutzt intern React-Context,
// und je nach Auflösung (CJS-Build) fehlt dort die "use client"-Direktive, was in
// Server Components zu "createContext only works in Client Components" führt.
export {
  Boxes,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  FileArchive,
  FileText,
  History,
  LayoutDashboard,
  ListChecks,
  LoaderCircle,
  LogOut,
  PackageCheck,
  PanelLeft,
  Pencil,
  Plus,
  Power,
  Puzzle,
  RefreshCw,
  RotateCw,
  Server,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Undo2,
  Upload,
  X,
} from "lucide-react";
