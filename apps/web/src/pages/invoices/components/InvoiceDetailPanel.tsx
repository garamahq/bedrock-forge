import React from "react";
import { Package } from "lucide-react";
import type { Invoice } from "../types";
import { fmtInvoiceDate } from "../utils";

export function InvoiceDetailPanel({
  inv,
  formatMoney,
}: {
  inv: Invoice;
  formatMoney: (amount: string | number) => string;
}): React.ReactElement {
  const hostingName =
    inv.hosting_package?.name ?? inv.hosting_package_snapshot ?? null;
  const supportName =
    inv.support_package?.name ?? inv.support_package_snapshot ?? null;

  const numMonths = (() => {
    const s = new Date(inv.period_start);
    const e = new Date(inv.period_end);
    return (
      (e.getUTCFullYear() - s.getUTCFullYear()) * 12 +
      (e.getUTCMonth() - s.getUTCMonth()) +
      1
    );
  })();

  const hostingMonthly =
    parseFloat(String(inv.hosting_amount)) > 0
      ? parseFloat(String(inv.hosting_amount)) / numMonths
      : null;
  const supportMonthly =
    parseFloat(String(inv.support_amount)) > 0
      ? parseFloat(String(inv.support_amount)) / numMonths
      : null;

  return (
    <div className="bg-muted/30 border-t px-6 py-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
        <div className="space-y-2">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
            <Package className="h-3.5 w-3.5" />
            Packages
          </p>
          {hostingName ? (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Hosting</span>
              <span className="font-medium truncate">{hostingName}</span>
            </div>
          ) : (
            <p className="text-muted-foreground">No hosting package</p>
          )}
          {supportName ? (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Support</span>
              <span className="font-medium truncate">{supportName}</span>
            </div>
          ) : (
            <p className="text-muted-foreground">No support package</p>
          )}
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            Calculation
          </p>
          {hostingMonthly && (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">
                {formatMoney(hostingMonthly)}/mo × {numMonths}
              </span>
              <span>{formatMoney(inv.hosting_amount)}</span>
            </div>
          )}
          {supportMonthly && (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">
                {formatMoney(supportMonthly)}/mo × {numMonths}
              </span>
              <span>{formatMoney(inv.support_amount)}</span>
            </div>
          )}
          <div className="flex justify-between gap-2 border-t pt-1.5">
            <span className="font-medium">Total</span>
            <span className="font-semibold">
              {formatMoney(inv.total_amount)}
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            Period
          </p>
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">Start</span>
            <span>{fmtInvoiceDate(inv.period_start)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">End</span>
            <span>{fmtInvoiceDate(inv.period_end)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">Due</span>
            <span>{fmtInvoiceDate(inv.due_date)}</span>
          </div>
          {inv.paid_at && (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Paid</span>
              <span className="text-success">{fmtInvoiceDate(inv.paid_at)}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
