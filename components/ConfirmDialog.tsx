"use client";

import { Button } from "@/components/ui/button";
import { useEscapeKey } from "@/lib/use-escape";
import { AlertTriangle, X } from "lucide-react";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  hint?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  message,
  hint,
  confirmLabel = "Удалить",
  cancelLabel = "Отмена",
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEscapeKey(onCancel, open);
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div role="alertdialog" aria-modal="true" aria-label={title} className="w-full max-w-sm rounded-xl border bg-card shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b">
          <h2 className="font-semibold text-gray-900">{title}</h2>
          <Button variant="ghost" size="icon" onClick={onCancel} aria-label="Закрыть"><X className="w-4 h-4" /></Button>
        </div>
        <div className="p-5 flex items-start gap-3">
          <div className="size-10 rounded-lg bg-red-50 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5 text-red-500" />
          </div>
          <div>
            <p className="text-sm text-gray-700">{message}</p>
            {hint && <p className="text-xs text-gray-400 mt-1">{hint}</p>}
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t bg-card px-5 py-3 rounded-b-xl">
          <Button variant="outline" onClick={onCancel} className="px-6">{cancelLabel}</Button>
          <Button className="bg-red-600 text-white hover:bg-red-700 px-5" onClick={onConfirm}>{confirmLabel}</Button>
        </div>
      </div>
    </div>
  );
}
