"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Building2, Users, ListTodo, Handshake, LayoutDashboard, Shield, ChevronDown, Home, Banknote, History, Globe, PanelLeftClose, PanelLeftOpen, BarChart3 } from "lucide-react";
import { useProfile } from "@/lib/profile-context";
import { useState, useEffect, useCallback } from "react";

const clientSubItems = [
  { href: "/clients", label: "Аренда", icon: Home },
  { href: "/clients/sell", label: "Покупка", icon: Banknote },
];

const objectsSubItems = [
  { href: "/dashboard/krisha", label: "Krisha.kz", icon: Globe },
  { href: "/dashboard/ours", label: "Наши объекты", icon: Building2 },
  { href: "/dashboard/owners", label: "Собственники", icon: Users },
];

const dealCategories = [
  { id: "arenda", label: "Аренда", icon: Home },
  { id: "pokupka", label: "Покупка", icon: Banknote },
];

const navItems = [
  { href: "/tasks", label: "Задачи", icon: ListTodo },
];

const adminItems = [
  { href: "/analytics", label: "Аналитика", icon: BarChart3 },
  { href: "/activity", label: "Журнал действий", icon: History },
];

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
}

export default function Sidebar({ collapsed, onToggle }: SidebarProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { currentProfile } = useProfile();
  const [unreadCount, setUnreadCount] = useState(0);
  const [clientsOpen, setClientsOpen] = useState(false);
  const [objectsOpen, setObjectsOpen] = useState(() => pathname.startsWith("/dashboard"));
  const [dealsOpen, setDealsOpen] = useState(() => pathname.startsWith("/deals"));
  const currentHref = pathname + (searchParams.toString() ? "?" + searchParams.toString() : "");

  const fetchUnread = useCallback(() => {
    if (!currentProfile?.id) return;
    // Только лёгкий счётчик вместо выгрузки всех уведомлений
    fetch("/api/notifications?profile_id=" + currentProfile.id + "&count=1")
      .then(res => res.json())
      .then(data => {
        if (typeof data?.unread === "number") setUnreadCount(data.unread);
      })
      .catch(() => {});
  }, [currentProfile]);

  useEffect(() => {
    fetchUnread();
    const timer = setInterval(fetchUnread, 60000);
    // Мгновенная синхронизация: шапка сообщает новый счётчик прямо в событии
    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ unread?: number; delta?: number }>).detail;
      if (detail && typeof detail.unread === "number") setUnreadCount(detail.unread);
      else if (detail && typeof detail.delta === "number") {
        const d: number = detail.delta;
        setUnreadCount(prev => Math.max(0, prev + d));
      } else fetchUnread();
    };
    window.addEventListener("notifications-updated", onUpdated);
    return () => {
      clearInterval(timer);
      window.removeEventListener("notifications-updated", onUpdated);
    };
  }, [fetchUnread, pathname]);

  const isAdmin = currentProfile?.role === "admin";
  const isManager = isAdmin || currentProfile?.role === "manager";
  const allItems = isAdmin
    ? [...adminItems, ...navItems, { href: "/profiles", label: "Профили", icon: Shield }]
    : isManager ? [...adminItems, ...navItems] : navItems;

  const expandAndOpen = (group: "clients" | "objects" | "deals") => {
    if (collapsed) onToggle();
    if (group === "clients") setClientsOpen(true);
    if (group === "objects") setObjectsOpen(true);
    if (group === "deals") setDealsOpen(true);
  };

  // Клик по пункту меню, который уже является текущим pathname, но с query
  // в адресе (глубокая ссылка ?cat=/?view=?tab=...): Next дедуплицирует такой
  // переход, и query не сбрасывается — делаем полный переход.
  const subLinkGuard = (href: string) => (e: React.MouseEvent) => {
    if (pathname === href && searchParams.toString()) {
      e.preventDefault();
      window.location.assign(href);
    }
  };

  // Подпункты сделок: переход всегда внутри /deals, меняется только query
  // (?category=arenda <-> ?category=pokupka). Клиентский переход с тем же
  // pathname не всегда обновляет страницу — остаётся старая категория, и
  // следующий клик по типу открывает таблицу НЕ ТОЙ категории.
  // Поэтому внутри /deals всегда делаем полный переход.
  const dealsLinkGuard = (href: string) => (e: React.MouseEvent) => {
    if (pathname === "/deals" && currentHref !== href) {
      e.preventDefault();
      window.location.assign(href);
    }
  };

  return (
    <aside className={"fixed left-0 top-0 h-screen bg-white border-r flex flex-col z-30 transition-[width] duration-200 " + (collapsed ? "w-16" : "w-64")}>
      {/* Logo */}
      <div className={"h-16 flex items-center border-b bg-blue-600 text-white " + (collapsed ? "justify-center px-0" : "px-4")}>
        <Link
          href="/overview"
          title="На главную"
          className={"flex items-center rounded-lg hover:bg-blue-700/60 transition-colors " + (collapsed ? "p-2" : "p-1.5 -ml-1.5 mr-1")}
        >
          <LayoutDashboard className="w-5 h-5 shrink-0" />
          {!collapsed && <span className="font-semibold text-base tracking-tight ml-3">kzproject</span>}
        </Link>
        {!collapsed && unreadCount > 0 && (
          <span className="ml-auto w-5 h-5 text-xs font-bold bg-red-500 text-white rounded-full flex items-center justify-center">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
        <button
          onClick={onToggle}
          title={collapsed ? "Развернуть" : "Свернуть"}
          className={"ml-auto w-9 h-9 flex items-center justify-center rounded-lg text-white bg-blue-700/60 hover:bg-blue-800 transition-colors " + (collapsed ? "mx-auto" : "")}
        >
          {collapsed ? <PanelLeftOpen className="w-5 h-5" /> : <PanelLeftClose className="w-5 h-5" />}
        </button>
      </div>

      {/* Navigation */}
      <nav className={"flex-1 overflow-y-auto overflow-x-hidden py-4 " + (collapsed ? "px-2 space-y-1" : "px-3 space-y-1")}>
        {/* Главная — отдельная заметная кнопка */}
        <Link
          href="/overview"
          title="Главная"
          className={
            "flex items-center gap-3 text-sm rounded-xl transition-colors mb-2 "
            + (collapsed ? "justify-center h-10 "
            : "px-3 py-2.5 ")
            + (pathname === "/overview"
              ? "bg-blue-600 text-white font-semibold shadow-sm hover:bg-blue-700"
              : "bg-blue-50 text-blue-700 font-medium hover:bg-blue-100")
          }
        >
          <Home className="w-4 h-4 shrink-0" />
          {!collapsed && <>Главная</>}
        </Link>
        {/* Clients group */}
        <div>
          <button
            onClick={() => (collapsed ? expandAndOpen("clients") : setClientsOpen(!clientsOpen))}
            title="Клиенты"
            className={
              "w-full flex items-center justify-between text-sm rounded-lg transition-colors "
              + (collapsed ? "px-0 justify-center h-10 "
              : "px-3 py-2.5 ")
              + (pathname.startsWith("/clients")
                ? "bg-gray-100 text-gray-900 font-medium"
                : "text-gray-600 hover:bg-gray-50 hover:text-gray-900")
            }
          >
            <span className={"flex items-center " + (collapsed ? "gap-0" : "gap-3")}>
              <Users className="w-4 h-4 shrink-0" />
              {!collapsed && <>Клиенты</>}
            </span>
            {!collapsed && <ChevronDown className={"w-4 h-4 transition-transform " + (clientsOpen ? "rotate-180" : "")} />}
          </button>
          {!collapsed && clientsOpen && (
            <div className="ml-7 mt-1 space-y-1">
              {clientSubItems.map(sub => {
                const isSubActive = pathname === sub.href;
                const SubIcon = sub.icon;
                return (
                  <Link
                    key={sub.href}
                    href={sub.href}
                    onClick={subLinkGuard(sub.href)}
                    className={
                      "flex items-center gap-3 px-3 py-2 text-sm rounded-lg transition-colors "
                      + (isSubActive
                        ? "bg-blue-50 text-blue-700 font-medium"
                        : "text-gray-500 hover:bg-gray-50 hover:text-gray-800")
                    }
                  >
                    <SubIcon className="w-3.5 h-3.5" />
                    {sub.label}
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {/* Objects group */}
        <div>
          <button
            onClick={() => (collapsed ? expandAndOpen("objects") : setObjectsOpen(!objectsOpen))}
            title="Объекты"
            className={
              "w-full flex items-center justify-between text-sm rounded-lg transition-colors "
              + (collapsed ? "px-0 justify-center h-10 "
              : "px-3 py-2.5 ")
              + (pathname.startsWith("/dashboard")
                ? "bg-gray-100 text-gray-900 font-medium"
                : "text-gray-600 hover:bg-gray-50 hover:text-gray-900")
            }
          >
            <span className={"flex items-center " + (collapsed ? "gap-0" : "gap-3")}>
              <Building2 className="w-4 h-4 shrink-0" />
              {!collapsed && <>Объекты</>}
            </span>
            {!collapsed && <ChevronDown className={"w-4 h-4 transition-transform " + (objectsOpen ? "rotate-180" : "")} />}
          </button>
          {!collapsed && objectsOpen && (
            <div className="ml-7 mt-1 space-y-1">
              {objectsSubItems.map(sub => {
                const isSubActive = pathname === sub.href;
                const SubIcon = sub.icon;
                return (
                  <Link
                    key={sub.href}
                    href={sub.href}
                    onClick={subLinkGuard(sub.href)}
                    className={
                      "flex items-center gap-3 px-3 py-2 text-sm rounded-lg transition-colors "
                      + (isSubActive
                        ? "bg-blue-50 text-blue-700 font-medium"
                        : "text-gray-500 hover:bg-gray-50 hover:text-gray-800")
                    }
                  >
                    <SubIcon className="w-3.5 h-3.5" />
                    {sub.label}
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {currentProfile && (
        <>
          {/* Deals group */}
          <div>
            <button
              onClick={() => (collapsed ? expandAndOpen("deals") : setDealsOpen(!dealsOpen))}
              title="Сделки"
              className={
                "w-full flex items-center justify-between text-sm rounded-lg transition-colors "
                + (collapsed ? "px-0 justify-center h-10 "
                : "px-3 py-2.5 ")
                + (pathname.startsWith("/deals")
                  ? "bg-gray-100 text-gray-900 font-medium"
                  : "text-gray-600 hover:bg-gray-50 hover:text-gray-900")
              }
            >
              <span className={"flex items-center " + (collapsed ? "gap-0" : "gap-3")}>
                <Handshake className="w-4 h-4 shrink-0" />
                {!collapsed && <>Сделки</>}
              </span>
              {!collapsed && <ChevronDown className={"w-4 h-4 transition-transform " + (dealsOpen ? "rotate-180" : "")} />}
            </button>
            {!collapsed && dealsOpen && (
              <div className="ml-7 mt-1 space-y-1">
                {dealCategories.map(cat => {
                  const href = "/deals?category=" + cat.id;
                  const isSubActive = currentHref === href;
                  const CatIcon = cat.icon;
                  return (
                    <Link
                      key={cat.id}
                      href={href}
                      onClick={dealsLinkGuard(href)}
                      className={
                        "flex items-center gap-3 px-3 py-2 text-sm rounded-lg transition-colors "
                        + (isSubActive
                          ? "bg-blue-50 text-blue-700 font-medium"
                          : "text-gray-500 hover:bg-gray-50 hover:text-gray-800")
                      }
                    >
                      <CatIcon className="w-3.5 h-3.5" />
                      {cat.label}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </>
        )}

        {allItems.map((item) => {
          const isActive = pathname === item.href;
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              title={collapsed ? item.label : undefined}
              className={
                "flex items-center justify-between text-sm rounded-lg transition-colors "
                + (collapsed ? "px-0 justify-center h-10 "
                : "px-3 py-2.5 ")
                + (isActive
                  ? "bg-gray-100 text-gray-900 font-medium"
                  : "text-gray-600 hover:bg-gray-50 hover:text-gray-900")
              }
            >
              <span className={"flex items-center " + (collapsed ? "gap-0" : "gap-3")}>
                <Icon className="w-4 h-4 shrink-0" />
                {!collapsed && <>{item.label}</>}
              </span>
            </Link>
          );
        })}
      </nav>

      {/* Footer */}
      <div className={"border-t flex items-center " + (collapsed ? "p-2 justify-center" : "p-4")}>
        <span className="text-xs text-gray-400">{collapsed ? "" : `© ${new Date().getFullYear()} kzproject`}</span>
      </div>
    </aside>
  );
}
