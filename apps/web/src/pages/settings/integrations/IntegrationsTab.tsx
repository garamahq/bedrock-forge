import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Github } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { NotificationsPage } from "@/pages/NotificationsPage";
import { GdriveStorage } from "./components/GdriveStorage";
import { CloudflareDns } from "./components/CloudflareDns";
import { PageSpeedIntegration } from "./components/PageSpeedIntegration";
import { GithubIntegration } from "./components/GithubIntegration";

const VALID_SUBTABS = ["messaging", "storage", "cloudflare", "pagespeed", "github"];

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
    <div className="space-y-6 w-full">
      <Tabs value={activeSubtab} onValueChange={handleSubtabChange}>
        <TabsList className="mb-4 flex-wrap h-auto">
          <TabsTrigger value="messaging">Messaging</TabsTrigger>
          <TabsTrigger value="storage">Storage</TabsTrigger>
          <TabsTrigger value="cloudflare">Cloudflare</TabsTrigger>
          <TabsTrigger value="pagespeed">PageSpeed / Lighthouse</TabsTrigger>
          <TabsTrigger value="github" className="gap-1.5">
            <Github className="h-3.5 w-3.5" />
            GitHub
          </TabsTrigger>
        </TabsList>

        <TabsContent value="messaging">
          <NotificationsPage />
        </TabsContent>

        <TabsContent value="storage">
          <GdriveStorage />
        </TabsContent>

        <TabsContent value="cloudflare">
          <CloudflareDns />
        </TabsContent>

        <TabsContent value="pagespeed">
          <PageSpeedIntegration />
        </TabsContent>

        <TabsContent value="github">
          <GithubIntegration />
        </TabsContent>
      </Tabs>
    </div>
  );
}
