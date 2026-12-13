import { api } from "@/lib/api-client";
import type {
  DialogClient,
  DialogProject,
  PaginatedInvoices,
} from "./types";

export const invoicesApi = {
  getInvoices: (params: URLSearchParams): Promise<PaginatedInvoices> =>
    api.get<PaginatedInvoices>(`/invoices?${params}`),

  getClients: (): Promise<{ items: DialogClient[] }> =>
    api.get<{ items: DialogClient[] }>("/clients?limit=100"),

  getClientProjects: (clientId: string): Promise<{ items: DialogProject[] }> =>
    api.get<{ items: DialogProject[] }>(
      `/projects?client_id=${clientId}&limit=100`,
    ),

  generateBulk: (payload: {
    fromYear: number;
    fromMonth: number;
    toYear: number;
    toMonth: number;
  }): Promise<
    Array<{ projectId: number; invoiceNumber?: string; skipped?: string }>
  > => api.post("/invoices/generate-bulk", payload),

  generateForClient: (payload: {
    clientId: number;
    projectIds?: number[];
    fromYear: number;
    fromMonth: number;
    toYear: number;
    toMonth: number;
  }): Promise<
    Array<{ projectId: number; invoiceNumber?: string; skipped?: string }>
  > => api.post("/invoices/generate-client", payload),

  markPaid: (id: number): Promise<unknown> =>
    api.put(`/invoices/${id}/mark-paid`, {}),

  markSent: (id: number): Promise<unknown> =>
    api.put(`/invoices/${id}/mark-sent`, {}),

  deleteInvoice: (id: number): Promise<unknown> =>
    api.delete(`/invoices/${id}`),
};
