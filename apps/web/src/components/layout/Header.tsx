import { useEffect, useState } from "react";
import { useLocation, useNavigate, Link } from "react-router-dom";
import {
  PanelLeftClose,
  PanelLeft,
  Menu,
  Search,
  Bell,
  ChevronDown,
  LogOut,
  Moon,
  Sun,
  Settings,
  Radio,
  WifiOff,
  RefreshCw,
} from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@/store/auth.store";
import { useUiStore } from "@/store/ui.store";
import { api } from "@/lib/api-client";
import { getSocket } from "@/lib/websocket";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { SidebarInner } from "./Sidebar";
import { ActionCenter } from "@/components/ActionCenter";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import {
  NAVIGATION_PAGES,
  ROLE_HIERARCHY,
  ROLES,
  WS_EVENTS,
  hasMinimumRole,
  type Role,
} from "@bedrock-forge/shared";
import { toast } from "@/hooks/use-toast";

const ROUTE_LABELS: Record<string, string> = {
  ...Object.fromEntries(
    NAVIGATION_PAGES.map((page) => [page.path.slice(1), page.label]),
  ),
  inbox: "Notification Inbox",
};

type WsStatus = "connected" | "reconnecting" | "disconnected";

function WsStatusDot() {
  const [status, setStatus] = useState<WsStatus>("disconnected");

  useEffect(() => {
    const socket = getSocket();
    if (socket.connected) setStatus("connected");

    const onConnect = () => setStatus("connected");
    const onDisconnect = () => setStatus("disconnected");
    const onReconnecting = () => setStatus("reconnecting");

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("reconnect_attempt", onReconnecting);

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("reconnect_attempt", onReconnecting);
    };
  }, []);

  const label =
    status === "connected"
      ? "WebSocket connected"
      : status === "reconnecting"
        ? "WebSocket reconnecting…"
        : "WebSocket disconnected";

  const statusText =
    status === "reconnecting"
      ? "Reconnecting"
      : status === "disconnected"
        ? "Offline"
        : "Live";

  return (
    <span
      title={label}
      aria-label={label}
      className="inline-flex items-center gap-1.5 px-2 text-xs font-medium text-muted-foreground shrink-0 whitespace-nowrap select-none"
    >
      {status === "connected" ? (
        <Radio className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
      ) : status === "reconnecting" ? (
        <RefreshCw className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
      ) : (
        <WifiOff className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
      )}
      <span
        className={
          status === "reconnecting"
            ? "text-warning hidden sm:inline"
            : status === "connected"
              ? "text-muted-foreground hidden sm:inline"
              : "text-muted-foreground"
        }
      >
        {statusText}
      </span>
    </span>
  );
}

function formatSegmentLabel(segment: string): string {
  return (
    ROUTE_LABELS[segment] ??
    segment
      .split("-")
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ")
  );
}

function Breadcrumb() {
  const location = useLocation();
  const segments = location.pathname.split("/").filter(Boolean);
  const resourceType = ["projects", "clients", "servers"].includes(
    segments[0] ?? "",
  )
    ? segments[0]
    : null;
  const resourceId =
    segments[1] && /^\d+$/.test(segments[1]) ? segments[1] : null;
  const { data: resource } = useQuery<{ name?: string }>({
    queryKey: ["breadcrumb-resource", resourceType, resourceId],
    queryFn: () => api.get(`/${resourceType}/${resourceId}`),
    enabled: Boolean(resourceType && resourceId),
    staleTime: 5 * 60_000,
  });

  const showHomeRoot = segments.length > 0 && segments[0] !== "dashboard";
  const leafTitle =
    segments.length === 0
      ? "Dashboard"
      : segments.length >= 2 && resourceId === segments[1]
        ? (resource?.name ?? formatSegmentLabel(segments[0]))
        : formatSegmentLabel(segments[segments.length - 1]);

  useDocumentTitle(leafTitle);

  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex items-center gap-1.5 text-sm list-none m-0 p-0 min-w-0">
        {showHomeRoot && (
          <li className="flex items-center gap-1.5 shrink-0">
            <Link
              to="/dashboard"
              className="whitespace-nowrap text-muted-foreground hover:text-foreground hover:underline transition-colors"
            >
              Dashboard
            </Link>
            <span
              className="text-muted-foreground/50 shrink-0"
              aria-hidden="true"
            >
              /
            </span>
          </li>
        )}
        {segments.map((segment, i) => {
          const crumb =
            i === 1 && resourceId === segment
              ? (resource?.name ??
                `${formatSegmentLabel(segments[0])} details`)
              : formatSegmentLabel(segment);
          const to = `/${segments.slice(0, i + 1).join("/")}`;
          const isCurrent = i === segments.length - 1;
          return (
            <li
              key={i}
              className={`flex items-center gap-1.5 ${isCurrent ? "min-w-0" : "shrink-0"}`}
            >
              {i > 0 && (
                <span
                  className="text-muted-foreground/50 shrink-0"
                  aria-hidden="true"
                >
                  /
                </span>
              )}
              {isCurrent ? (
                <span
                  aria-current="page"
                  className="truncate max-w-[140px] sm:max-w-[240px] lg:max-w-[340px] font-semibold text-foreground"
                >
                  {crumb}
                </span>
              ) : (
                <Link
                  to={to}
                  className="whitespace-nowrap text-muted-foreground hover:text-foreground hover:underline transition-colors"
                >
                  {crumb}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

interface InboxItem {
  id: number;
  type: string;
  title: string;
  message: string;
  is_read: boolean;
  action_url?: string | null;
  created_at: string;
}

function NotificationBell() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const isAdmin = useAuthStore((s) => s.user?.roles?.includes("admin") ?? false);
  const [open, setOpen] = useState(false);

  const { data: unreadData } = useQuery<{ count: number }>({
    queryKey: ["notifications-unread", userId],
    queryFn: () => api.get("/notifications/inbox/unread-count"),
    enabled: userId !== null,
    refetchInterval: 30_000,
  });

  useEffect(() => {
    if (userId === null) return;
    const socket = getSocket();
    const onNewNotification = () => {
      void queryClient.invalidateQueries({
        queryKey: ["notifications-unread", userId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["notifications-inbox-preview", userId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["notifications-inbox"],
      });
      void api
        .get<{ data: InboxItem[] }>("/notifications/inbox?limit=1&unread=true")
        .then((res) => {
          const latest = res?.data?.[0];
          if (!latest) return;
          const isUrgent =
            latest.type.includes("critical") ||
            latest.type.includes("incident") ||
            latest.type.includes("attack") ||
            latest.type.includes("webshell") ||
            latest.type === "monitor.down";
          if (isUrgent) {
            toast({
              title: latest.title,
              description: latest.message,
              variant: "destructive",
            });
          }
        })
        .catch(() => {
          // Best-effort live toast preview; bell badge updates via query invalidation
        });
    };

    socket.on(WS_EVENTS.NOTIFICATION_NEW, onNewNotification);
    return () => {
      socket.off(WS_EVENTS.NOTIFICATION_NEW, onNewNotification);
    };
  }, [userId, queryClient]);

  const { data: inboxData } = useQuery<{ data: InboxItem[] }>({
    queryKey: ["notifications-inbox-preview", userId],
    queryFn: () => api.get("/notifications/inbox?limit=10"),
    enabled: open && userId !== null,
    staleTime: 10_000,
  });

  const markAllMutation = useMutation({
    mutationFn: () => api.post("/notifications/inbox/read-all", {}),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["notifications-unread", userId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["notifications-inbox-preview", userId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["notifications-inbox"],
      });
    },
    onError: () => {
      toast({
        title: "Could not mark all notifications as read",
        variant: "destructive",
      });
    },
  });

  const markOneMutation = useMutation({
    mutationFn: (id: number) =>
      api.post(`/notifications/inbox/${id}/read`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["notifications-unread", userId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["notifications-inbox-preview", userId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["notifications-inbox"],
      });
    },
    onError: () => {
      toast({
        title: "Could not mark notification as read",
        variant: "destructive",
      });
    },
  });

  const handleOpenNotification = (item: InboxItem) => {
    if (!item.is_read) {
      markOneMutation.mutate(item.id);
    }
    setOpen(false);
    navigate(item.action_url || "/inbox");
  };

  const unread = userId !== null ? (unreadData?.count ?? 0) : 0;
  const items = userId !== null ? (inboxData?.data ?? []) : [];

  const relTime = (iso: string) => {
    const diff = Date.now() - new Date(iso).getTime();
    if (diff < 60_000) return "just now";
    if (diff < 3600_000) return `${Math.floor(diff / 60_000)}m ago`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3600_000)}h ago`;
    return `${Math.floor(diff / 86_400_000)}d ago`;
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size={unread > 0 ? "sm" : "icon"}
          className={
            unread > 0
              ? "h-9 gap-1.5 px-2.5 rounded-lg border-border/75 bg-background/60 hover:bg-accent/80 shrink-0 whitespace-nowrap"
              : "h-9 w-9 rounded-lg border-border/75 bg-background/60 hover:bg-accent/80 shrink-0"
          }
          aria-label={
            unread > 0 ? `Notifications, ${unread} unread` : "Notifications"
          }
        >
          <Bell className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          {unread > 0 && (
            <Badge
              variant="destructive"
              aria-hidden="true"
              className="h-5 px-1.5 text-xs font-semibold leading-none inline-flex items-center justify-center rounded-full tabular-nums"
            >
              {unread > 99 ? "99+" : unread}
            </Badge>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-80 max-h-[70dvh] overflow-y-auto bf-scrollbar"
      >
        <DropdownMenuLabel className="flex items-center justify-between">
          <span>Notifications</span>
          {unread > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 text-xs text-muted-foreground"
              onClick={() => markAllMutation.mutate()}
              disabled={markAllMutation.isPending}
            >
              Mark all read
            </Button>
          )}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {items.length === 0 ? (
          <div className="py-6 text-center text-sm text-muted-foreground">
            No notifications
          </div>
        ) : (
          items.map((item) => (
            <DropdownMenuItem
              key={item.id}
              onSelect={() => handleOpenNotification(item)}
              className={`flex flex-col items-start gap-0.5 py-2.5 cursor-pointer ${!item.is_read ? "bg-muted/40" : ""}`}
            >
              <div className="flex items-center gap-1.5 w-full">
                {!item.is_read && (
                  <span className="h-1.5 w-1.5 rounded-full bg-primary shrink-0" />
                )}
                <span
                  className={`text-sm font-medium truncate flex-1 ${!item.is_read ? "" : "pl-3"}`}
                >
                  {item.title}
                </span>
                <span className="text-xs text-muted-foreground shrink-0">
                  {relTime(item.created_at)}
                </span>
              </div>
              <p className="text-xs text-muted-foreground line-clamp-2 pl-3">
                {item.message}
              </p>
            </DropdownMenuItem>
          ))
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          asChild
          className="justify-center text-xs font-medium text-primary py-2.5 cursor-pointer"
        >
          <Link to="/inbox">Open Notification Inbox</Link>
        </DropdownMenuItem>
        {isAdmin && (
          <DropdownMenuItem
            asChild
            className="justify-center text-xs text-muted-foreground py-2 cursor-pointer"
          >
            <Link to="/notifications">Notification Channels</Link>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Header({ onOpenSearch }: { onOpenSearch?: () => void }) {
  const { user, logout } = useAuthStore();
  const isOperator = Boolean(
    user?.roles?.some(
      (role) =>
        role in ROLE_HIERARCHY &&
        hasMinimumRole(role as Role, ROLES.MAINTAINER),
    ),
  );
  const { sidebarCollapsed, toggleSidebar, darkMode, toggleDarkMode } =
    useUiStore();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  const initials = user?.name
    ? user.name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : (user?.email?.[0]?.toUpperCase() ?? "U");
  const primaryRole =
    user?.roles?.reduce(
      (highest, current) =>
        (ROLE_HIERARCHY[current as Role] ?? 0) >
        (ROLE_HIERARCHY[highest as Role] ?? 0)
          ? current
          : highest,
      "",
    ) ?? "";

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const handleLogout = async () => {
    try {
      await api.post("/auth/logout", {});
    } catch {
      /* ignore */
    }
    logout();
  };

  return (
    <header className="h-14 border-b border-border flex items-center justify-between px-4 bg-card/95 backdrop-blur-md sticky top-0 z-30 shrink-0 gap-3 transition-colors">
      <div className="flex items-center gap-3 min-w-0 flex-1">
        {/* Mobile sidebar trigger */}
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" className="h-9 w-9 lg:hidden shrink-0">
              <Menu className="h-4 w-4" />
              <span className="sr-only">Open menu</span>
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="p-0 w-72 max-w-[85vw]">
            <SheetHeader className="sr-only">
              <SheetTitle>Navigation</SheetTitle>
            </SheetHeader>
            <SidebarInner
              collapsed={false}
              onNavigate={() => setMobileOpen(false)}
            />
          </SheetContent>
        </Sheet>

        {/* Desktop collapse toggle */}
        <Button
          variant="ghost"
          size="icon"
          className="h-9 w-9 hidden lg:flex shrink-0"
          onClick={toggleSidebar}
          aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {sidebarCollapsed ? (
            <PanelLeft className="h-4 w-4" aria-hidden="true" />
          ) : (
            <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>

        <Breadcrumb />
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <WsStatusDot />
        {isOperator && <ActionCenter />}
        <NotificationBell />
        {onOpenSearch && (
          <Button
            variant="outline"
            size="sm"
            onClick={onOpenSearch}
            className="flex h-9 w-9 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border-border/75 bg-background/60 px-0 text-muted-foreground hover:bg-accent/80 hover:text-foreground md:w-52 lg:w-60 md:justify-between md:gap-2.5 md:px-3 md:text-xs transition-[background-color,border-color,color] shadow-2xs"
            aria-label="Search pages, projects, and operations"
            title="Search"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Search className="h-3.5 w-3.5 shrink-0 opacity-75" />
              <span className="sr-only md:not-sr-only truncate whitespace-nowrap text-muted-foreground">
                Search…
              </span>
            </span>
            <kbd className="shrink-0 whitespace-nowrap hidden rounded border border-border/80 bg-muted px-1.5 py-0.5 font-mono text-xs font-medium text-muted-foreground md:inline-flex">
              {typeof navigator !== "undefined" &&
              /Mac|iPod|iPhone|iPad/i.test(navigator.platform || "")
                ? "⌘K"
                : "Ctrl K"}
            </kbd>
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Account menu"
              className="h-9 gap-2 px-2 rounded-lg border border-transparent hover:border-border/60 hover:bg-accent/70"
            >
              <span className="h-6.5 w-6.5 rounded-full bg-primary/15 text-primary flex items-center justify-center text-xs font-semibold shrink-0">
                {initials}
              </span>
              <span className="hidden sm:inline-block max-w-[120px] truncate text-xs font-medium text-foreground">
                {user?.name || user?.email || "Account"}
              </span>
              <ChevronDown
                className="h-3.5 w-3.5 text-muted-foreground hidden sm:block"
                aria-hidden="true"
              />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel className="font-normal">
              <div className="flex flex-col space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold leading-none truncate">
                    {user?.name || "User"}
                  </p>
                  {primaryRole && (
                    <Badge
                      variant="secondary"
                      className="text-xs px-1.5 py-0 capitalize"
                    >
                      {primaryRole}
                    </Badge>
                  )}
                </div>
                {user?.email && (
                  <p className="text-xs leading-none text-muted-foreground truncate">
                    {user.email}
                  </p>
                )}
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={toggleDarkMode}
              className="cursor-pointer gap-2"
            >
              {darkMode ? (
                <Sun className="h-4 w-4 text-muted-foreground" />
              ) : (
                <Moon className="h-4 w-4 text-muted-foreground" />
              )}
              <span>{darkMode ? "Light mode" : "Dark mode"}</span>
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="cursor-pointer gap-2">
              <Link to="/settings">
                <Settings className="h-4 w-4 text-muted-foreground" />
                <span>Account Settings</span>
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={handleLogout}
              className="cursor-pointer gap-2 text-destructive focus:text-destructive"
            >
              <LogOut className="h-4 w-4" />
              <span>Sign out</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
