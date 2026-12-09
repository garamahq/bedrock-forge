import React from "react";
import { BookmarkPlus, Trash2 } from "lucide-react";
import { SearchBar } from "@/components/crud";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { SavedProjectView } from "../types";

interface ProjectsFiltersBarProps {
  searchInput: string;
  onSearchInputChange: (val: string) => void;
  onSearch: () => void;
  onClear: () => void;
  totalCount: number;
  selectedSavedViewId: string;
  savedViews: SavedProjectView[];
  onApplySavedView: (viewId: string) => void;
  onDeleteSavedView: () => void;
  onOpenSaveView: () => void;
  coverageFilter: string;
  onCoverageChange: (value: string) => void;
  clientFilter: string;
  onClientChange: (value: string) => void;
  clients: Array<{ id: number; name: string }>;
  serverFilter: string;
  onServerChange: (value: string) => void;
  servers: Array<{ id: number; name: string }>;
  statusFilter: string;
  onStatusChange: (value: string) => void;
}

export function ProjectsFiltersBar({
  searchInput,
  onSearchInputChange,
  onSearch,
  onClear,
  totalCount,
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
    <SearchBar
      value={searchInput}
      onChange={onSearchInputChange}
      onSearch={onSearch}
      onClear={onClear}
      placeholder="Search projects, URLs, clients, servers, and tags…"
      totalCount={totalCount}
      totalLabel="total projects"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={selectedSavedViewId || "saved-view-none"}
          onValueChange={onApplySavedView}
        >
          <SelectTrigger className="w-[170px] h-9">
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
        <Select value={coverageFilter} onValueChange={onCoverageChange}>
          <SelectTrigger className="w-[190px] h-9">
            <SelectValue placeholder="All coverage" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-coverage">All coverage</SelectItem>
            <SelectItem value="no_backup">No completed backup</SelectItem>
            <SelectItem value="stale_backup">
              Backup older than 30 days
            </SelectItem>
            <SelectItem value="down">Site down</SelectItem>
            <SelectItem value="unmonitored">No active monitor</SelectItem>
            <SelectItem value="never_scanned">Never plugin scanned</SelectItem>
          </SelectContent>
        </Select>
        {selectedSavedViewId && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-9 w-9"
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
          className="h-9"
          onClick={onOpenSaveView}
        >
          <BookmarkPlus className="mr-1.5 h-4 w-4" />
          Save view
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={clientFilter || "all-clients"}
          onValueChange={(v) => onClientChange(v === "all-clients" ? "" : v)}
        >
          <SelectTrigger className="w-[160px] h-9">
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
          <SelectTrigger className="w-[160px] h-9">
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
          <SelectTrigger className="w-[160px] h-9">
            <SelectValue placeholder="Active Projects" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="exclude:archived">Exclude archived</SelectItem>
            <SelectItem value="archived">Archived Only</SelectItem>
            <SelectItem value="all">All Statuses</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </SearchBar>
  );
}
