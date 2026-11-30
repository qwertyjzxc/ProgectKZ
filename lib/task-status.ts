export const TASK_STATUSES = ["Новая", "Запланировано", "В работе", "Завершено", "Отменена"] as const;
export const INACTIVE_TASK_STATUSES = ["Завершено", "Отменена"] as const;

export function isTaskStatus(value: unknown): value is (typeof TASK_STATUSES)[number] {
  return TASK_STATUSES.some(status => status === value);
}

export function isInactiveTask(status: string | null | undefined): boolean {
  return INACTIVE_TASK_STATUSES.some(value => value === status);
}
