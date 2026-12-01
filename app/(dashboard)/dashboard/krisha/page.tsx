import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import KrishaObjectsTab from "@/components/dashboard/KrishaObjectsTab";

export default function KrishaObjectsPage() {
  return (
    <Suspense fallback={<div role="status" className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="size-5 animate-spin text-blue-600" />Загрузка Krisha.kz…</div>}>
      <KrishaObjectsTab />
    </Suspense>
  );
}
