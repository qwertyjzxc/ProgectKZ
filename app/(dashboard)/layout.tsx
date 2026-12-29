"use client";

import { useEffect, useState } from "react";
import Sidebar from "@/components/dashboard/Sidebar";
import DashboardHeader from "@/components/dashboard/Header";
import { ProfileProvider } from "@/lib/profile-context";
import { PartnerProvider } from "@/components/PartnerBadge";
import { ListMemory } from "@/lib/list-memory";
import { LinkedCardProvider } from "@/components/LinkedCardNavigation";
import { Suspense } from "react";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeMobileMenu = () => {
      if (desktop.matches) setMobileMenuOpen(false);
    };
    desktop.addEventListener("change", closeMobileMenu);
    return () => desktop.removeEventListener("change", closeMobileMenu);
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [mobileMenuOpen]);
  return (
    <ProfileProvider>
      <PartnerProvider>
      <ListMemory>
      <LinkedCardProvider>
      <div className="flex min-h-screen bg-gray-100">
        {mobileMenuOpen && (
          <button
            type="button"
            aria-label="Закрыть меню"
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          />
        )}
        <Suspense>
          <Sidebar
            collapsed={collapsed && !mobileMenuOpen}
            mobileOpen={mobileMenuOpen}
            onNavigate={() => setMobileMenuOpen(false)}
            onToggle={() => mobileMenuOpen ? setMobileMenuOpen(false) : setCollapsed(c => !c)}
            unreadCount={unreadCount}
          />
        </Suspense>
        <div className={(collapsed ? "lg:ml-16 " : "lg:ml-60 ") + "flex-1 flex flex-col min-w-0 transition-[margin] duration-200"}>
          <Suspense>
            <DashboardHeader unreadCount={unreadCount} setUnreadCount={setUnreadCount} onOpenMenu={() => setMobileMenuOpen(true)} />
          </Suspense>
          <main className="flex-1 min-w-0 px-3 pt-4 pb-6 sm:px-5">
            {children}
          </main>
        </div>
      </div>
      </LinkedCardProvider>
      </ListMemory>
      </PartnerProvider>
    </ProfileProvider>
  );
}
