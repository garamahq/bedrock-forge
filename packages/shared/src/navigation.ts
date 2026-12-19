import type { Role } from "./roles";

export type NavigationIcon =
  | "LayoutDashboard"
  | "Activity"
  | "Gauge"
  | "ClipboardList"
  | "FolderKanban"
  | "Users"
  | "Server"
  | "Globe"
  | "HardDrive"
  | "ShieldAlert"
  | "Calendar"
  | "AlertTriangle"
  | "Package"
  | "FileText"
  | "Tag"
  | "Settings"
  | "Shield"
  | "ClipboardCheck"
  | "Bell"
  | "FileBarChart";

export interface NavigationPage {
  path: string;
  label: string;
  icon: NavigationIcon;
  section: string;
  minRole?: Role;
  /** Whether to render in the main left sidebar (defaults to true). */
  sidebar?: boolean;
}

export const NAVIGATION_PAGES: NavigationPage[] = [
  {
    path: "/dashboard",
    label: "Dashboard",
    icon: "LayoutDashboard",
    section: "Overview",
    minRole: "maintainer",
  },
  {
    path: "/problems",
    label: "Work Queue",
    icon: "AlertTriangle",
    section: "Overview",
    minRole: "maintainer",
  },
  {
    path: "/projects",
    label: "Projects",
    icon: "FolderKanban",
    section: "Overview",
    minRole: "manager",
  },
  {
    path: "/monitors",
    label: "Monitors",
    icon: "Activity",
    section: "Overview",
    minRole: "manager",
  },
  {
    path: "/activity",
    label: "Activity",
    icon: "ClipboardList",
    section: "Overview",
    minRole: "maintainer",
  },
  {
    path: "/servers",
    label: "Servers",
    icon: "Server",
    section: "Infrastructure",
    minRole: "manager",
  },
  {
    path: "/domains",
    label: "Domains",
    icon: "Globe",
    section: "Infrastructure",
    minRole: "manager",
  },
  {
    path: "/backups",
    label: "Backups",
    icon: "HardDrive",
    section: "Infrastructure",
    minRole: "manager",
  },
  {
    path: "/security",
    label: "Security",
    icon: "ShieldAlert",
    section: "Infrastructure",
    minRole: "manager",
  },
  {
    path: "/maintenance-windows",
    label: "Maintenance",
    icon: "Calendar",
    section: "Infrastructure",
    minRole: "manager",
    sidebar: false,
  },
  {
    path: "/clients",
    label: "Clients",
    icon: "Users",
    section: "Clients & Billing",
    minRole: "manager",
  },
  {
    path: "/invoices",
    label: "Invoices",
    icon: "FileText",
    section: "Clients & Billing",
    minRole: "manager",
  },
  {
    path: "/packages",
    label: "Packages",
    icon: "Package",
    section: "Clients & Billing",
    minRole: "manager",
    sidebar: false,
  },
  {
    path: "/lighthouse",
    label: "Lighthouse",
    icon: "Gauge",
    section: "Clients & Billing",
    minRole: "manager",
    sidebar: false,
  },
  {
    path: "/tags",
    label: "Tags",
    icon: "Tag",
    section: "Clients & Billing",
    minRole: "manager",
    sidebar: false,
  },
  {
    path: "/users",
    label: "Users & Roles",
    icon: "Shield",
    section: "System & Admin",
    minRole: "admin",
  },
  {
    path: "/audit-logs",
    label: "Audit Logs",
    icon: "ClipboardCheck",
    section: "System & Admin",
    minRole: "admin",
    sidebar: false,
  },
  {
    path: "/notifications",
    label: "Notification Channels",
    icon: "Bell",
    section: "System & Admin",
    minRole: "admin",
  },
  {
    path: "/reports",
    label: "Reports",
    icon: "FileBarChart",
    section: "System & Admin",
    minRole: "admin",
    sidebar: false,
  },
  {
    path: "/settings",
    label: "Settings",
    icon: "Settings",
    section: "System & Admin",
  },
];

export const NAVIGATION_SECTIONS = [
  "Overview",
  "Infrastructure",
  "Clients & Billing",
  "System & Admin",
] as const;
