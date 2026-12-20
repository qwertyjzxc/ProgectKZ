import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import OurObjectsTab from "@/components/dashboard/OurObjectsTab";

export default function OurObjectsPage() {
  return (
    <div>
      <Suspense fallback={<div className="p-6"><Loader2 className="w-6 h-6 animate-spin" /></div>}>
        <OurObjectsTab />
      </Suspense>
    </div>
  );
}
