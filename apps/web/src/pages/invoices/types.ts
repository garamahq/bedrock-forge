export type InvoiceStatus = "draft" | "sent" | "paid" | "overdue" | "cancelled";

export const INVOICE_STATUS_VARIANT: Record<
  InvoiceStatus,
  "default" | "secondary" | "destructive" | "outline"
> = {
  draft: "outline",
  sent: "secondary",
  paid: "default",
  overdue: "destructive",
  cancelled: "outline",
};

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  paid: "Paid",
  overdue: "Overdue",
  cancelled: "Cancelled",
};

export interface Invoice {
  id: number;
  invoice_number: string;
  status: InvoiceStatus;
  total_amount: string;
  hosting_amount: string;
  support_amount: string;
  period_start: string;
  period_end: string;
  due_date: string;
  paid_at: string | null;
  project: { id: number; name: string } | null;
  client: { id: number; name: string } | null;
  hosting_package: { id: number; name: string } | null;
  support_package: { id: number; name: string } | null;
  hosting_package_snapshot: string | null;
  support_package_snapshot: string | null;
}

export interface DialogClient {
  id: number;
  name: string;
}

export interface DialogProject {
  id: number;
  name: string;
  hosting_package: { name: string } | null;
  support_package: { name: string } | null;
}

export interface PaginatedInvoices {
  items: Invoice[];
  total: number;
}

export const INVOICE_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
