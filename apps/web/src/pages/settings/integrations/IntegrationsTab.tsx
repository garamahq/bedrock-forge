import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Github, ShieldCheck } from "lucide-react";
import { SecurityFeedsPanel } from "@/components/security/SecurityFeedsPanel";
import { NotificationsPage } from "@/pages/NotificationsPage";
import { GdriveStorage } from "./components/GdriveStorage";
import { CloudflareDns } from "./components/CloudflareDns";
import { PageSpeedIntegration } from "./components/PageSpeedIntegration";
import { GithubIntegration } from "./components/GithubIntegration";

const VALID_SUBTABS = [
  "messaging",
  "security-feeds",
  "storage",
  "cloudflare",
  "pagespeed",
  "github",
];

export function IntegrationsTab() {
  const { tab } = useParams<{ tab?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();

  const resolveSubtab = () => {
    const sub = searchParams.get("subtab") || searchParams.get("section");
    if (sub && VALID_SUBTABS.includes(sub)) {
      return sub;
    }
    if (tab === "storage" || tab === "gdrive" || tab === "google-drive") {
      return "storage";
    }
    if (tab === "security-feeds" || tab === "wpscan") {
      return "security-feeds";
    }
    return "messaging";
  };

  const [activeSubtab, setActiveSubtab] = useState(resolveSubtab);

  useEffect(() => {
    const resolved = resolveSubtab();
    if (resolved !== activeSubtab) {
      setActiveSubtab(resolved);
    }
  }, [tab, searchParams]);

  const handleSubtabChange = (newSubtab: string) => {
    setActiveSubtab(newSubtab);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("subtab", newSubtab);
        return next;
      },
      { replace: true },
    );
  };

  return (
    <div className="space-y-5 w-full">
      <div
        role="group"
        aria-label="Integration providers"
        className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border/60 bg-muted/40 p-1"
      >
        {[
          { id: "messaging", label: "Messaging & Telegram" },
          {
            id: "security-feeds",
            label: "Security Feeds",
            icon: <ShieldCheck className="h-3.5 w-3.5" />,
          },
          { id: "storage", label: "Storage" },
          { id: "cloudflare", label: "Cloudflare" },
          { id: "pagespeed", label: "PageSpeed / Lighthouse" },
          {
            id: "github",
            label: "GitHub",
            icon: <Github className="h-3.5 w-3.5" />,
          },
        ].map((item) => {
          const active = activeSubtab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => handleSubtabChange(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                active
                  ? "bg-background text-primary shadow-2xs border border-border/60"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          );
        })}
      </div>

      {activeSubtab === "messaging" && <NotificationsPage embedded />}
      {activeSubtab === "security-feeds" && <SecurityFeedsPanel />}
      {activeSubtab === "storage" && <GdriveStorage />}
      {activeSubtab === "cloudflare" && <CloudflareDns />}
      {activeSubtab === "pagespeed" && <PageSpeedIntegration />}
      {activeSubtab === "github" && <GithubIntegration />}
    </div>
  );
}
