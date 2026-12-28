"use client";

import { useOpenLinkedCard } from "@/components/LinkedCardNavigation";
import { useState, useRef, useEffect, useCallback, Suspense } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Bell, X, Loader2, Trash2 } from "lucide-react";
import { useProfile } from "@/lib/profile-context";
import TaskModal from "@/components/dashboard/TaskModal";
import ConfirmDialog from "@/components/ConfirmDialog";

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

function formatTime(dateStr: string): string {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  const now = new Date();
  const diffMin = Math.floor((now.getTime() - d.getTime()) / 60000);
  if (diffMin < 1) return "только что";
  if (diffMin < 60) return diffMin + " мин назад";
  if (Math.floor(diffMin / 60) < 24) return Math.floor(diffMin / 60) + " ч назад";
  return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function NotificationsContent() {
  const { currentProfile } = useProfile();
  return currentProfile ? <Inbox key={currentProfile.id} profileId={currentProfile.id} /> : null;
}

function Inbox({ profileId }: { profileId: number }) {
  const router = useRouter();
  const openLinkedCard = useOpenLinkedCard();
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [unread, setUnread] = useState(0);
  const [removeId, setRemoveId] = useState<number | null>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [taskModal, setTaskModal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const request = useRef<AbortController | null>(null);
  const fetchAll = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    try {
      const res = await fetch("/api/notifications?profile_id=" + profileId + "&page=" + page, { signal });
      const data = await res.json();
      if (signal.aborted) return;
      if (!res.ok) throw new Error((data.error as string) || "Не удалось загрузить уведомления");
      const last = Math.max(1, Math.ceil(data.total / data.size));
      setTotal(data.total);
      setPages(last);
      setUnread(data.unread);
      if (page > last) { setPage(last); return; }
      setNotifications(data.rows);
      setError("");
    } catch (err) {
      if (signal.aborted) return;
      setError(err instanceof Error ? err.message : "Не удалось загрузить уведомления");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [profileId, page]);

  useEffect(() => {
    const start = setTimeout(fetchAll, 0);
    window.addEventListener("match-alerts-created", fetchAll);
    return () => { clearTimeout(start); request.current?.abort(); window.removeEventListener("match-alerts-created", fetchAll); };
  }, [fetchAll]);

  const changePage = (next: number) => { setLoading(true); setPage(next); };

  const markAsRead = async (id: number) => {
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, is_read: true } : n));
    try {
      const res = await fetch("/api/notifications", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      if (!res.ok) throw new Error("Не удалось отметить уведомление");
      window.dispatchEvent(new Event("notifications-updated"));
      void fetchAll();
    } catch (error) {
      request.current?.abort();
      setError(error instanceof Error ? error.message : "Ошибка обновления");
    }
  };

  const markAllAsRead = async () => {
    setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
    try {
      const res = await fetch("/api/notifications", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mark_all: true, profile_id: profileId }) });
      if (!res.ok) throw new Error("Не удалось отметить уведомления");
      window.dispatchEvent(new Event("notifications-updated"));
      void fetchAll();
    } catch (error) {
      request.current?.abort();
      setError(error instanceof Error ? error.message : "Ошибка обновления");
    }
  };

  const removeOne = async (id: number) => {
    setNotifications(prev => prev.filter(n => n.id !== id));
    try {
      const res = await fetch("/api/notifications", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      if (!res.ok) throw new Error("Не удалось удалить уведомление");
      window.dispatchEvent(new Event("notifications-updated"));
      void fetchAll();
    } catch (error) {
      request.current?.abort();
      setError(error instanceof Error ? error.message : "Ошибка обновления");
    }
  };

  const [confirmClear, setConfirmClear] = useState(false);
  const removeAll = async () => {
    setConfirmClear(false);
    setNotifications([]);
    try {
      const res = await fetch("/api/notifications", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all: true, profile_id: profileId }) });
      if (!res.ok) throw new Error("Не удалось удалить уведомления");
      window.dispatchEvent(new Event("notifications-updated"));
      void fetchAll();
    } catch (error) {
      request.current?.abort();
      setError(error instanceof Error ? error.message : "Ошибка обновления");
    }
  };

  const openOne = (n: Notification) => {
    if (!n.is_read) void markAsRead(n.id);
    if (n.related_to === "/tasks" && n.related_id) {
      if (!openLinkedCard("/tasks?view=" + n.related_id)) setTaskModal(n.related_id);
      return;
    }
    if (n.type === "activity") {
      router.push(n.related_to && n.related_to.startsWith("/activity") ? n.related_to : "/activity");
      return;
    }
    if (!n.related_to || n.related_to === "/tasks") return;
    if (!openLinkedCard(n.related_to)) router.push(n.related_to);
  };

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-gray-900 flex items-center gap-2">
            <Bell className="w-6 h-6 text-blue-600" />Уведомления
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {loading ? "Загрузка…" : total === 0 ? "Пока пусто" : `Всего ${total}` + (unread > 0 ? ` · непрочитанных: ${unread}` : "")}
          </p>
        </div>
        {!error && !loading && total > 0 && (
          <div className="flex flex-wrap gap-2">
            <Button variant="blue" onClick={markAllAsRead} disabled={unread === 0}>
              Прочитать все
            </Button>
            <Button variant="outline" className="text-red-600 hover:text-red-700" onClick={() => setConfirmClear(true)}>
              <Trash2 />Удалить все
            </Button>
          </div>
        )}
      </div>

      {loading ? (
        <div className="crm-panel flex items-center justify-center p-12 text-gray-400">
          <Loader2 className="w-6 h-6 animate-spin mr-2" />Загрузка…
        </div>
      ) : error ? (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-700 flex items-center justify-between gap-3">
          <span>Ошибка: {error}</span>
          <button
            type="button"
            onClick={() => { setLoading(true); fetchAll(); }}
            className="text-sm font-medium text-red-700 hover:text-red-900 border border-red-200 rounded-lg px-3 py-1.5 bg-white hover:bg-red-50 shrink-0"
          >
            Повторить
          </button>
        </div>
      ) : notifications.length === 0 ? (
        <div className="crm-panel p-12 text-center">
          <Bell className="w-8 h-8 mx-auto mb-2 text-gray-300" />
          <p className="text-sm text-gray-400">Уведомлений пока нет</p>
        </div>
      ) : (
        <div className="crm-panel overflow-hidden divide-y divide-gray-100">
          {notifications.map(n => (
            <div
              key={n.id}
              onClick={() => openOne(n)}
              className={
                "px-4 py-3.5 flex items-start gap-3 cursor-pointer transition-colors group " +
                (n.is_read ? "hover:bg-gray-50" : "bg-blue-50/50 hover:bg-blue-50")
              }
            >
              <span aria-hidden="true" className={"w-2 h-2 rounded-full mt-1.5 shrink-0 " + (n.is_read ? "bg-transparent" : "bg-blue-500")} />
              <div className="flex-1 min-w-0">
                <p className={"text-sm " + (n.is_read ? "text-gray-600" : "font-medium text-gray-900")}>{n.message}</p>
                <p className="text-xs text-gray-400 mt-0.5">{formatTime(n.created_at)}</p>
              </div>
              <button
                type="button"
                title="Удалить уведомление"
                onClick={e => { e.stopPropagation(); setRemoveId(n.id); }}
                className="p-1.5 rounded-md text-gray-300 hover:text-red-500 hover:bg-red-50 transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {!error && !loading && pages > 1 && <div className="flex items-center justify-center gap-3 text-sm">
        <Button size="sm" variant="outline" disabled={page === 1} onClick={() => changePage(page - 1)}>Назад</Button>
        <span>{page} из {pages}</span>
        <Button size="sm" variant="outline" disabled={page === pages} onClick={() => changePage(page + 1)}>Далее</Button>
      </div>}
      <ConfirmDialog open={removeId !== null} title="Удаление уведомления" message="Удалить это уведомление?"
        onCancel={() => setRemoveId(null)} onConfirm={() => { if (removeId !== null) void removeOne(removeId); setRemoveId(null); }} />
      {taskModal && <TaskModal key={taskModal} taskId={taskModal} onClose={() => setTaskModal(null)} />}
      <ConfirmDialog
        open={confirmClear}
        title="Удаление уведомлений"
        message={"Удалить все уведомления (" + total + ") со всех страниц?"}
        hint="Действие необратимо."
        confirmLabel="Удалить"
        cancelLabel="Отмена"
        onConfirm={removeAll}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
}

export default function NotificationsPage() {
  return (
    <Suspense>
      <NotificationsContent />
    </Suspense>
  );
}
