import { cn } from "@/lib/utils";

interface BrandMarkProps {
  className?: string;
  size?: "sm" | "md" | "lg";
}

const SIZE_CLASSES: Record<NonNullable<BrandMarkProps["size"]>, string> = {
  sm: "h-8 w-8 rounded-lg",
  md: "h-9 w-9 rounded-xl",
  lg: "h-12 w-12 rounded-2xl",
};

/** Brand anvil & spark emblem synchronized with public/favicon.svg. */
export function BrandMark({ className, size = "sm" }: BrandMarkProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center bg-foreground text-primary-foreground shadow-xs ring-1 ring-primary/25 dark:bg-card dark:text-primary dark:ring-primary/35",
        SIZE_CLASSES[size],
        className,
      )}
    >
      <svg
        viewBox="0 0 32 32"
        fill="none"
        className="h-[72%] w-[72%]"
        aria-hidden="true"
      >
        <path
          d="M7 11h18c.55 0 1-.45 1-1s-.45-1-1-1H7c-.55 0-1 .45-1 1s.45 1 1 1z"
          fill="#38bdf8"
        />
        <path
          d="M8 12c1.5 2.5 3 4 5 4.5v4.5H11c-.55 0-1 .45-1 1s.45 1 1 1h10c.55 0 1-.45 1-1s-.45-1-1-1h-2v-4.5c2-.5 3.5-2 5-4.5H8z"
          fill="#0ea5e9"
        />
        <circle cx="21" cy="8" r="1.5" fill="#f59e0b" />
        <circle cx="24" cy="6" r="1" fill="#fbbf24" />
      </svg>
    </span>
  );
}
