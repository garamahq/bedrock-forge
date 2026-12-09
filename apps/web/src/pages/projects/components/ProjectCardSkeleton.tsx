import React from "react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

export function ProjectCardSkeleton(): React.ReactElement {
  return (
    <Card className="animate-pulse">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1.5 flex-1">
            <div className="h-4 bg-muted rounded w-3/4" />
            <div className="h-3 bg-muted rounded w-1/2" />
          </div>
          <div className="h-5 bg-muted rounded w-14" />
        </div>
      </CardHeader>
      <CardContent className="pt-0 space-y-2">
        <div className="h-3 bg-muted rounded w-full" />
        <div className="h-3 bg-muted rounded w-2/3" />
        <div className="h-3 bg-muted rounded w-1/3" />
      </CardContent>
    </Card>
  );
}
