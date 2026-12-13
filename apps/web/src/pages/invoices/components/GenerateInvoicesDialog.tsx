import React, { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { invoicesApi } from "../api";
import { INVOICE_MONTHS } from "../types";

const THIS_YEAR = new Date().getFullYear();
const THIS_MONTH = new Date().getMonth() + 1;

export function GenerateInvoicesDialog({
  open,
  onOpenChange,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onSuccess: () => void;
}): React.ReactElement {
  const [mode, setMode] = useState<"bulk" | "client">("bulk");
  const [selectedClientId, setSelectedClientId] = useState("");
  const [selectedProjectIds, setSelectedProjectIds] = useState<number[]>([]);
  const [fromYear, setFromYear] = useState(THIS_YEAR);
  const [fromMonth, setFromMonth] = useState(THIS_MONTH);
  const [toYear, setToYear] = useState(THIS_YEAR);
  const [toMonth, setToMonth] = useState(THIS_MONTH);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const periodIsInvalid = toYear * 12 + toMonth < fromYear * 12 + fromMonth;
  const selectedMonths = periodIsInvalid
    ? 0
    : (toYear - fromYear) * 12 + (toMonth - fromMonth) + 1;

  function clampTo(fy: number, fm: number, ty: number, tm: number) {
    if (ty * 12 + tm < fy * 12 + fm) {
      setToYear(fy);
      setToMonth(fm);
    }
  }

  const { data: clientsData } = useQuery({
    queryKey: ["clients-invoice-dialog"],
    queryFn: invoicesApi.getClients,
    enabled: open,
    staleTime: 60_000,
  });
  const clients = clientsData?.items ?? [];

  const { data: projectsData, isLoading: projectsLoading } = useQuery({
    queryKey: ["projects-for-invoice", selectedClientId],
    queryFn: () => invoicesApi.getClientProjects(selectedClientId),
    enabled: mode === "client" && !!selectedClientId,
  });

  const projects = (projectsData?.items ?? []).filter(
    (p) => p.hosting_package !== null || p.support_package !== null,
  );
  const allSelected =
    projects.length > 0 && selectedProjectIds.length === projects.length;

  function toggleProject(id: number) {
    setSelectedProjectIds((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );
  }

  function toggleAll() {
    if (allSelected) setSelectedProjectIds([]);
    else setSelectedProjectIds(projects.map((p) => p.id));
  }

  function resetState() {
    setMode("bulk");
    setSelectedClientId("");
    setSelectedProjectIds([]);
    setFromYear(THIS_YEAR);
    setFromMonth(THIS_MONTH);
    setToYear(THIS_YEAR);
    setToMonth(THIS_MONTH);
  }

  const periodLabel = `${INVOICE_MONTHS[fromMonth - 1]} ${fromYear}${
    selectedMonths > 1
      ? ` – ${INVOICE_MONTHS[toMonth - 1]} ${toYear} (${selectedMonths} months)`
      : ""
  }`;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      if (mode === "bulk") {
        const results = await invoicesApi.generateBulk({
          fromYear,
          fromMonth,
          toYear,
          toMonth,
        });
        const created = results.filter((r) => r.invoiceNumber).length;
        const skipped = results.filter((r) => r.skipped).length;
        toast({
          title: `Created ${created} invoice(s) for ${periodLabel}${
            skipped > 0 ? `, ${skipped} skipped` : ""
          }`,
        });
      } else {
        if (!selectedClientId) {
          toast({ title: "Select a client", variant: "destructive" });
          return;
        }
        const results = await invoicesApi.generateForClient({
          clientId: Number(selectedClientId),
          ...(selectedProjectIds.length > 0 && {
            projectIds: selectedProjectIds,
          }),
          fromYear,
          fromMonth,
          toYear,
          toMonth,
        });
        const created = results.filter((r) => r.invoiceNumber).length;
        const skipped = results.filter((r) => r.skipped).length;
        toast({
          title: `Created ${created} invoice(s) for ${periodLabel}${
            skipped > 0 ? `, ${skipped} skipped (already exist)` : ""
          }`,
        });
      }
      resetState();
      onSuccess();
      onOpenChange(false);
    } catch {
      toast({ title: "Generation failed", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) resetState();
        onOpenChange(o);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Generate Invoices</DialogTitle>
          <DialogDescription>
            Invoices are calculated as monthly price × number of selected
            months.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setMode("bulk")}
              className={`flex-1 border rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                mode === "bulk"
                  ? "bg-primary text-primary-foreground border-primary"
                  : "hover:bg-accent"
              }`}
            >
              All Projects
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("client");
                setSelectedProjectIds([]);
              }}
              className={`flex-1 border rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                mode === "client"
                  ? "bg-primary text-primary-foreground border-primary"
                  : "hover:bg-accent"
              }`}
            >
              By Client
            </button>
          </div>

          <div className="space-y-3">
            <div className="space-y-1">
              <Label>From</Label>
              <div className="flex gap-2">
                <Select
                  value={String(fromMonth)}
                  onValueChange={(v) => {
                    const m = Number(v);
                    setFromMonth(m);
                    clampTo(fromYear, m, toYear, toMonth);
                  }}
                >
                  <SelectTrigger className="flex-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INVOICE_MONTHS.map((name, i) => (
                      <SelectItem key={i + 1} value={String(i + 1)}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={String(fromYear)}
                  onValueChange={(v) => {
                    const y = Number(v);
                    setFromYear(y);
                    clampTo(y, fromMonth, toYear, toMonth);
                  }}
                >
                  <SelectTrigger className="w-24">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 6 }, (_, i) => THIS_YEAR + 1 - i).map(
                      (y) => (
                        <SelectItem key={y} value={String(y)}>
                          {y}
                        </SelectItem>
                      ),
                    )}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label>To</Label>
              <div className="flex gap-2">
                <Select
                  value={String(toMonth)}
                  onValueChange={(v) => setToMonth(Number(v))}
                >
                  <SelectTrigger className="flex-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INVOICE_MONTHS.map((name, i) => (
                      <SelectItem key={i + 1} value={String(i + 1)}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={String(toYear)}
                  onValueChange={(v) => setToYear(Number(v))}
                >
                  <SelectTrigger className="w-24">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 6 }, (_, i) => THIS_YEAR + 1 - i).map(
                      (y) => (
                        <SelectItem key={y} value={String(y)}>
                          {y}
                        </SelectItem>
                      ),
                    )}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {periodIsInvalid && (
              <p className="text-xs text-destructive">
                &quot;To&quot; must be on or after &quot;From&quot;
              </p>
            )}
            {!periodIsInvalid && selectedMonths > 0 && (
              <p className="text-xs text-muted-foreground">
                {selectedMonths} month{selectedMonths !== 1 ? "s" : ""} selected
              </p>
            )}
          </div>

          {mode === "client" && (
            <>
              <div className="space-y-1">
                <Label htmlFor="gen-client">Client</Label>
                <Select
                  value={selectedClientId}
                  onValueChange={(v) => {
                    setSelectedClientId(v);
                    setSelectedProjectIds([]);
                  }}
                >
                  <SelectTrigger id="gen-client">
                    <SelectValue placeholder="Select client…" />
                  </SelectTrigger>
                  <SelectContent>
                    {clients.map((c) => (
                      <SelectItem key={c.id} value={String(c.id)}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {selectedClientId && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>Projects</Label>
                    {projects.length > 0 && (
                      <button
                        type="button"
                        className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                        onClick={toggleAll}
                      >
                        {allSelected ? "Deselect all" : "Select all"}
                      </button>
                    )}
                  </div>
                  {projectsLoading ? (
                    <p className="text-sm text-muted-foreground py-2">
                      Loading projects…
                    </p>
                  ) : projects.length === 0 ? (
                    <p className="text-sm text-muted-foreground py-2">
                      No invoiceable projects for this client.
                    </p>
                  ) : (
                    <div className="max-h-48 overflow-y-auto rounded-md border divide-y">
                      {projects.map((p) => (
                        <label
                          key={p.id}
                          className="flex items-start gap-3 px-3 py-2.5 cursor-pointer hover:bg-accent/50 transition-colors"
                        >
                          <input
                            type="checkbox"
                            className="mt-0.5 accent-primary"
                            checked={selectedProjectIds.includes(p.id)}
                            onChange={() => toggleProject(p.id)}
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">
                              {p.name}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {[
                                p.hosting_package?.name,
                                p.support_package?.name,
                              ]
                                .filter(Boolean)
                                .join(" · ") || "No packages"}
                            </p>
                          </div>
                        </label>
                      ))}
                    </div>
                  )}
                  {selectedProjectIds.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {selectedProjectIds.length} project
                      {selectedProjectIds.length !== 1 ? "s" : ""} selected
                    </p>
                  )}
                </div>
              )}
            </>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                resetState();
                onOpenChange(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting || periodIsInvalid}>
              {isSubmitting ? "Generating…" : "Generate"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
