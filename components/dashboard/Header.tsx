"use client";
import { useOpenLinkedCard } from "@/components/LinkedCardNavigation";
import { menuSurface } from "@/components/ui/popover";
import { useState, useEffect, useRef, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";
import { useRouter } from "next/navigation";
import { Bell, X, Shield, Settings, LogOut, UserCog, Menu } from "lucide-react";
import ThemeToggle from "@/components/dashboard/ThemeToggle";
import { useProfile, profileName, profileInitials, profileRoleLabel } from "@/lib/profile-context";
import { useMatchPreferences } from "@/lib/match-preferences";
import TaskModal from "./TaskModal";
import GlobalSearch from "./GlobalSearch";
import ConfirmDialog from "@/components/ConfirmDialog";

// This Suspense boundary can hydrate after the profile provider has already loaded.
const subscribeHydration = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

interface Notification {
  id: number;
  profile_id: number;
  message: string;
  type: string;
  related_to: string;
  related_id: number | null;
  is_read: boolean;
  created_at: string;
}

export default function DashboardHeader({ unreadCount, setUnreadCount, onOpenMenu }: {
  unreadCount: number; setUnreadCount: Dispatch<SetStateAction<number>>; onOpenMenu: () => void;
}) {
  const router = useRouter();
  const openLinkedCard = useOpenLinkedCard();
  const profile = useProfile();
  const hydrated = useSyncExternalStore(subscribeHydration, clientReady, serverReady);
  const loading = !hydrated || profile.loading;
  const currentProfile = loading ? null : profile.currentProfile;
  const profileId = currentProfile?.id;
  const { threshold, alerts } = useMatchPreferences(profileId);

  useEffect(() => {
    if (!profileId || !alerts) return;
    const controller = new AbortController();
    let pending = false;
    let available = true;
    const refreshMatches = async () => {
      if (!available || pending || document.hidden) return;
      pending = true;
      try {
        const response = await fetch("/api/notifications/matches", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ profileId, threshold }),
          signal: controller.signal,
        });
        if (!response.ok) return;
        const result = await response.json();
        available = result.available !== false;
        if (result.created > 0 && !controller.signal.aborted) {
          window.dispatchEvent(new Event("notifications-updated"));
        }
      } catch {
        // При потере связи следующая попытка использует последний сохранённый снимок.
      } finally {
        pending = false;
      }
    };
    void refreshMatches();
    const timer = window.setInterval(refreshMatches, 120_000);
    document.addEventListener("visibilitychange", refreshMatches);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshMatches);
    };
  }, [profileId, threshold, alerts]);

  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [taskModal, setTaskModal] = useState<number | null>(null);
  const [preview, setPreview] = useState<{ profile: number; rows: Notification[]; total: number } | null>(null);
  const inbox = preview?.profile === profileId ? preview : null;
  const notifications = inbox?.rows ?? [];
  const [loadError, setLoadError] = useState(false);
  const [writeError, setWriteError] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [removeId, setRemoveId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const writes = useRef(new Set<number | "all">());

  useEffect(() => {
    if (!profileId) return;
    let request: AbortController | undefined;
    const refresh = async () => {
      if (document.hidden) return;
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      try {
        const query = showNotifications ? "&page=1&preview=1" : "&count=1";
        const response = await fetch("/api/notifications?profile_id=" + profileId + query, { signal });
        const data = await response.json();
        if (signal.aborted) return;
        if (!response.ok || typeof data.unread !== "number") throw new Error();
        if (showNotifications) {
          if (!Array.isArray(data.rows)) throw new Error();
          setPreview({ profile: profileId, rows: data.rows, total: data.total });
          setLoadError(false);
        }
        setUnreadCount(data.unread);
      } catch {
        if (!signal.aborted && showNotifications) setLoadError(true);
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("notifications-updated", refresh);
    return () => {
      request?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("notifications-updated", refresh);
    };
  }, [profileId, showNotifications, setUnreadCount]);

  const changeNotification = async (method: "PUT" | "DELETE", id?: number) => {
    const key = id ?? "all";
    if (!profileId || writes.current.has(key) || writes.current.has("all") || (key === "all" && writes.current.size)) return;
    writes.current.add(key);
    setSaving(true);
    setWriteError("");
    try {
      const body = id !== undefined ? { id } : method === "PUT"
        ? { mark_all: true, profile_id: profileId }
        : { all: true, profile_id: profileId };
      const response = await fetch("/api/notifications", {
        method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error();
    } catch {
      setWriteError(method === "PUT" ? "Не удалось отметить уведомления" : "Не удалось удалить уведомления");
    } finally {
      writes.current.delete(key);
      if (!writes.current.size) {
        setSaving(false);
        window.dispatchEvent(new Event("notifications-updated"));
      }
    }
  };

  // Куда вести по уведомлению:
  // - задачи с id — в карточку задачи;
  // - type "activity" (действие сотрудника) — в журнал с раскрытой веткой;
  // - остальное (сущность: клиент/сделка/объект) — прямо в её карточку.
  const openNotification = (n: Notification) => {
    if (!n.is_read) void changeNotification("PUT", n.id);
    if (n.related_to === "/tasks" && n.related_id) {
      if (!openLinkedCard("/tasks?view=" + n.related_id)) setTaskModal(n.related_id);
      return;
    }
    if (n.type === "activity") {
      setShowNotifications(false);
      router.push(n.related_to && n.related_to.startsWith("/activity") ? n.related_to : "/activity");
      return;
    }
    if (!n.related_to || n.related_to === "/tasks") return;
    setShowNotifications(false);
    if (!openLinkedCard(n.related_to)) router.push(n.related_to);
  };

  const formatTime = (dateStr: string) => {    const date = new Date(dateStr);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMin = Math.floor(diffMs / 60000);
    if (diffMin < 1) return "только что";
    if (diffMin < 60) return diffMin + " мин назад";
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return diffHours + " ч назад";
    return date.toLocaleDateString("ru-RU");
  };

  const avatarColor = currentProfile?.avatar_color || "blue";
  const initials = profileInitials(profileName(currentProfile));
  const currentDisplayName = loading
    ? ""
    : profileName(currentProfile) || "Гость";

  const colorMap: Record<string, string> = {
    blue: "bg-blue-100 text-blue-600",
    green: "bg-green-100 text-green-600",
    purple: "bg-purple-100 text-purple-600",
    red: "bg-red-100 text-red-600",
    orange: "bg-orange-100 text-orange-600",
    teal: "bg-teal-100 text-teal-600",
    pink: "bg-pink-100 text-pink-600",
  };

  const profileAvatarClass = colorMap[avatarColor] || colorMap.blue;

  return (
    <header className="relative z-30 bg-white border-b h-16 flex items-center px-3 sm:px-6 gap-2 sm:gap-3 shrink-0">
      <button type="button" onClick={onOpenMenu} aria-label="Открыть меню" aria-controls="crm-navigation" className="lg:hidden flex size-10 shrink-0 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100">
        <Menu className="size-5" />
      </button>
      <GlobalSearch />
      <div className="flex items-center gap-2 ml-auto">
        <ThemeToggle />
        {/* Notifications */}
        <div className="relative">
          <button
            onClick={() => { setShowNotifications(open => !open); setPreview(null); setLoadError(false); setWriteError(""); }}
            aria-label="Уведомления"
            aria-expanded={showNotifications}
            className="relative p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
          >
            <Bell className="w-5 h-5" />
            {unreadCount > 0 && (
              <span className="absolute top-1 right-1 min-w-[18px] h-[18px] text-[10px] font-bold bg-red-500 text-white rounded-full flex items-center justify-center px-0.5">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}
          </button>

          {showNotifications && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setShowNotifications(false)} />
              <div className={menuSurface + " fixed left-2 right-2 top-16 z-40 max-h-96 overflow-x-hidden p-2 sm:absolute sm:left-auto sm:right-0 sm:top-12 sm:w-96"}>
                <div className="flex items-center justify-between px-3 py-2 border-b mb-1 bg-white rounded-t-xl gap-2">
                  <span className="font-semibold text-sm shrink-0">Уведомления</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void changeNotification("PUT")}
                      disabled={saving || !inbox || loadError || unreadCount === 0}
                      title={unreadCount === 0 ? "Непрочитанных нет" : "Отметить все как прочитанные"}
                      className={
                        "px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap " +
                        (unreadCount === 0
                          ? "text-gray-300 border-gray-100 cursor-default"
                          : "text-blue-600 border-blue-200 bg-blue-50 hover:bg-blue-100")
                      }
                    >
                      Прочитать все
                    </button>
                    {notifications.length > 0 && (
                      <button
                        type="button"
                        disabled={saving || loadError}
                        onClick={() => setConfirmClear(true)}
                        title="Удалить все уведомления"
                        className="px-2.5 py-1 rounded-lg text-xs font-medium border border-gray-200 text-gray-500 hover:text-red-600 hover:border-red-200 hover:bg-red-50 transition-colors whitespace-nowrap"
                      >
                        Удалить все
                      </button>
                    )}
                  </div>
                </div>

                {writeError && <p role="alert" className="p-2 text-sm text-red-600">{writeError}</p>}
                {loadError ? (
                  <p role="alert" className="p-2 text-sm text-red-600">Не удалось загрузить уведомления. <button className="underline" onClick={() => window.dispatchEvent(new Event("notifications-updated"))}>Повторить</button></p>
                ) : !inbox ? (
                  <p role="status" className="p-3 text-sm text-gray-500">Загрузка…</p>
                ) : notifications.length === 0 && (
                  <div className="py-10 text-center text-gray-400 text-sm">
                    <Bell className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    <p>Уведомлений пока нет</p>
                  </div>
                )}

                {notifications.slice(0, 20).map(n => (
                  <div
                    key={n.id}
                    onClick={() => openNotification(n)}
                    className={
                      "px-3 py-3 rounded-lg cursor-pointer transition-colors mb-0.5 group " +
                      (n.is_read
                        ? "text-gray-500 hover:bg-gray-50"
                        : "font-medium text-gray-800 bg-blue-50/50 hover:bg-blue-50")
                    }
                  >
                    <div className="flex items-start gap-2">
                      {!n.is_read && <span className="w-2 h-2 rounded-full bg-blue-500 mt-1.5 shrink-0" />}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm">{n.message}</p>
                        <p className="text-xs text-gray-400 mt-0.5">{formatTime(n.created_at)}</p>
                      </div>
                      <button
                        type="button"
                        title="Удалить уведомление"
                        disabled={saving || loadError}
                        onClick={e => { e.stopPropagation(); setRemoveId(n.id); }}
                        className="p-1 rounded-md text-gray-300 hover:text-red-500 hover:bg-red-50 transition-colors shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
                {notifications.length > 0 && (
                  <button
                    type="button"
                    onClick={() => { setShowNotifications(false); router.push("/notifications"); }}
                    className="w-full text-center text-sm text-blue-600 hover:text-blue-800 font-medium py-2.5 border-t mt-1"
                  >
                    Показать все ({inbox?.total})
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {/* Profile Switcher */}
        <div className="relative">
          <button
            onClick={() => setShowProfileMenu(!showProfileMenu)}
            disabled={loading}
            aria-label="Меню профиля"
            aria-expanded={showProfileMenu}
            className="flex items-center gap-2 text-sm text-gray-700 hover:bg-gray-100 rounded-lg px-2 sm:px-3 py-1.5"
          >
            {loading ? (
              <>
                <div className="w-7 h-7 rounded-full bg-gray-200 animate-pulse" />
                <span className="hidden sm:inline w-24 h-3.5 bg-gray-200 rounded animate-pulse" />
              </>
            ) : (
              <>
                <div className={"w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold " + profileAvatarClass}>
                  {initials}
                </div>
                <span className="hidden sm:inline font-medium">{currentDisplayName}</span>
              </>
            )}
            {currentProfile?.role === "admin" && <Shield className="w-3.5 h-3.5 text-yellow-500" aria-label="Администратор" />}
          </button>

          {showProfileMenu && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setShowProfileMenu(false)} />
              <div className={menuSurface + " absolute right-0 top-11 z-40 w-64 p-2"}>
                <div className="px-3 py-2 border-b mb-1">
                  <p className="text-sm font-semibold text-gray-800">{profileName(currentProfile) || "Гость"}</p>
                  <p className="text-xs text-gray-500">{profileRoleLabel(currentProfile?.role)}</p>
                </div>

                <hr className="my-1" />
                <button
                  onClick={() => { router.push("/settings"); setShowProfileMenu(false); }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-sm rounded-lg hover:bg-gray-50 text-left"
                >
                  <Settings className="w-4 h-4" />
                  Настройки профиля
                </button>
                {currentProfile?.role === "admin" && (
                  <button
                    onClick={() => { router.push("/profiles"); setShowProfileMenu(false); }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-sm rounded-lg hover:bg-gray-50 text-left"
                  >
                    <UserCog className="w-4 h-4" />
                    Управление профилями
                  </button>
                )}
                <button
                  onClick={async () => {
                    const { createClient } = await import("@/lib/supabase/client");
                    const supabase = createClient();
                    await supabase.auth.signOut();
                    window.location.href = "/login";
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-sm rounded-lg hover:bg-red-50 text-left text-red-600"
                >
                  <LogOut className="w-4 h-4" />
                  Выйти
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {taskModal && <TaskModal key={taskModal} taskId={taskModal} onClose={() => setTaskModal(null)} />}
      <ConfirmDialog open={removeId !== null} title="Удаление уведомления" message="Удалить это уведомление?"
        onCancel={() => setRemoveId(null)} onConfirm={() => { if (removeId !== null) void changeNotification("DELETE", removeId); setRemoveId(null); }} />
      <ConfirmDialog
        open={confirmClear}
        title="Удаление уведомлений"
        message={"Удалить все уведомления (" + inbox?.total + ") со всех страниц?"}
        hint="Действие необратимо."
        confirmLabel="Удалить"
        cancelLabel="Отмена"
        onConfirm={() => { setConfirmClear(false); void changeNotification("DELETE"); }}
        onCancel={() => setConfirmClear(false)}
      />
    </header>
  );
}
