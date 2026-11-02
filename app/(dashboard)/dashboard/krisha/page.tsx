import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import KrishaObjectsTab from "@/components/dashboard/KrishaObjectsTab";

export default function KrishaObjectsPage() {
  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Krisha.kz</h1>
        <p className="text-sm text-gray-500 mt-1">
          Объявления с Krisha.kz (г. Шымкент): общий рынок и наши опубликованные объявления.
        </p>
      </div>
      <Suspense fallback={<div className="p-6"><Loader2 className="w-6 h-6 animate-spin" /></div>}>
        <KrishaObjectsTab />
      </Suspense>
    </div>
  );
}
