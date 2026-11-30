"use client";

import { useState } from "react";
import Sidebar from "@/components/dashboard/Sidebar";
import DashboardHeader from "@/components/dashboard/Header";
import { ProfileProvider } from "@/lib/profile-context";
import { Suspense } from "react";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  return (
    <ProfileProvider>
      <div className="flex min-h-screen bg-gray-100">
        <Suspense>
          <Sidebar collapsed={collapsed} onToggle={() => setCollapsed(c => !c)} unreadCount={unreadCount} />
        </Suspense>
        <div className={(collapsed ? "ml-16 " : "ml-64 ") + "flex-1 flex flex-col min-w-0 transition-[margin] duration-200"}>
          <Suspense>
            <DashboardHeader unreadCount={unreadCount} setUnreadCount={setUnreadCount} />
          </Suspense>
          <main className="flex-1 px-5 pt-4 pb-6">
            {children}
          </main>
        </div>
      </div>
    </ProfileProvider>
  );
}
