import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuthStore } from "@/store/auth.store";
import { PageHeader } from "@/components/crud";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Key,
  Cloud,
  RefreshCw,
  Puzzle,
  Database,
  CircleDollarSign,
  Settings as SettingsIcon,
} from "lucide-react";

import { AccountTab } from "./settings/AccountTab";
import { IntegrationsTab } from "./settings/IntegrationsTab";
import { AutomationTab } from "./settings/AutomationTab";
import { PluginsTab } from "./settings/PluginsTab";
import { BackupTab } from "./settings/BackupTab";
import { AdvancedTab } from "./settings/AdvancedTab";
import { BillingTab } from "./settings/BillingTab";
import { Label } from "@/components/ui/label";

const VALID_TABS = [
  "account",
  "integrations",
  "automation",
  "plugins",
  "billing",
  "system-backup",
  "advanced",
];

const TAB_ALIASES: Record<string, string> = {
  backup: "system-backup",
  backups: "system-backup",
  storage: "integrations",
  gdrive: "integrations",
  "google-drive": "integrations",
};

export function SettingsPage() {
  const { tab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();

  const resolveTab = (raw?: string) => {
    if (!raw) return "account";
    const mapped = TAB_ALIASES[raw.toLowerCase()] || raw.toLowerCase();
    return VALID_TABS.includes(mapped) ? mapped : "account";
  };

  const [activeTab, setActiveTab] = useState(() => resolveTab(tab));
  const isAdmin = useAuthStore(
    (s) => s.user?.roles?.includes("admin") ?? false,
  );

  useEffect(() => {
    if (tab) {
      const resolved = resolveTab(tab);
      if (resolved !== activeTab) {
        setActiveTab(resolved);
      }
    }
  }, [tab]);

  const handleTabChange = (newTab: string) => {
    setActiveTab(newTab);
    navigate(`/settings/${newTab}`, { replace: true });
  };

  if (!isAdmin) {
    return (
      <div className="space-y-6 w-full">
        <PageHeader
          title="Settings"
          description="Manage your account profile, password, and two-factor authentication."
          icon={<SettingsIcon className="h-4 w-4" />}
        />
        <AccountTab />
      </div>
    );
  }

  return (
    <div className="space-y-6 w-full">
      <PageHeader
        title="Settings"
        description="Configure platform integrations, automation schedules, custom plugin catalogs, and system backups."
        icon={<SettingsIcon className="h-4 w-4" />}
      />

      <div className="md:hidden max-w-sm space-y-1.5">
        <Label
          htmlFor="settings-area"
          className="text-xs font-medium text-muted-foreground"
        >
          Settings area
        </Label>
        <select
          id="settings-area"
          aria-label="Settings area"
          value={activeTab}
          onChange={(event) => handleTabChange(event.target.value)}
          className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <optgroup label="Account">
            <option value="account">Profile &amp; security</option>
            <option value="integrations">Integrations</option>
          </optgroup>
          <optgroup label="Operations">
            <option value="automation">Automation</option>
            <option value="system-backup">System backup</option>
            <option value="plugins">Custom plugins</option>
          </optgroup>
          <optgroup label="Business">
            <option value="billing">Billing</option>
          </optgroup>
          <optgroup label="System">
            <option value="advanced">Advanced</option>
          </optgroup>
        </select>
      </div>

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList className="hidden md:flex flex-wrap items-center gap-1.5 p-1.5 bg-muted/40 rounded-xl border border-border/50 backdrop-blur-sm">
          <TabsTrigger
            value="account"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:font-semibold"
          >
            <Key className="h-3.5 w-3.5" />
            <span>Account</span>
          </TabsTrigger>
          <TabsTrigger
            value="integrations"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:font-semibold"
          >
            <Cloud className="h-3.5 w-3.5" />
            <span>Integrations</span>
          </TabsTrigger>
          <TabsTrigger
            value="automation"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:font-semibold"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Automation</span>
          </TabsTrigger>
          <TabsTrigger
            value="plugins"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:font-semibold"
          >
            <Puzzle className="h-3.5 w-3.5" />
            <span>Plugins</span>
          </TabsTrigger>
          <TabsTrigger
            value="billing"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:font-semibold"
          >
            <CircleDollarSign className="h-3.5 w-3.5" />
            <span>Billing</span>
          </TabsTrigger>
          <TabsTrigger
            value="system-backup"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:font-semibold"
          >
            <Database className="h-3.5 w-3.5" />
            <span>Backup</span>
          </TabsTrigger>
          <TabsTrigger
            value="advanced"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:font-semibold"
          >
            <SettingsIcon className="h-3.5 w-3.5" />
            <span>Advanced</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="account" className="mt-4">
          <AccountTab />
        </TabsContent>

        <TabsContent value="integrations" className="mt-4">
          <IntegrationsTab />
        </TabsContent>

        <TabsContent value="automation" className="mt-4">
          <AutomationTab />
        </TabsContent>

        <TabsContent value="plugins" className="mt-4">
          <PluginsTab />
        </TabsContent>

        <TabsContent value="billing" className="mt-4">
          <BillingTab />
        </TabsContent>

        <TabsContent value="system-backup" className="mt-4">
          <BackupTab />
        </TabsContent>

        <TabsContent value="advanced" className="mt-4">
          <AdvancedTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
