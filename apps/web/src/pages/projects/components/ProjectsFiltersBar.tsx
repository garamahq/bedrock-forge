import React from "react";
import { BookmarkPlus, LayoutGrid, List, RotateCcw, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { ProjectClient, SavedProjectView } from "../types";

export type ProjectsViewMode = "grid" | "list";

interface ProjectsFiltersBarProps {
  searchInput: string;
  onSearchInputChange: (val: string) => void;
  onSearchSubmit: () => void;
  onClearSearch: () => void;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  viewMode: ProjectsViewMode;
  onViewModeChange: (mode: ProjectsViewMode) => void;
  selectedSavedViewId: string;
  savedViews: SavedProjectView[];
  onApplySavedView: (viewId: string) => void;
  onDeleteSavedView: () => void;
  onOpenSaveView: () => void;
  coverageFilter: string;
  onCoverageChange: (value: string) => void;
  clientFilter: string;
  onClientChange: (value: string) => void;
  clients: ProjectClient[];
  serverFilter: string;
  onServerChange: (value: string) => void;
  servers: Array<{ id: number; name: string }>;
  statusFilter: string;
  onStatusChange: (value: string) => void;
}

export function ProjectsFiltersBar({
  searchInput,
  onSearchInputChange,
  onSearchSubmit,
  onClearSearch,
  hasActiveFilters,
  onResetFilters,
  viewMode,
  onViewModeChange,
  selectedSavedViewId,
  savedViews,
  onApplySavedView,
  onDeleteSavedView,
  onOpenSaveView,
  coverageFilter,
  onCoverageChange,
  clientFilter,
  onClientChange,
  clients,
  serverFilter,
  onServerChange,
  servers,
  statusFilter,
  onStatusChange,
}: ProjectsFiltersBarProps): React.ReactElement {
  return (
    <div className="rounded-xl border border-border/75 bg-card/70 p-3.5 space-y-3 shadow-2xs">
      {/* Primary row: Live search + Saved views + Grid/List switch */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSearchSubmit();
          }}
          className="relative flex-1 min-w-0"
        >
          <Search
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            aria-label="Search projects"
            className="pl-9 pr-9 h-9"
            placeholder="Search projects, URLs, clients, servers, and tags…"
            value={searchInput}
            onChange={(e) => onSearchInputChange(e.target.value)}
          />
          {searchInput && (
            <button
              type="button"
              onClick={onClearSearch}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </form>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Select
            value={selectedSavedViewId || "saved-view-none"}
            onValueChange={onApplySavedView}
          >
            <SelectTrigger className="w-[160px] h-9 text-xs" aria-label="Saved views">
              <SelectValue placeholder="Saved views" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="saved-view-none">Saved views</SelectItem>
              {savedViews.map((view) => (
                <SelectItem key={view.id} value={view.id}>
                  {view.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {selectedSavedViewId && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9 text-muted-foreground hover:text-destructive"
              aria-label="Delete saved view"
              title="Delete saved view"
              onClick={onDeleteSavedView}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 text-xs"
            onClick={onOpenSaveView}
          >
            <BookmarkPlus className="mr-1.5 h-3.5 w-3.5" />
            Save view
          </Button>

          <div
            role="group"
            aria-label="Projects layout"
            className="inline-flex items-center rounded-lg border border-border/80 bg-background/60 p-0.5"
          >
            <Button
              type="button"
              variant={viewMode === "grid" ? "secondary" : "ghost"}
              size="icon"
              className={cn("h-8 w-8 rounded-md")}
              aria-label="Grid view"
              aria-pressed={viewMode === "grid"}
              onClick={() => onViewModeChange("grid")}
            >
              <LayoutGrid className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant={viewMode === "list" ? "secondary" : "ghost"}
              size="icon"
              className={cn("h-8 w-8 rounded-md")}
              aria-label="List view"
              aria-pressed={viewMode === "list"}
              onClick={() => onViewModeChange("list")}
            >
              <List className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>

      {/* Secondary row: Operational filters + conditional Reset */}
      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border/50">
        <Select value={coverageFilter} onValueChange={onCoverageChange}>
          <SelectTrigger className="w-full sm:w-[185px] h-9 text-xs" aria-label="Filter by coverage">
            <SelectValue placeholder="All coverage" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-coverage">All coverage</SelectItem>
            <SelectItem value="no_backup">No completed backup</SelectItem>
            <SelectItem value="stale_backup">Backup older than 30 days</SelectItem>
            <SelectItem value="down">Site down</SelectItem>
            <SelectItem value="unmonitored">No active monitor</SelectItem>
            <SelectItem value="never_scanned">Never plugin scanned</SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={clientFilter || "all-clients"}
          onValueChange={(v) => onClientChange(v === "all-clients" ? "" : v)}
        >
          <SelectTrigger className="w-full sm:w-[160px] h-9 text-xs" aria-label="Filter by client">
            <SelectValue placeholder="All Clients" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-clients">All Clients</SelectItem>
            {clients.map((c) => (
              <SelectItem key={c.id} value={c.id.toString()}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={serverFilter || "all-servers"}
          onValueChange={(v) => onServerChange(v === "all-servers" ? "" : v)}
        >
          <SelectTrigger className="w-full sm:w-[160px] h-9 text-xs" aria-label="Filter by server">
            <SelectValue placeholder="All Servers" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-servers">All Servers</SelectItem>
            {servers.map((s) => (
              <SelectItem key={s.id} value={s.id.toString()}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={statusFilter} onValueChange={onStatusChange}>
          <SelectTrigger className="w-full sm:w-[160px] h-9 text-xs" aria-label="Filter by status">
            <SelectValue placeholder="Exclude archived" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="exclude:archived">Exclude archived</SelectItem>
            <SelectItem value="archived">Archived Only</SelectItem>
            <SelectItem value="all">All Statuses</SelectItem>
          </SelectContent>
        </Select>

        {hasActiveFilters && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-9 text-xs text-muted-foreground hover:text-foreground gap-1.5"
            onClick={onResetFilters}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset filters
          </Button>
        )}
      </div>
    </div>
  );
}
