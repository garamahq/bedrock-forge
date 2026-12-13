import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  MoreHorizontal,
  RefreshCw,
  Send,
  Trash2,
} from "lucide-react";
import {
  DataTable,
  PageHeader,
  Pagination,
  type Column,
} from "@/components/crud";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { useBillingSettings } from "@/hooks/useBillingSettings";
import { getValidAccessToken } from "@/lib/api-client";
import { GenerateInvoicesDialog } from "./invoices/components/GenerateInvoicesDialog";
import { InvoiceDetailPanel } from "./invoices/components/InvoiceDetailPanel";
import { useInvoicesMutations, useInvoicesQueries } from "./invoices/hooks";
import {
  INVOICE_STATUS_LABEL,
  INVOICE_STATUS_VARIANT,
  type Invoice,
} from "./invoices/types";
import { fmtInvoiceDate, fmtInvoicePeriod } from "./invoices/utils";

const THIS_YEAR = new Date().getFullYear();

export function InvoicesPage() {
  const qc = useQueryClient();
  const { formatMoney } = useBillingSettings();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [yearFilter, setYearFilter] = useState<string>("");
  const [clientFilter, setClientFilter] = useState<string>("");
  const [generateOpen, setGenerateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Invoice | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [downloadingIds, setDownloadingIds] = useState<Record<number, boolean>>(
    {},
  );

  const downloadInvoicePdf = async (id: number, invoiceNumber: string) => {
    setDownloadingIds((prev) => ({ ...prev, [id]: true }));
    try {
      const token = await getValidAccessToken();
      const res = await fetch(`/api/invoices/${id}/pdf`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      if (!res.ok) throw new Error("Failed to download PDF");
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `invoice-${invoiceNumber}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      toast({ title: "Failed to download PDF", variant: "destructive" });
    } finally {
      setDownloadingIds((prev) => ({ ...prev, [id]: false }));
    }
  };

  const { clientsQuery, invoicesQuery } = useInvoicesQueries({
    page,
    statusFilter,
    yearFilter,
    clientFilter,
  });
  const clientsForFilter = clientsQuery.data;
  const { data, isLoading, isError, refetch } = invoicesQuery;

  const { markPaidMutation, markSentMutation, deleteMutation } =
    useInvoicesMutations(() => setDeleteTarget(null));

  const totalPages = data ? Math.ceil(data.total / 10) : 1;

  function toggleExpand(inv: Invoice) {
    setExpandedId((prev) => (prev === inv.id ? null : inv.id));
  }

  const columns: Column<Invoice>[] = [
    {
      header: "",
      headerClassName: "w-8 px-2 py-3",
      className: "w-8 px-2 py-3",
      render: (inv) =>
        expandedId === inv.id ? (
          <ChevronDown className="h-4 w-4 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-4 w-4 text-muted-foreground" />
        ),
    },
    {
      header: "Invoice #",
      render: (inv) => (
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-muted-foreground" />
          <Link
            to={`/invoices/${inv.id}`}
            className="font-mono font-medium text-sm hover:text-primary transition-colors"
          >
            {inv.invoice_number}
          </Link>
        </div>
      ),
    },
    {
      header: "Client",
      render: (inv) => (
        <span className="text-muted-foreground">
          {inv.client?.name ?? "—"}
        </span>
      ),
    },
    {
      header: "Project",
      render: (inv) => <span>{inv.project?.name ?? "—"}</span>,
    },
    {
      header: "Period",
      render: (inv) => (
        <span className="text-muted-foreground text-sm">
          {fmtInvoicePeriod(inv.period_start, inv.period_end)}
        </span>
      ),
    },
    {
      header: "Hosting",
      render: (inv) => <span>{formatMoney(inv.hosting_amount)}</span>,
    },
    {
      header: "Support",
      render: (inv) => <span>{formatMoney(inv.support_amount)}</span>,
    },
    {
      header: "Total",
      render: (inv) => (
        <span className="font-semibold">{formatMoney(inv.total_amount)}</span>
      ),
    },
    {
      header: "Status",
      render: (inv) => (
        <Badge variant={INVOICE_STATUS_VARIANT[inv.status]}>
          {INVOICE_STATUS_LABEL[inv.status]}
        </Badge>
      ),
    },
    {
      header: "Due",
      render: (inv) => (
        <span className="text-muted-foreground text-sm">
          {fmtInvoiceDate(inv.due_date)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader title="Invoices">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setGenerateOpen(true)}
        >
          <RefreshCw className="h-4 w-4 mr-1.5" />
          Generate Invoices
        </Button>
      </PageHeader>

      <div className="flex gap-3 flex-wrap">
        <Select
          value={statusFilter || "all"}
          onValueChange={(v) => {
            setStatusFilter(v === "all" ? "" : v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-36">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            <SelectItem value="draft">Draft</SelectItem>
            <SelectItem value="sent">Sent</SelectItem>
            <SelectItem value="paid">Paid</SelectItem>
            <SelectItem value="overdue">Overdue</SelectItem>
            <SelectItem value="cancelled">Cancelled</SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={yearFilter || "all"}
          onValueChange={(v) => {
            setYearFilter(v === "all" ? "" : v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-28">
            <SelectValue placeholder="Year" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Years</SelectItem>
            {Array.from({ length: 6 }, (_, i) => THIS_YEAR - i).map((y) => (
              <SelectItem key={y} value={String(y)}>
                {y}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={clientFilter || "all"}
          onValueChange={(v) => {
            setClientFilter(v === "all" ? "" : v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-36">
            <SelectValue placeholder="Client" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Clients</SelectItem>
            {(clientsForFilter?.items ?? []).map((c) => (
              <SelectItem key={c.id} value={String(c.id)}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {(statusFilter || yearFilter || clientFilter) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setStatusFilter("");
              setYearFilter("");
              setClientFilter("");
              setPage(1);
            }}
          >
            Clear filters
          </Button>
        )}

        <span className="text-sm text-muted-foreground flex items-center ml-auto">
          {data?.total ?? 0} invoices
        </span>
      </div>

      <DataTable
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        isError={isError}
        onRetry={refetch}
        rowKey={(inv) => inv.id}
        emptyMessage={
          statusFilter || yearFilter || clientFilter
            ? "No invoices match your filters."
            : "No invoices yet."
        }
        emptyDescription={
          statusFilter || yearFilter || clientFilter
            ? "Try adjusting your filters."
            : "Generate your first invoice to get started."
        }
        emptyAction={
          !(statusFilter || yearFilter || clientFilter) ? (
            <Button className="mt-2" onClick={() => setGenerateOpen(true)}>
              Generate Invoices
            </Button>
          ) : undefined
        }
        onRowClick={toggleExpand}
        expandedRowKey={expandedId}
        renderExpandedRow={(inv) => (
          <InvoiceDetailPanel inv={inv} formatMoney={formatMoney} />
        )}
        renderActions={(inv) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                aria-label={`Actions for invoice ${inv.invoice_number}`}
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild>
                <Link to={`/invoices/${inv.id}`} className="flex items-center">
                  <FileText className="h-4 w-4 mr-2" />
                  View Details
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() =>
                  void downloadInvoicePdf(inv.id, inv.invoice_number)
                }
                disabled={downloadingIds[inv.id]}
              >
                <Download className="h-4 w-4 mr-2" />
                {downloadingIds[inv.id] ? "Downloading..." : "Download PDF"}
              </DropdownMenuItem>
              {inv.status === "draft" && (
                <DropdownMenuItem
                  onClick={() => markSentMutation.mutate(inv.id)}
                >
                  <Send className="h-4 w-4 mr-2" />
                  Mark as Sent
                </DropdownMenuItem>
              )}
              {inv.status !== "paid" && inv.status !== "cancelled" && (
                <DropdownMenuItem
                  onClick={() => markPaidMutation.mutate(inv.id)}
                >
                  <CheckCircle2 className="h-4 w-4 mr-2" />
                  Mark as Paid
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => setDeleteTarget(inv)}
              >
                <Trash2 className="h-4 w-4 mr-2" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      />

      <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />

      <GenerateInvoicesDialog
        open={generateOpen}
        onOpenChange={setGenerateOpen}
        onSuccess={() => void qc.invalidateQueries({ queryKey: ["invoices"] })}
      />

      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete Invoice"
        description={`Invoice "${deleteTarget?.invoice_number}" will be permanently deleted.`}
        confirmLabel="Delete"
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
        isPending={deleteMutation.isPending}
      />
    </div>
  );
}
