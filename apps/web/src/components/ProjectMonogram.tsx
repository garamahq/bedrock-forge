import React from "react";
import { cn } from "@/lib/utils";

const MONOGRAM_TONES = [
  "bg-muted/80 text-foreground border-border/70",
  "bg-primary/10 text-primary border-border/70",
  "bg-info/10 text-info border-border/70",
  "bg-secondary text-secondary-foreground border-border/70",
] as const;

const SIZE_CLASSES = {
  sm: "h-7 w-7 rounded-md text-[11px]",
  md: "h-9 w-9 rounded-lg text-xs",
  lg: "h-11 w-11 rounded-xl text-sm",
} as const;

export function getProjectInitials(name: string): string {
  const words = name
    .replace(/[^a-zA-Z0-9\u0600-\u06FF\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  const single = words[0] ?? "PR";
  return single.slice(0, 2).toUpperCase();
}

function pickTone(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return MONOGRAM_TONES[hash % MONOGRAM_TONES.length];
}

interface ProjectMonogramProps {
  name: string;
  size?: keyof typeof SIZE_CLASSES;
  className?: string;
}

export function ProjectMonogram({
  name,
  size = "md",
  className,
}: ProjectMonogramProps): React.ReactElement {
  const initials = getProjectInitials(name);
  const tone = pickTone(name);

  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center border font-display font-semibold tracking-tight select-none",
        SIZE_CLASSES[size],
        tone,
        className,
      )}
    >
      {initials}
    </span>
  );
}
