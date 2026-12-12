import React, { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ChevronDown, ChevronUp, Globe, Shield, Type } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { monitorsApi } from "../api";
import {
  MONITOR_INTERVALS,
  monitorSchema,
  type Monitor,
  type MonitorEnvironmentOption,
  type MonitorForm,
} from "../types";

function AdvancedChecksSection({
  values,
  onChange,
}: {
  values: Partial<MonitorForm>;
  onChange: (field: keyof MonitorForm, value: unknown) => void;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border border-border/75 bg-card overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium bg-muted/50 hover:bg-muted transition-colors"
      >
        <span>Advanced checks</span>
        {open ? (
          <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
        )}
      </button>
      {open && (
        <div className="px-3 py-3 space-y-4 text-sm">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5" />
                SSL certificate check
              </Label>
              <Switch
                checked={!!values.check_ssl}
                onCheckedChange={(v) => onChange("check_ssl", v)}
              />
            </div>
            {values.check_ssl && (
              <div className="ml-5 space-y-1">
                <Label className="text-xs text-muted-foreground">
                  Alert when expiring within (days) — leave blank to disable
                </Label>
                <Input
                  type="number"
                  min={1}
                  max={365}
                  placeholder="e.g. 30"
                  className="text-xs w-32"
                  value={values.ssl_alert_days ?? ""}
                  onChange={(e) =>
                    onChange(
                      "ssl_alert_days",
                      e.target.value === "" ? null : Number(e.target.value),
                    )
                  }
                />
              </div>
            )}
          </div>
          <div className="flex items-center justify-between">
            <Label className="flex items-center gap-1.5">
              <Globe className="h-3.5 w-3.5" />
              DNS resolution check
            </Label>
            <Switch
              checked={!!values.check_dns}
              onCheckedChange={(v) => onChange("check_dns", v)}
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="flex items-center gap-1.5">
                <Type className="h-3.5 w-3.5" />
                Content keyword check
              </Label>
              <Switch
                checked={!!values.check_keyword}
                onCheckedChange={(v) => onChange("check_keyword", v)}
              />
            </div>
            {values.check_keyword && (
              <div className="ml-5">
                <Input
                  placeholder="Keyword to search in page body…"
                  className="text-xs"
                  value={values.keyword ?? ""}
                  onChange={(e) => onChange("keyword", e.target.value)}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function CreateMonitorDialog({
  open,
  onOpenChange,
  environments,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  environments: MonitorEnvironmentOption[];
  onSuccess: () => void;
}): React.ReactElement {
  const {
    handleSubmit,
    setValue,
    watch,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<MonitorForm>({
    resolver: zodResolver(monitorSchema),
    defaultValues: {
      interval_seconds: 60,
      check_ssl: false,
      check_dns: false,
      check_keyword: false,
    },
  });
  const watchedValues = watch();

  async function onSubmit(data: MonitorForm) {
    try {
      await monitorsApi.createMonitor(data);
      toast({ title: "Monitor created" });
      reset();
      onSuccess();
      onOpenChange(false);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Create failed. Please try again.";
      setError("root", { message });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New Monitor</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-1">
            <Label>Environment *</Label>
            <Select
              onValueChange={(v) => setValue("environment_id", Number(v))}
            >
              <SelectTrigger>
                <SelectValue placeholder="Select environment…" />
              </SelectTrigger>
              <SelectContent>
                {environments.map((e) => (
                  <SelectItem key={e.id} value={e.id.toString()}>
                    {e.project.name} — {e.url}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.environment_id && (
              <p className="text-xs text-destructive">
                {errors.environment_id.message}
              </p>
            )}
          </div>
          <div className="space-y-1">
            <Label>Check interval</Label>
            <Select
              defaultValue="60"
              onValueChange={(v) => setValue("interval_seconds", Number(v))}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MONITOR_INTERVALS.map((i) => (
                  <SelectItem key={i.value} value={i.value}>
                    {i.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <AdvancedChecksSection
            values={watchedValues}
            onChange={(field, value) =>
              setValue(field as keyof MonitorForm, value as never)
            }
          />
          {errors.keyword && (
            <p className="text-xs text-destructive">{errors.keyword.message}</p>
          )}
          <DialogFooter>
            {errors.root && (
              <p className="text-xs text-destructive w-full text-left">
                {errors.root.message}
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Creating…" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function EditMonitorDialog({
  monitor,
  onOpenChange,
  onSave,
}: {
  monitor: Monitor | null;
  onOpenChange: (o: boolean) => void;
  onSave: (id: number, data: Partial<MonitorForm>) => void;
}): React.ReactElement | null {
  const [interval, setInterval] = useState(
    String(monitor?.interval_seconds ?? 60),
  );
  const [checkSsl, setCheckSsl] = useState(monitor?.check_ssl ?? false);
  const [sslAlertDays, setSslAlertDays] = useState<number | null>(
    monitor?.ssl_alert_days ?? null,
  );
  const [checkDns, setCheckDns] = useState(monitor?.check_dns ?? false);
  const [checkKeyword, setCheckKeyword] = useState(
    monitor?.check_keyword ?? false,
  );
  const [keyword, setKeyword] = useState(monitor?.keyword ?? "");
  if (!monitor) return null;
  return (
    <Dialog open={!!monitor} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit Monitor</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1">
            <Label>URL</Label>
            <p className="text-sm font-mono text-muted-foreground truncate">
              {monitor.environment.url}
            </p>
          </div>
          <div className="space-y-1">
            <Label>Check interval</Label>
            <Select value={interval} onValueChange={setInterval}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MONITOR_INTERVALS.map((i) => (
                  <SelectItem key={i.value} value={i.value}>
                    {i.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <AdvancedChecksSection
            values={{
              check_ssl: checkSsl,
              ssl_alert_days: sslAlertDays,
              check_dns: checkDns,
              check_keyword: checkKeyword,
              keyword,
            }}
            onChange={(field, value) => {
              if (field === "check_ssl") setCheckSsl(value as boolean);
              else if (field === "ssl_alert_days")
                setSslAlertDays(value as number | null);
              else if (field === "check_dns") setCheckDns(value as boolean);
              else if (field === "check_keyword")
                setCheckKeyword(value as boolean);
              else if (field === "keyword") setKeyword(value as string);
            }}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={() =>
              onSave(monitor.id, {
                interval_seconds: Number(interval),
                check_ssl: checkSsl,
                ssl_alert_days: sslAlertDays,
                check_dns: checkDns,
                check_keyword: checkKeyword,
                keyword: keyword || null,
              })
            }
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
