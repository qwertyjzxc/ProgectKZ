import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

type TableFrameProps = ComponentProps<"div"> & {
  scrollClassName?: string;
  scrollRef?: ComponentProps<"div">["ref"];
  footer?: ReactNode;
};

export function TableFrame({ children, className, scrollClassName, scrollRef, footer, ...props }: TableFrameProps) {
  return (
    <div className={cn("min-w-0 overflow-hidden rounded-xl border border-border bg-card", className)} {...props}>
      <div ref={scrollRef} className={cn("table-scroll overflow-auto max-h-[calc(100vh-280px)]", scrollClassName)}>
        {children}
      </div>
      {footer}
    </div>
  );
}

export function DataTable({ className, ...props }: ComponentProps<"table">) {
  return <table className={cn("crm-table w-full text-center text-sm", className)} {...props} />;
}
