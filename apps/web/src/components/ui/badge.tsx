import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-tight transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground hover:bg-primary/90 shadow-xs",
        secondary:
          "border-border/60 bg-secondary/80 text-secondary-foreground hover:bg-secondary",
        destructive:
          "border-destructive/25 bg-destructive/10 text-destructive dark:border-destructive/30 hover:bg-destructive/15",
        outline: "border-border/80 text-foreground bg-card/50",
        success:
          "border-success/25 bg-success/10 text-success dark:border-success/30 hover:bg-success/15",
        warning:
          "border-warning/25 bg-warning/10 text-warning dark:border-warning/30 hover:bg-warning/15",
        info: "border-info/25 bg-info/10 text-info dark:border-info/30 hover:bg-info/15",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends
    React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };
