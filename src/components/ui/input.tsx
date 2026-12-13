import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "h-9 w-full min-w-0 rounded-md border border-line bg-surface px-3 text-sm placeholder:text-[#8b93a1]",
        className,
      )}
      {...props}
    />
  );
}
