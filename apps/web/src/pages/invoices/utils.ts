export function fmtInvoiceDate(iso: string): string {
  return new Date(iso).toLocaleDateString();
}

export function fmtInvoicePeriod(start: string, end: string): string {
  const s = new Date(start);
  const e = new Date(end);
  const fmt = (d: Date) =>
    d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
  const startStr = fmt(s);
  const endStr = fmt(e);
  return startStr === endStr ? startStr : `${startStr} – ${endStr}`;
}
