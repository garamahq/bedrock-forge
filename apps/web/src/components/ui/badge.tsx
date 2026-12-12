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
          "border-border/60 bg-secondary/75 text-secondary-foreground hover:bg-secondary",
        destructive:
          "border-border/60 bg-destructive/[0.08] text-destructive hover:bg-destructive/[0.12]",
        outline: "border-border/70 text-foreground bg-card/50",
        success:
          "border-border/60 bg-success/[0.08] text-success hover:bg-success/[0.12]",
        warning:
          "border-border/60 bg-warning/[0.08] text-warning hover:bg-warning/[0.12]",
        info: "border-border/60 bg-info/[0.08] text-info hover:bg-info/[0.12]",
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
