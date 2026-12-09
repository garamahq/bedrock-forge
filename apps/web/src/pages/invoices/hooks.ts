import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { invoicesApi } from "./api";

export function useInvoicesQueries(options: {
  page: number;
  statusFilter: string;
  yearFilter: string;
  clientFilter: string;
}) {
  const params = new URLSearchParams({
    page: String(options.page),
    limit: "10",
  });
  if (options.statusFilter) params.set("status", options.statusFilter);
  if (options.yearFilter) params.set("year", options.yearFilter);
  if (options.clientFilter) params.set("client_id", options.clientFilter);

  const clientsQuery = useQuery({
    queryKey: ["clients-filter"],
    queryFn: invoicesApi.getClients,
    staleTime: 120_000,
  });

  const invoicesQuery = useQuery({
    queryKey: [
      "invoices",
      options.page,
      options.statusFilter,
      options.yearFilter,
      options.clientFilter,
    ],
    queryFn: () => invoicesApi.getInvoices(params),
  });

  return { clientsQuery, invoicesQuery };
}

export function useInvoicesMutations(onDeleted: () => void) {
  const qc = useQueryClient();

  const markPaidMutation = useMutation({
    mutationFn: (id: number) => invoicesApi.markPaid(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["invoices"] });
      toast({ title: "Invoice marked as paid" });
    },
    onError: () =>
      toast({ title: "Failed to update", variant: "destructive" }),
  });

  const markSentMutation = useMutation({
    mutationFn: (id: number) => invoicesApi.markSent(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["invoices"] });
      toast({ title: "Invoice marked as sent" });
    },
    onError: () =>
      toast({ title: "Failed to update", variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => invoicesApi.deleteInvoice(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["invoices"] });
      onDeleted();
      toast({ title: "Invoice deleted" });
    },
    onError: () => toast({ title: "Delete failed", variant: "destructive" }),
  });

  return { markPaidMutation, markSentMutation, deleteMutation };
}
