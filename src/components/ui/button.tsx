import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4",
  {
    variants: {
      variant: {
        primary: "bg-brand text-on-brand hover:bg-brand-strong disabled:bg-[#e8ebed] disabled:text-[#7c838b] disabled:opacity-100 dark:disabled:bg-[#262b33] dark:disabled:text-[#8a929c]",
        send: "bg-brand text-on-brand font-semibold hover:bg-brand-strong disabled:bg-[#e8ebed] disabled:text-[#7c838b] disabled:opacity-100 dark:disabled:bg-[#262b33] dark:disabled:text-[#8a929c]",
        outline: "border border-line bg-surface hover:bg-canvas",
        ghost: "hover:bg-canvas",
        danger: "bg-danger text-white hover:bg-[#93190f]",
      },
      size: { sm: "h-8 px-2.5", md: "h-9 px-3.5", lg: "h-12 px-5 text-base", icon: "size-8" },
    },
    defaultVariants: { variant: "outline", size: "md" },
  },
);

type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ className, variant, size, asChild, type, ...props }: ButtonProps) {
  const Component = asChild ? Slot : "button";
  return (
    <Component
      type={asChild ? undefined : (type ?? "button")}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
