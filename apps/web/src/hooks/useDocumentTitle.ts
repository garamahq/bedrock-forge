import { useEffect } from "react";

const APP_NAME = "Bedrock Forge";

/**
 * Sets the browser tab title to `<title> — Bedrock Forge` (or `Bedrock Forge` when empty).
 */
export function useDocumentTitle(title?: string | null): void {
  useEffect(() => {
    const trimmed = title?.trim();
    document.title = trimmed ? `${trimmed} — ${APP_NAME}` : APP_NAME;
  }, [title]);
}
