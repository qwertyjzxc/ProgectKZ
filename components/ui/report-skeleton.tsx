export function ReportSkeleton({ analytics = false }: { analytics?: boolean }) {
  const columns = analytics
    ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5"
    : "grid-cols-2 lg:grid-cols-4";
  return (
    <div role="status" className="space-y-4">
      <span className="sr-only">{analytics ? "Загрузка аналитики" : "Загрузка обзора"}</span>
      <div aria-hidden="true" className={"grid gap-4 " + columns}>
        {Array.from({ length: analytics ? 5 : 4 }, (_, index) => (
          <div key={index} className="crm-panel space-y-3 p-4 sm:p-5">
            <div className="h-4 w-2/3 rounded bg-muted motion-safe:animate-pulse" />
            <div className="h-7 w-1/2 rounded bg-muted motion-safe:animate-pulse" />
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="crm-panel space-y-5 p-5">
        <div className="h-5 w-40 rounded bg-muted motion-safe:animate-pulse" />
        <div className="h-48 rounded bg-muted/60 motion-safe:animate-pulse" />
      </div>
    </div>
  );
}
