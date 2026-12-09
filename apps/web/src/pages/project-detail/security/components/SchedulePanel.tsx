import React, { useState } from "react";
import { Clock, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { SecuritySchedule } from "../types";

const DEFAULT_SCHEDULE_FORM: SecuritySchedule = {
  scan_types: [
    "WP_AUDIT",
    "PROJECT_MALWARE",
    "BACKDOOR_SEARCH",
    "PLUGIN_AUDIT",
  ],
  frequency: "daily",
  hour: 2,
  minute: 0,
  enabled: true,
  notify_enabled: false,
  notify_threshold: "high",
};

interface SchedulePanelProps {
  scheduleData: SecuritySchedule | null | undefined;
  isLoading: boolean;
  isSaving: boolean;
  isDeleting: boolean;
  onSave: (form: SecuritySchedule) => Promise<unknown>;
  onDelete: () => Promise<unknown>;
}

export function SchedulePanel({
  scheduleData,
  isLoading,
  isSaving,
  isDeleting,
  onSave,
  onDelete,
}: SchedulePanelProps): React.ReactElement {
  const [draftForm, setDraftForm] = useState<SecuritySchedule | null>(null);
  const scheduleForm = draftForm ?? scheduleData ?? DEFAULT_SCHEDULE_FORM;

  const updateForm = (updater: (current: SecuritySchedule) => SecuritySchedule) => {
    setDraftForm((prev) => updater(prev ?? scheduleData ?? DEFAULT_SCHEDULE_FORM));
  };

  const handleSave = async () => {
    await onSave(scheduleForm);
    setDraftForm(null);
  };

  const handleDelete = async () => {
    await onDelete();
    setDraftForm({ ...DEFAULT_SCHEDULE_FORM, enabled: false });
  };

  return (
    <Card className="border-border/50 shadow-sm">
      <CardHeader>
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Clock className="h-4 w-4 text-primary" />
          Scan Schedule Settings
        </CardTitle>
        <CardDescription className="text-xs">
          Automate routine audits to capture configuration drift, malware
          uploads, or backdoor insertions.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="py-6 text-center text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin mx-auto text-primary" />
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <Label
                  htmlFor="sched-enabled"
                  className="text-xs font-semibold text-foreground cursor-pointer"
                >
                  Enable Automated Scans
                </Label>
                <Switch
                  id="sched-enabled"
                  checked={scheduleForm.enabled}
                  onCheckedChange={(v) =>
                    updateForm((f) => ({ ...f, enabled: v }))
                  }
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium text-muted-foreground">
                    Frequency
                  </Label>
                  <Select
                    value={scheduleForm.frequency}
                    disabled={!scheduleForm.enabled}
                    onValueChange={(v) =>
                      updateForm((f) => ({
                        ...f,
                        frequency: v as SecuritySchedule["frequency"],
                      }))
                    }
                  >
                    <SelectTrigger className="h-9 bg-background text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="daily">Daily</SelectItem>
                      <SelectItem value="weekly">Weekly</SelectItem>
                      <SelectItem value="monthly">Monthly</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-medium text-muted-foreground">
                    Hour (UTC)
                  </Label>
                  <Input
                    type="number"
                    min={0}
                    max={23}
                    value={scheduleForm.hour}
                    disabled={!scheduleForm.enabled}
                    onChange={(e) =>
                      updateForm((f) => ({
                        ...f,
                        hour: Math.min(23, Math.max(0, Number(e.target.value))),
                      }))
                    }
                    className="h-9 bg-background text-xs font-mono"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between border-t pt-3.5">
                <Label
                  htmlFor="sched-notify"
                  className="text-xs font-semibold text-foreground cursor-pointer"
                >
                  Send Alerts on Findings
                </Label>
                <Switch
                  id="sched-notify"
                  disabled={!scheduleForm.enabled}
                  checked={scheduleForm.notify_enabled}
                  onCheckedChange={(v) =>
                    updateForm((f) => ({ ...f, notify_enabled: v }))
                  }
                />
              </div>

              {scheduleForm.notify_enabled && (
                <div className="space-y-1.5 animate-fadeIn">
                  <Label className="text-xs font-medium text-muted-foreground">
                    Notification Threshold
                  </Label>
                  <Select
                    value={scheduleForm.notify_threshold}
                    disabled={!scheduleForm.enabled}
                    onValueChange={(v) =>
                      updateForm((f) => ({ ...f, notify_threshold: v }))
                    }
                  >
                    <SelectTrigger className="h-9 bg-background text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {["critical", "high", "medium", "low", "info"].map(
                        (t) => (
                          <SelectItem key={t} value={t}>
                            {t.toUpperCase()} and above
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="space-y-4 flex flex-col justify-between border-t md:border-t-0 md:border-l md:pl-6 pt-4 md:pt-0">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-muted-foreground">
                  Scan Types Included
                </Label>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {[
                    "WP_AUDIT",
                    "PROJECT_MALWARE",
                    "BACKDOOR_SEARCH",
                    "PLUGIN_AUDIT",
                  ].map((type) => {
                    const label =
                      type === "WP_AUDIT"
                        ? "WP Config & Core"
                        : type === "PROJECT_MALWARE"
                          ? "Malware Signature"
                          : type === "BACKDOOR_SEARCH"
                            ? "PHP Backdoor Check"
                            : "Plugin Vulnerabilities";
                    return (
                      <label
                        key={type}
                        className="flex items-center gap-2 cursor-pointer p-1.5 rounded border border-border/30 bg-muted/10"
                      >
                        <input
                          type="checkbox"
                          checked={scheduleForm.scan_types.includes(type)}
                          disabled={!scheduleForm.enabled}
                          onChange={() =>
                            updateForm((f) => ({
                              ...f,
                              scan_types: f.scan_types.includes(type)
                                ? f.scan_types.filter((x) => x !== type)
                                : [...f.scan_types, type],
                            }))
                          }
                          className="rounded accent-primary"
                        />
                        <span className="text-[11px] truncate">{label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t pt-4">
                {scheduleData && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={isDeleting}
                    onClick={() => void handleDelete()}
                  >
                    Delete Schedule
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={isSaving || scheduleForm.scan_types.length === 0}
                  onClick={() => void handleSave()}
                >
                  {isSaving ? "Saving..." : "Save Schedule"}
                </Button>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
