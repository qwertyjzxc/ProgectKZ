"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Building2, Users, ListTodo, Handshake, LayoutDashboard, Shield, ChevronDown, Home, Banknote, History, Globe, PanelLeftClose, PanelLeftOpen, BarChart3, X } from "lucide-react";
import { useProfile } from "@/lib/profile-context";
import { useState } from "react";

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
  { href: "/partners", label: "Партнёры", icon: Users },
  { href: "/tasks", label: "Задачи", icon: ListTodo },
];

const adminItems = [
  { href: "/analytics", label: "Аналитика", icon: BarChart3 },
  { href: "/activity", label: "Журнал действий", icon: History },
];

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  unreadCount: number;
  mobileOpen: boolean;
  onNavigate: () => void;
}

export default function Sidebar({ collapsed, onToggle, unreadCount, mobileOpen, onNavigate }: SidebarProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { currentProfile } = useProfile();
  const [clientsOpen, setClientsOpen] = useState(() => pathname.startsWith("/clients"));
  const [objectsOpen, setObjectsOpen] = useState(() => pathname.startsWith("/dashboard"));
  const [dealsOpen, setDealsOpen] = useState(() => pathname.startsWith("/deals"));
  const activeDealCategory = searchParams.get("category");
  const currentHref = pathname + (searchParams.toString() ? "?" + searchParams.toString() : "");

  const isAdmin = currentProfile?.role === "admin";
  const isManager = isAdmin || currentProfile?.role === "manager";
  const allItems = isAdmin
    ? [...navItems, ...adminItems, { href: "/profiles", label: "Профили", icon: Shield }]
    : isManager ? [...navItems, ...adminItems] : navItems;

  const expandAndOpen = (group: "clients" | "objects" | "deals") => {
    if (collapsed) onToggle();
    if (group === "clients") setClientsOpen(true);
    if (group === "objects") setObjectsOpen(true);
    if (group === "deals") setDealsOpen(true);
  };

  const samePageLink = (href: string) => (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (pathname === href.split("?")[0] && currentHref !== href) {
      e.preventDefault();
      window.history.pushState(null, "", href);
    }
  };

  return (
    <aside
      id="crm-navigation"
      aria-label="Основная навигация"
      onClickCapture={event => {
        if (event.target instanceof Element && event.target.closest("a") && mobileOpen) onNavigate();
      }}
      className={"fixed left-0 top-0 h-dvh bg-white border-r flex-col transition-[width] duration-200 " +
        (mobileOpen ? "z-50 flex w-60 " : "hidden lg:flex z-30 ") +
        (collapsed ? "lg:w-16" : "lg:w-60")}
    >
      {/* Logo */}
      <div className={"h-16 flex items-center border-b gap-1 " + (collapsed ? "justify-center px-1" : "px-3")}>
        <Link
          href="/overview"
          title="На главную"
          className={"flex items-center min-w-0 rounded-lg hover:bg-gray-50 transition-colors " + (collapsed ? "hidden" : "gap-2 p-1")}
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white"><LayoutDashboard className="size-5" /></span>
          {!collapsed && <span className="font-semibold text-base tracking-tight truncate">kzproject</span>}
        </Link>
        {!collapsed && unreadCount > 0 && (
          <span className="ml-auto w-5 h-5 text-xs font-bold bg-red-500 text-white rounded-full flex items-center justify-center">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
        <button
          onClick={onToggle}
          type="button"
          title={mobileOpen ? "Закрыть меню" : collapsed ? "Развернуть" : "Свернуть"}
          aria-label={mobileOpen ? "Закрыть меню" : collapsed ? "Развернуть меню" : "Свернуть меню"}
          className={"ml-auto size-9 shrink-0 flex items-center justify-center rounded-lg text-gray-500 hover:text-gray-900 hover:bg-gray-100 transition-colors " + (collapsed ? "mx-auto" : "")}
        >
          {mobileOpen ? <X className="w-5 h-5" /> : collapsed ? <PanelLeftOpen className="w-5 h-5" /> : <PanelLeftClose className="w-5 h-5" />}
        </button>
      </div>

      {/* Navigation */}
      <nav className={"flex-1 overflow-y-auto overflow-x-hidden py-4 " + (collapsed ? "px-2 space-y-1" : "px-3 space-y-1")}>
        {/* Главная — отдельная заметная кнопка */}
        <Link
          href="/overview"
          title="Главная"
          aria-current={pathname === "/overview" ? "page" : undefined}
          className={
            "flex items-center gap-3 text-sm rounded-xl transition-colors mb-2 "
            + (collapsed ? "justify-center h-10 "
            : "px-3 py-2.5 ")
            + (pathname === "/overview"
              ? "bg-blue-50 text-blue-700 font-semibold"
              : "text-gray-600 hover:bg-gray-50 hover:text-gray-900")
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
            aria-expanded={!collapsed && clientsOpen}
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
                    onClick={samePageLink(sub.href)}
                    aria-current={isSubActive ? "page" : undefined}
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
            aria-expanded={!collapsed && objectsOpen}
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
                    onClick={samePageLink(sub.href)}
                    aria-current={isSubActive ? "page" : undefined}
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
              aria-expanded={!collapsed && dealsOpen}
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
                  const isSubActive = pathname === "/deals" && activeDealCategory === cat.id;
                  const CatIcon = cat.icon;
                  return (
                    <Link
                      key={cat.id}
                      href={href}
                      onClick={samePageLink(href)}
                      aria-current={isSubActive ? "page" : undefined}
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
              aria-current={isActive ? "page" : undefined}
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
