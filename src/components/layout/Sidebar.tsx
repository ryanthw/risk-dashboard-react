import { useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import {
  LayoutDashboard,
  Lightbulb,
  BarChart3,
  Target,
  History as HistoryIcon,
  FlaskConical,
  ChartCandlestick,
  Radar,
  Banknote,
  FileText,
  Layers,
  LogOut,
  Network,
  TrendingUp,
  UserCog,
  X,
  Waves,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { useAuth } from "@/store/auth";
import { PortfolioSwitcher } from "./PortfolioSwitcher";
import { AccountDialog } from "./AccountDialog";

const nav = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/insights", label: "Portfolio Insights", icon: Lightbulb },
  { to: "/visuals", label: "Visuals", icon: BarChart3 },
  { to: "/strategy", label: "Strategy", icon: Target },
  { to: "/history", label: "History", icon: HistoryIcon },
  { to: "/analysis", label: "Trade Analysis", icon: FlaskConical },
  { to: "/position-analysis", label: "Position Analysis", icon: ChartCandlestick },
  { to: "/scanner", label: "Earnings Scanner", icon: Radar },
  { to: "/income-scanner", label: "Income Scanner", icon: Banknote },
  { to: "/basis", label: "Basis Tracker", icon: Layers },
  { to: "/iv-surface", label: "IV Surface", icon: Waves },
  { to: "/reports", label: "Reports", icon: FileText },
  { to: "/cluster", label: "Cluster", icon: Network },
];

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, signOut } = useAuth();
  const [accountOpen, setAccountOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !accountOpen && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, accountOpen, onClose]);

  return (
    <>
      {/* Phone backdrop: tap to close. Never rendered at md and up. */}
      {open && (
        <div
          aria-hidden
          onClick={onClose}
          className="no-print fixed inset-0 z-40 bg-black/60 animate-fade-in md:hidden"
        />
      )}
      <aside
        id="app-sidebar"
        className={cn(
          "no-print flex h-full w-64 shrink-0 flex-col border-r border-border",
          // md+: in the layout, as before.
          "md:static md:z-auto md:translate-x-0 md:bg-card/40",
          // Below md: a drawer over the page. Invisible when closed, so it is out of
          // the tab order and screen readers too.
          "fixed inset-y-0 left-0 z-50 bg-card shadow-xl transition-[transform,visibility] duration-200 ease-out md:visible md:shadow-none md:transition-none",
          open ? "translate-x-0" : "invisible -translate-x-full",
        )}
      >
      <div className="flex items-center gap-2.5 px-5 py-5">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/15">
          <TrendingUp className="h-5 w-5 text-primary" />
        </div>
        <div>
          <p className="text-sm font-semibold leading-tight">Risk Dashboard</p>
          <p className="text-[0.7rem] text-muted-foreground">Options & Equity</p>
        </div>
        <button
          onClick={onClose}
          aria-label="Close menu"
          className="ml-auto rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="px-3 pb-2">
        <PortfolioSwitcher />
      </div>

      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto scrollbar-thin px-3 py-2">
        {nav.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                "group relative flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium",
                "transition-[background-color,color] duration-fast ease-out",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                isActive
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )
            }
          >
            {({ isActive }) => (
              <>
                {/* Active rail — anchors the eye to the current section. */}
                <span
                  className={cn(
                    "absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-r bg-primary",
                    "transition-opacity duration-fast ease-out",
                    isActive ? "opacity-100" : "opacity-0",
                  )}
                />
                <Icon
                  className={cn(
                    "h-4 w-4 transition-transform duration-fast ease-out",
                    !isActive && "group-hover:scale-110",
                  )}
                />
                {label}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="border-t border-border p-3">
        <button
          onClick={() => setAccountOpen(true)}
          className="mb-1 flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm font-medium text-muted-foreground transition-colors duration-fast ease-out hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <UserCog className="h-4 w-4 shrink-0" />
          <span className="truncate">{user?.email}</span>
        </button>
        <button
          onClick={() => signOut()}
          className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors duration-fast ease-out hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <LogOut className="h-4 w-4" />
          Sign out
        </button>
      </div>
      <AccountDialog open={accountOpen} onOpenChange={setAccountOpen} />
      </aside>
    </>
  );
}
