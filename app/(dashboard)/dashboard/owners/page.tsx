import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import OwnersWorkspace from "@/components/dashboard/OwnersWorkspace";

export default function OwnersPage() {
  return (
    <Suspense fallback={<div className="p-6"><Loader2 className="w-6 h-6 animate-spin" /></div>}>
      <OwnersWorkspace />
    </Suspense>
  );
}
