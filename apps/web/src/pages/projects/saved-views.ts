import type { SavedProjectView } from "./types";

export function loadSavedProjectViewsFromStorage<
  S extends string,
  C extends string,
>(
  storageKey: string,
  allowedStatuses: readonly S[],
  allowedCoverage: readonly C[],
): SavedProjectView[] {
  try {
    const raw: unknown = JSON.parse(
      window.localStorage.getItem(storageKey) ?? "null",
    );
    if (!Array.isArray(raw)) return [];
    return raw
      .flatMap((item): SavedProjectView[] => {
        if (typeof item !== "object" || item === null) return [];
        const view = item as Record<string, unknown>;
        if (
          typeof view.id !== "string" ||
          typeof view.name !== "string" ||
          typeof view.search !== "string" ||
          typeof view.clientId !== "string" ||
          typeof view.serverId !== "string" ||
          typeof view.status !== "string" ||
          !allowedStatuses.includes(view.status as S) ||
          typeof view.coverage !== "string" ||
          !allowedCoverage.includes(view.coverage as C) ||
          (view.clientId !== "" && !/^[1-9]\d*$/.test(view.clientId)) ||
          (view.serverId !== "" && !/^[1-9]\d*$/.test(view.serverId))
        ) {
          return [];
        }
        return [
          {
            id: view.id,
            name: view.name,
            search: view.search,
            clientId: view.clientId,
            serverId: view.serverId,
            status: view.status,
            coverage: view.coverage,
          },
        ];
      })
      .slice(0, 20);
  } catch {
    return [];
  }
}

export function persistSavedProjectViewsToStorage(
  storageKey: string,
  views: SavedProjectView[],
): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(views));
  } catch {
    // Ignore storage quota / privacy mode failures so filtering remains usable.
  }
}
