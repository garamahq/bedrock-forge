import { NavLink, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api-client";
import { BrandMark } from "@/components/BrandMark";
import { useAuthStore } from "@/store/auth.store";
import { useUiStore } from "@/store/ui.store";
import {
  NAVIGATION_PAGES,
  NAVIGATION_SECTIONS,
  ROLE_HIERARCHY,
  ROLES,
  hasMinimumRole,
  type NavigationIcon,
  type Role,
} from "@bedrock-forge/shared";
import { Separator } from "@/components/ui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  LayoutDashboard,
  Users,
  Server,
  FolderKanban,
  HardDrive,
  Globe,
  Activity,
  Gauge,
  ClipboardList,
  Settings,
  Shield,
  ShieldAlert,
  Package,
  FileText,
  Bell,
  ClipboardCheck,
  FileBarChart,
  AlertTriangle,
  Tag,
  Calendar,
  ChevronDown,
  ChevronRight,
} from "lucide-react";

const NAV_ICONS: Record<NavigationIcon, React.ElementType> = {
  LayoutDashboard,
  Activity,
  Gauge,
  ClipboardList,
  FolderKanban,
  Users,
  Server,
  Globe,
  HardDrive,
  ShieldAlert,
  Calendar,
  AlertTriangle,
  Package,
  FileText,
  Tag,
  Settings,
  Shield,
  ClipboardCheck,
  Bell,
  FileBarChart,
};

const NAV_GROUPS = NAVIGATION_SECTIONS.map((label) => ({
  label,
  items: NAVIGATION_PAGES.filter(
    (page) => page.section === label && page.sidebar !== false,
  ).map((page) => ({
    to: page.path,
    label: page.label,
    minRole: page.minRole,
    icon: NAV_ICONS[page.icon],
  })),
}));

function isRouteActive(pathname: string, to: string): boolean {
  if (to === "/") return pathname === "/";
  return pathname === to || pathname.startsWith(`${to}/`);
}

function NavItem({
  to,
  label,
  icon: Icon,
  collapsed,
  badgeCount,
  onNavigate,
}: {
  to: string;
  label: string;
  icon: React.ElementType;
  collapsed: boolean;
  badgeCount?: number;
  minRole?: string;
  onNavigate?: () => void;
}) {
  const location = useLocation();
  const isActive = isRouteActive(location.pathname, to);
  const showBadge = typeof badgeCount === "number" && badgeCount > 0;
  const badgeLabel = badgeCount && badgeCount > 99 ? "99+" : String(badgeCount ?? 0);

  const link = (
    <NavLink
      to={to}
      onClick={onNavigate}
      aria-current={isActive ? "page" : undefined}
      aria-label={collapsed ? label : undefined}
      className={cn(
        "flex items-center text-sm font-medium transition-colors relative group w-full",
        collapsed
          ? "justify-center px-0 rounded-lg mx-auto w-10 h-10"
          : "rounded-lg gap-2.5 px-3 py-1.5",
        isActive
          ? collapsed
            ? "bg-primary/15 text-primary ring-1 ring-primary/35 font-semibold"
            : "bg-primary/10 text-primary font-semibold dark:bg-primary/15"
          : "text-muted-foreground hover:bg-accent/70 hover:text-foreground",
      )}
    >
      {isActive && !collapsed && (
        <span
          aria-hidden="true"
          className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r-full bg-primary"
        />
      )}
      <Icon
        aria-hidden="true"
        className={cn(
          "h-4 w-4 shrink-0 transition-transform duration-150 group-hover:scale-105",
          isActive && "text-primary",
        )}
      />
      {!collapsed && <span className="truncate flex-1">{label}</span>}
      {showBadge &&
        (collapsed ? (
          <span
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-warning ring-2 ring-card"
          />
        ) : (
          <span className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-warning/15 px-1.5 py-0.5 text-xs font-semibold leading-none text-warning tabular-nums">
            {badgeLabel}
          </span>
        ))}
    </NavLink>
  );

  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{link}</TooltipTrigger>
        <TooltipContent side="right">
          {showBadge ? `${label} (${badgeLabel})` : label}
        </TooltipContent>
      </Tooltip>
    );
  }

  return link;
}

interface SidebarInnerProps {
  collapsed?: boolean;
  onNavigate?: () => void;
}

export function SidebarInner({
  collapsed = false,
  onNavigate,
}: SidebarInnerProps) {
  const user = useAuthStore((s) => s.user);
  const collapsedNavSections = useUiStore((s) => s.collapsedNavSections);
  const toggleNavSection = useUiStore((s) => s.toggleNavSection);

  const isOperator = Boolean(
    user?.roles?.some(
      (r) => r in ROLE_HIERARCHY && hasMinimumRole(r as Role, ROLES.MAINTAINER),
    ),
  );

  const { data: attentionItems } = useQuery<Array<{ id: string }>>({
    queryKey: ["dashboard-attention"],
    queryFn: async () => (await api.get<Array<{ id: string }>>("/dashboard/attention")) ?? [],
    enabled: isOperator,
    staleTime: 60_000,
    retry: false,
  });

  const { data: summary } = useQuery<{ failedJobs24h?: Array<{ id: number }> }>({
    queryKey: ["dashboard-summary"],
    queryFn: async () =>
      (await api.get<{ failedJobs24h?: Array<{ id: number }> }>("/dashboard/summary")) ?? {},
    enabled: isOperator,
    staleTime: 60_000,
    retry: false,
  });

  const triageCount =
    (Array.isArray(attentionItems) ? attentionItems.length : 0) +
    (Array.isArray(summary?.failedJobs24h) ? summary.failedJobs24h.length : 0);

  const initials = user?.name
    ? user.name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : (user?.email?.[0]?.toUpperCase() ?? "U");
  const role =
    user?.roles?.reduce(
      (highest, current) =>
        (ROLE_HIERARCHY[current as Role] ?? 0) >
        (ROLE_HIERARCHY[highest as Role] ?? 0)
          ? current
          : highest,
      "",
    ) ?? "";

  const userWeight = Math.max(
    ...(user?.roles ?? []).map((r) => ROLE_HIERARCHY[r as Role] ?? 0),
    0,
  );
  const visibleGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      const minW = item.minRole ? (ROLE_HIERARCHY[item.minRole] ?? 0) : 0;
      return minW <= userWeight;
    }),
  })).filter((g) => g.items.length > 0);

  return (
    <TooltipProvider delayDuration={0}>
      <div className="flex flex-col h-full">
        {/* Logo */}
        <div
          className={cn(
            "h-14 flex items-center border-b border-border shrink-0",
            collapsed ? "justify-center px-0" : "px-5",
          )}
        >
          <div
            className={cn(
              "flex items-center min-w-0",
              collapsed ? "justify-center" : "gap-2.5",
            )}
          >
            <BrandMark size="sm" />
            {!collapsed && (
              <div className="min-w-0 leading-tight">
                <span className="font-bold text-sm tracking-tight truncate block text-foreground">
                  Bedrock Forge
                </span>
                <span className="text-xs text-muted-foreground truncate block">
                  Ops Console
                </span>
              </div>
            )}
          </div>
        </div>

        <nav
          aria-label="Main navigation"
          className={cn(
            "flex-1 py-2.5 overflow-y-auto",
            collapsed ? "px-0 scrollbar-none" : "px-3 sidebar-scrollbar",
          )}
        >
          {visibleGroups.map((group, gi) => {
            const isSectionCollapsed =
              !collapsed && collapsedNavSections.includes(group.label);

            return (
              <div key={group.label}>
                {gi > 0 && (
                  <Separator
                    className={collapsed ? "my-2.5 mx-auto w-6" : "my-2"}
                  />
                )}
                {!collapsed && (
                  <button
                    type="button"
                    onClick={() => toggleNavSection(group.label)}
                    aria-expanded={!isSectionCollapsed}
                    className="flex w-full items-center justify-between px-3 py-1 text-xs font-semibold tracking-tight text-muted-foreground/85 hover:text-foreground transition-colors rounded-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span>{group.label}</span>
                    {isSectionCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
                    )}
                  </button>
                )}
                {!isSectionCollapsed && (
                  <div className={collapsed ? "space-y-1" : "mt-0.5 space-y-0.5"}>
                    {group.items.map((item) => (
                      <NavItem
                        key={item.to}
                        {...item}
                        badgeCount={
                          item.to === "/problems" ? triageCount : undefined
                        }
                        collapsed={collapsed}
                        onNavigate={onNavigate}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <Separator />

        {/* Compact Footer: Role & Version (Account & Theme live in Header Account Menu) */}
        <div
          className={cn(
            "flex items-center py-2.5 w-full shrink-0",
            collapsed ? "justify-center px-0" : "gap-2.5 px-4",
          )}
        >
          <div
            title={user?.name || user?.email || "Operator"}
            className="w-7 h-7 rounded-full bg-primary/12 text-primary flex items-center justify-center text-xs font-semibold shrink-0 ring-1 ring-primary/20"
          >
            {initials}
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium truncate text-foreground">
                {user?.name || user?.email}
              </p>
              <p className="text-xs text-muted-foreground truncate tabular-nums">
                {role ? <span className="capitalize">{role}</span> : "Operator"}
                <span className="opacity-65"> · v{__APP_VERSION__}</span>
              </p>
            </div>
          )}
        </div>
      </div>
    </TooltipProvider>
  );
}

export function Sidebar() {
  const collapsed = useUiStore((s) => s.sidebarCollapsed);

  return (
    <aside
      className={cn(
        "bg-card border-r border-border flex flex-col shrink-0 transition-[width] duration-200 hidden lg:flex",
        collapsed ? "w-16" : "w-60",
      )}
    >
      <SidebarInner collapsed={collapsed} />
    </aside>
  );
}
