import * as React from "react";
import { Link, useLocation } from "@tanstack/react-router";
import {
  Activity,
  CloudDownload,
  FolderTree,
  Inbox,
  Layers,
  LibraryBig,
  LogOut,
  Radio,
  Settings,
  Terminal,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";

const NAV = [
  { to: "/" as const, label: "Dashboard", icon: Activity, exact: true },
  { to: "/sync" as const, label: "Sync Seek", icon: CloudDownload },
  { to: "/import" as const, label: "Import lote", icon: Layers },
  { to: "/queue" as const, label: "Fila", icon: Inbox },
  { to: "/sources" as const, label: "Fontes RSS", icon: Radio },
  { to: "/catalog" as const, label: "Catálogo", icon: LibraryBig },
  { to: "/organize" as const, label: "Organizar", icon: FolderTree },
  { to: "/logs" as const, label: "Logs", icon: Terminal },
  { to: "/settings" as const, label: "Config", icon: Settings },
];

export const WorkerLayout = React.forwardRef<HTMLDivElement, { children: React.ReactNode }>(
  ({ children }, ref) => {
    const { user, signOut } = useAuth();
    const location = useLocation();

    return (
      <div ref={ref} className="min-h-screen bg-background text-foreground flex">
        <aside className="w-60 shrink-0 border-r border-border bg-sidebar flex flex-col">
          <div className="px-5 py-5 border-b border-sidebar-border">
            <div className="flex items-center gap-2">
              <div className="relative w-2.5 h-2.5">
                <span className="absolute inset-0 rounded-full bg-primary status-dot-pulse" />
                <span className="absolute inset-0 rounded-full bg-primary" />
              </div>
              <span className="font-semibold tracking-tight text-sidebar-foreground">
                NEKOFLOW
              </span>
              <span className="mono text-[10px] text-muted-foreground uppercase tracking-widest ml-auto">
                worker
              </span>
            </div>
          </div>
          <nav className="flex-1 p-3 space-y-0.5">
            {NAV.map((item) => {
              const active = item.exact
                ? location.pathname === item.to
                : location.pathname === item.to || location.pathname.startsWith(item.to + "/");
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    "flex items-center gap-3 px-3 py-2 rounded-md text-sm transition-colors",
                    active
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-accent/50",
                  )}
                >
                  <item.icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
          <div className="p-3 border-t border-sidebar-border space-y-2">
            {user && (
              <div className="flex items-center gap-2 px-1">
                <div className="flex-1 min-w-0">
                  <div
                    className="mono text-[10px] text-muted-foreground truncate"
                    title={user.email ?? ""}
                  >
                    {user.email}
                  </div>
                  <div className="text-success mono text-[10px]">● connected</div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-muted-foreground hover:text-foreground"
                  onClick={signOut}
                  title="Sair"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </Button>
              </div>
            )}
            <div className="mono text-[10px] text-muted-foreground">v0.1.0 · phase-7</div>
          </div>
        </aside>
        <main className="flex-1 min-w-0 overflow-x-hidden">{children}</main>
      </div>
    );
  },
);
WorkerLayout.displayName = "WorkerLayout";
