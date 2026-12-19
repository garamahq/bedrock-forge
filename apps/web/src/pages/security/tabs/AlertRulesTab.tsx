import React, { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellRing,
  Clock,
  Flame,
  Layers,
  Plus,
  Power,
  Send,
  Server as ServerIcon,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  SECURITY_CATEGORY_META,
  type SecurityFindingCategory,
} from "@bedrock-forge/shared";
import { ActionIconButton } from "@/components/ui/action-icon-button";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/lib/api-client";
import { toast } from "@/hooks/use-toast";
import type { ServerSummary, Severity } from "../types";
import { SEVERITY_LEVELS } from "../constants";

export interface SecurityAlertRule {
  id: number;
  name: string;
  enabled: boolean;
  min_severity: Severity | null;
  categories: string[];
  server_ids: number[];
  channel_ids: number[];
  create_incident: boolean;
  cooldown_minutes: number;
  last_fired_at?: string | null;
  created_at: string;
}

interface NotificationChannelSummary {
  id: number;
  name: string;
  type: string;
  active: boolean;
}

const RULE_TEMPLATES: Array<{
  label: string;
  description: string;
  name: string;
  minSeverity: Severity;
  cooldownMinutes: number;
  createIncident: boolean;
  categories: string[];
}> = [
  {
    label: "Critical CVEs, Malware & Hidden Admins",
    description:
      "Instant Telegram/channel alert + incident creation for critical breaches, RCE CVEs, and new admin accounts.",
    name: "Critical Threats, CVEs & Hidden Admins",
    minSeverity: "critical",
    cooldownMinutes: 15,
    createIncident: true,
    categories: [
      "MALWARE",
      "REVERSE_SHELL",
      "SUSPICIOUS_FILES",
      "VULNERABLE_PLUGINS",
      "VULNERABLE_THEMES",
      "COMPOSER_VULNERABILITIES",
      "WORDPRESS_CORE",
      "WP_USERS",
      "WP_DATABASE",
      "EXPOSED_BACKUPS",
    ],
  },
  {
    label: "All High & Critical Plugin / Composer CVEs",
    description:
      "Alerts whenever WPVulnerability, WPScan, or OSV flags a high/critical vulnerability.",
    name: "High & Critical Vulnerability Advisories",
    minSeverity: "high",
    cooldownMinutes: 60,
    createIncident: false,
    categories: [
      "VULNERABLE_PLUGINS",
      "ABANDONED_PLUGINS",
      "VULNERABLE_THEMES",
      "COMPOSER_VULNERABILITIES",
      "WORDPRESS_CORE",
      "CYBERPANEL",
    ],
  },
  {
    label: "Server Brute-Force, SSH & Web Log Attacks",
    description:
      "Monitors server-level SSH anomalies, unauthorized ports, and web attack spikes.",
    name: "Server Intrusion & Web Attack Telemetry",
    minSeverity: "high",
    cooldownMinutes: 30,
    createIncident: true,
    categories: [
      "PROCESS_ANOMALY",
      "DELETED_EXECUTABLE",
      "WEB_LOG_THREATS",
      "FAILED_LOGINS",
      "USERS",
      "LISTENING_PORTS",
    ],
  },
];

const CATEGORY_OPTIONS = (
  Object.entries(SECURITY_CATEGORY_META) as Array<
    [SecurityFindingCategory, { label: string; group: string }]
  >
).map(([id, meta]) => ({ id, label: meta.label, group: meta.group }));

export function AlertRulesTab({ servers }: { servers: ServerSummary[] }) {
  const queryClient = useQueryClient();
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [ruleName, setRuleName] = useState("");
  const [minSeverity, setMinSeverity] = useState<Severity>("high");
  const [cooldownMinutes, setCooldownMinutes] = useState<number>(30);
  const [createIncident, setCreateIncident] = useState<boolean>(false);
  const [selectedChannelIds, setSelectedChannelIds] = useState<number[]>([]);
  const [selectedServerIds, setSelectedServerIds] = useState<number[]>([]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);

  const { data: rules = [], isFetching } = useQuery<SecurityAlertRule[]>({
    queryKey: ["security", "alert-rules"],
    queryFn: () => api.get("/security/alert-rules"),
  });

  const { data: channels = [] } = useQuery<NotificationChannelSummary[]>({
    queryKey: ["notification-channels"],
    queryFn: () => api.get("/notifications/channels"),
  });

  const resetForm = () => {
    setRuleName("");
    setMinSeverity("high");
    setCooldownMinutes(30);
    setCreateIncident(false);
    setSelectedChannelIds([]);
    setSelectedServerIds([]);
    setSelectedCategories([]);
  };

  const applyTemplate = (tpl: (typeof RULE_TEMPLATES)[number]) => {
    setRuleName(tpl.name);
    setMinSeverity(tpl.minSeverity);
    setCooldownMinutes(tpl.cooldownMinutes);
    setCreateIncident(tpl.createIncident);
    setSelectedCategories(tpl.categories);
    const activeTelegramIds = channels
      .filter((c) => c.active && c.type === "telegram")
      .map((c) => c.id);
    if (activeTelegramIds.length > 0 && selectedChannelIds.length === 0) {
      setSelectedChannelIds(activeTelegramIds);
    }
    setCreateDialogOpen(true);
  };

  const createMutation = useMutation({
    mutationFn: (data: Partial<SecurityAlertRule>) =>
      api.post("/security/alert-rules", data),
    onSuccess: () => {
      toast({
        title: "Alert rule created",
        description:
          "Rule has been registered and will dispatch alerts without duplicate noise.",
      });
      setCreateDialogOpen(false);
      resetForm();
      void queryClient.invalidateQueries({
        queryKey: ["security", "alert-rules"],
      });
    },
    onError: (err) => {
      toast({
        title: "Failed to create rule",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const toggleRuleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      api.put(`/security/alert-rules/${id}`, { enabled }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["security", "alert-rules"],
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/security/alert-rules/${id}`),
    onSuccess: () => {
      toast({ title: "Alert rule deleted" });
      void queryClient.invalidateQueries({
        queryKey: ["security", "alert-rules"],
      });
    },
  });

  const toggleArrayItem = <T,>(
    list: T[],
    item: T,
    setter: React.Dispatch<React.SetStateAction<T[]>>,
  ) => {
    setter(
      list.includes(item) ? list.filter((x) => x !== item) : [...list, item],
    );
  };

  const channelMap = new Map(channels.map((c) => [c.id, c]));
  const serverMap = new Map(servers.map((s) => [s.id, s]));

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="bg-card p-4 rounded-xl border border-border/75 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs">
        <div>
          <h3 className="font-semibold text-sm text-foreground flex items-center gap-2">
            <BellRing className="h-4 w-4 text-primary" />
            Security Alert Rules &amp; Telegram Routing
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Route new security findings and CVEs to specific Telegram bots or
            messaging channels with Redis-backed cooldown protection.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button variant="outline" size="sm" className="text-xs h-8" asChild>
            <Link to="/settings/integrations?subtab=messaging">
              <Send className="h-3.5 w-3.5 mr-1.5" />
              Manage Telegram / Channels
            </Link>
          </Button>
          <Button
            size="sm"
            className="text-xs h-8"
            onClick={() => {
              resetForm();
              setCreateDialogOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5 mr-1" />
            Create Alert Rule
          </Button>
        </div>
      </div>

      {/* Quick Start Templates */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {RULE_TEMPLATES.map((tpl) => (
          <button
            key={tpl.name}
            type="button"
            onClick={() => applyTemplate(tpl)}
            className="text-left rounded-xl border border-border/70 bg-card hover:border-primary/50 hover:bg-muted/30 p-3.5 transition-colors space-y-1.5 shadow-2xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-primary shrink-0" />
                {tpl.label}
              </span>
              <Badge variant="outline" className="text-xs capitalize">
                {tpl.minSeverity}+
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {tpl.description}
            </p>
          </button>
        ))}
      </div>

      {/* Rules List */}
      {rules.length === 0 && !isFetching && (
        <div className="text-center py-14 bg-card rounded-xl border border-border/75 text-muted-foreground space-y-2">
          <BellRing className="h-10 w-10 mx-auto opacity-30" />
          <p className="font-semibold text-sm text-foreground">
            No Custom Alert Rules Yet
          </p>
          <p className="text-xs max-w-md mx-auto">
            Click one of the quick templates above or create a custom rule to
            route critical CVEs, malware, and hidden admin detections directly
            to Telegram.
          </p>
        </div>
      )}

      <div className="space-y-3">
        {rules.map((rule) => (
          <div
            key={rule.id}
            className="bg-card p-4 rounded-xl border border-border/75 shadow-2xs flex flex-col sm:flex-row sm:items-start justify-between gap-4"
          >
            <div className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-sm text-foreground">
                  {rule.name}
                </span>
                {rule.enabled ? (
                  <Badge variant="success" className="text-xs">
                    ACTIVE
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="bg-muted text-muted-foreground text-xs"
                  >
                    DISABLED
                  </Badge>
                )}
                {rule.min_severity && (
                  <Badge
                    variant="outline"
                    className="text-xs uppercase font-bold text-foreground"
                  >
                    {rule.min_severity}+
                  </Badge>
                )}
                {rule.create_incident && (
                  <Badge variant="destructive" className="text-xs">
                    AUTO-INCIDENT
                  </Badge>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap text-xs">
                {rule.channel_ids?.length > 0 ? (
                  rule.channel_ids.map((cid) => {
                    const ch = channelMap.get(cid);
                    return (
                      <Badge
                        key={cid}
                        variant="secondary"
                        className="text-xs font-normal"
                      >
                        Channel: {ch ? `${ch.name} (${ch.type})` : `#${cid}`}
                      </Badge>
                    );
                  })
                ) : (
                  <Badge
                    variant="outline"
                    className="text-xs font-normal text-muted-foreground"
                  >
                    All subscribed alert channels
                  </Badge>
                )}

                {rule.server_ids?.length > 0 && (
                  <Badge
                    variant="outline"
                    className="text-xs font-normal gap-1"
                  >
                    <ServerIcon className="h-3 w-3" />
                    {rule.server_ids
                      .map((sid) => serverMap.get(sid)?.name ?? `#${sid}`)
                      .join(", ")}
                  </Badge>
                )}

                {rule.categories?.length > 0 && (
                  <Badge
                    variant="outline"
                    className="text-xs font-normal gap-1"
                  >
                    <Layers className="h-3 w-3" />
                    {rule.categories.length} threat categor
                    {rule.categories.length === 1 ? "y" : "ies"}
                  </Badge>
                )}
              </div>

              <div className="flex items-center gap-4 text-xs text-muted-foreground flex-wrap">
                <span className="flex items-center gap-1">
                  <Clock className="h-3 w-3" /> Cooldown:{" "}
                  {rule.cooldown_minutes}m
                </span>
                {rule.last_fired_at ? (
                  <span className="flex items-center gap-1 text-warning">
                    <Flame className="h-3 w-3" /> Last Fired:{" "}
                    {new Date(rule.last_fired_at).toLocaleString()}
                  </span>
                ) : (
                  <span>Never fired</span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <ActionIconButton
                variant="outline"
                icon={Power}
                label={
                  rule.enabled
                    ? `Disable alert rule ${rule.name}`
                    : `Enable alert rule ${rule.name}`
                }
                tooltip={rule.enabled ? "Disable rule" : "Enable rule"}
                tone={rule.enabled ? "success" : "neutral"}
                onClick={() =>
                  toggleRuleMutation.mutate({
                    id: rule.id,
                    enabled: !rule.enabled,
                  })
                }
              />

              <ActionIconButton
                icon={Trash2}
                label={`Delete alert rule ${rule.name}`}
                tooltip="Delete alert rule"
                tone="destructive"
                onClick={() => deleteMutation.mutate(rule.id)}
              />
            </div>
          </div>
        ))}
      </div>

      {/* Create Rule Dialog */}
      <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create Security Alert Rule</DialogTitle>
            <DialogDescription className="text-xs">
              Choose severity, destination channels (such as Telegram Bot), and
              optional asset/category filters.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1">
              <Label className="text-xs">Rule Name *</Label>
              <Input
                placeholder="e.g. Critical CVE & Malware Telegram Alert"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                className="text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Minimum Severity</Label>
                <Select
                  value={minSeverity}
                  onValueChange={(value) => {
                    const severity = SEVERITY_LEVELS.find(
                      (item) => item === value,
                    );
                    if (severity) setMinSeverity(severity);
                  }}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="critical">Critical Only</SelectItem>
                    <SelectItem value="high">High &amp; Critical</SelectItem>
                    <SelectItem value="medium">
                      Medium, High &amp; Critical
                    </SelectItem>
                    <SelectItem value="low">Low and above</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Cooldown (Minutes)</Label>
                <Input
                  type="number"
                  min={1}
                  max={1440}
                  value={cooldownMinutes}
                  onChange={(e) => setCooldownMinutes(Number(e.target.value))}
                  className="text-xs h-8"
                />
              </div>
            </div>

            {/* Target Channels (Telegram, Slack, Discord, Webhook) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs">
                  Target Alert Channels{" "}
                  <span className="text-muted-foreground font-normal">
                    (leave unchecked to notify all subscribed channels)
                  </span>
                </Label>
              </div>
              {channels.length === 0 ? (
                <p className="text-xs text-muted-foreground rounded-lg border border-border/60 bg-muted/20 p-2.5">
                  No channels created yet.{" "}
                  <Link
                    to="/settings/integrations?subtab=messaging"
                    className="text-primary underline"
                  >
                    Connect a Telegram Bot
                  </Link>{" "}
                  first.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-lg border border-border/70 p-2.5 max-h-32 overflow-y-auto">
                  {channels.map((ch) => (
                    <label
                      key={ch.id}
                      className="flex items-center gap-2 text-xs cursor-pointer"
                    >
                      <Checkbox
                        checked={selectedChannelIds.includes(ch.id)}
                        onCheckedChange={() =>
                          toggleArrayItem(
                            selectedChannelIds,
                            ch.id,
                            setSelectedChannelIds,
                          )
                        }
                      />
                      <span className="truncate font-medium">{ch.name}</span>
                      <Badge
                        variant="outline"
                        className="text-xs px-1.5 py-0 capitalize ml-auto"
                      >
                        {ch.type.replace("_", " ")}
                      </Badge>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Server Scope */}
            {servers.length > 0 && (
              <div className="space-y-1.5">
                <Label className="text-xs">
                  Server Scope{" "}
                  <span className="text-muted-foreground font-normal">
                    (optional — default applies to all servers &amp; websites)
                  </span>
                </Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-lg border border-border/70 p-2.5 max-h-28 overflow-y-auto">
                  {servers.map((srv) => (
                    <label
                      key={srv.id}
                      className="flex items-center gap-2 text-xs cursor-pointer"
                    >
                      <Checkbox
                        checked={selectedServerIds.includes(srv.id)}
                        onCheckedChange={() =>
                          toggleArrayItem(
                            selectedServerIds,
                            srv.id,
                            setSelectedServerIds,
                          )
                        }
                      />
                      <span className="truncate">{srv.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Threat Categories */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs">
                  Threat Categories{" "}
                  <span className="text-muted-foreground font-normal">
                    (
                    {selectedCategories.length === 0
                      ? "all categories"
                      : `${selectedCategories.length} selected`}
                    )
                  </span>
                </Label>
                {selectedCategories.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedCategories([])}
                    className="text-xs text-muted-foreground hover:text-foreground underline"
                  >
                    Clear (all)
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-lg border border-border/70 p-2.5 max-h-36 overflow-y-auto">
                {CATEGORY_OPTIONS.map((cat) => (
                  <label
                    key={cat.id}
                    className="flex items-center gap-2 text-xs cursor-pointer"
                  >
                    <Checkbox
                      checked={selectedCategories.includes(cat.id)}
                      onCheckedChange={() =>
                        toggleArrayItem(
                          selectedCategories,
                          cat.id,
                          setSelectedCategories,
                        )
                      }
                    />
                    <span className="truncate">{cat.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <Checkbox
                id="createIncidentCheck"
                checked={createIncident}
                onCheckedChange={(v) => setCreateIncident(Boolean(v))}
              />
              <Label
                htmlFor="createIncidentCheck"
                className="text-xs cursor-pointer"
              >
                Automatically escalate matched findings into a Correlated
                Security Incident
              </Label>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCreateDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() =>
                createMutation.mutate({
                  name: ruleName.trim() || "Untitled Alert Rule",
                  min_severity: minSeverity,
                  cooldown_minutes: cooldownMinutes,
                  create_incident: createIncident,
                  channel_ids:
                    selectedChannelIds.length > 0
                      ? selectedChannelIds
                      : undefined,
                  server_ids:
                    selectedServerIds.length > 0
                      ? selectedServerIds
                      : undefined,
                  categories:
                    selectedCategories.length > 0
                      ? selectedCategories
                      : undefined,
                  enabled: true,
                })
              }
              disabled={createMutation.isPending || !ruleName.trim()}
            >
              {createMutation.isPending ? "Creating..." : "Create Rule"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
