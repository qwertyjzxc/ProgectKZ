// Статусы клиентов по ТЗ §5: воронка «на каком этапе сейчас клиент».

export const NEW_CLIENT_STATUS = "Новый Клиент";

export const CLIENT_FUNNEL_STATUSES = [
  NEW_CLIENT_STATUS,
  "Запрос уточняется",
  "Подбор объектов",
  "Переговоры",
  "Сделка в процессе",
  "Сделка завершена",
  "Приостановлен",
  "Закрыт без сделки",
] as const;

export const PAUSED_STATUS = "Приостановлен";
export const CLOSED_LOST_STATUS = "Закрыт без сделки";
export const DEAL_DONE_STATUS = "Сделка завершена";

export const INACTIVE_MATCH_STATUSES = [
  DEAL_DONE_STATUS, CLOSED_LOST_STATUS, PAUSED_STATUS, "Заморожен",
  "Завершено", "Заморожено", "Отказ", "Закрыт", "Завершена",
];

export function acceptsMatches(status?: string | null) {
  return !INACTIVE_MATCH_STATUSES.includes(status?.trim() ?? "");
}

export const PAUSE_REASONS = [
  "Отложил покупку/аренду",
  "Ждёт продажи своей недвижимости",
  "Ждёт одобрения ипотеки",
  "Не определился с бюджетом",
  "Временно нет подходящих вариантов",
  "Уехал / временно недоступен",
  "Изменились обстоятельства",
  "Другое",
];

// ТЗ: эти причины приостановки — только для раздела «Покупка»
export const PAUSE_REASONS_BUY_ONLY = [
  "Ждёт продажи своей недвижимости",
  "Ждёт одобрения ипотеки",
  "Не определился с бюджетом",
];

// Причины приостановки по разделу: формулировка «отложил» и списки различаются
// arenda — без покупных причин, prodaja — все, без категории — прежний общий вариант
export function pauseReasonsFor(category?: string): string[] {
  const postponed =
    category === "arenda" ? "Отложил аренду" :
    category === "prodaja" ? "Отложил покупку" :
    "Отложил покупку/аренду";
  const rest = PAUSE_REASONS.filter(
    r => r !== "Отложил покупку/аренду" && !(category === "arenda" && PAUSE_REASONS_BUY_ONLY.includes(r))
  );
  return [postponed, ...rest];
}

export const CLOSE_REASONS = [
  "Купил/арендовал самостоятельно",
  "Купил/арендовал через другое агентство",
  "Передумал покупать/арендовать",
  "Не устроили цены",
  "Не найден подходящий объект",
  "Не выходит на связь",
  "Нет финансирования",
  "Отказ банка / ипотеки",
  "Изменились планы",
  "Другое",
];

// ТЗ: причина закрытия — только для раздела «Покупка»
export const CLOSE_REASONS_BUY_ONLY = ["Отказ банка / ипотеки"];

// Причины закрытия по разделу: «купил/арендовал»-формулировки различаются,
// «Отказ банка / ипотеки» — только покупка, без категории — прежний общий вариант
export function closeReasonsFor(category?: string): string[] {
  const arenda = category === "arenda";
  const prodaja = category === "prodaja";
  const split = (a: string, p: string, both: string) => (arenda ? a : prodaja ? p : both);
  return [
    split("Арендовал самостоятельно", "Купил самостоятельно", "Купил/арендовал самостоятельно"),
    split("Арендовал через другое агентство", "Купил через другое агентство", "Купил/арендовал через другое агентство"),
    split("Передумал арендовать", "Передумал покупать", "Передумал покупать/арендовать"),
    "Не устроили цены",
    "Не найден подходящий объект",
    "Не выходит на связь",
    "Нет финансирования",
    ...(arenda ? [] : CLOSE_REASONS_BUY_ONLY),
    "Изменились планы",
    "Другое",
  ];
}

export function reasonsFor(status: string, category?: string): string[] {
  if (status === PAUSED_STATUS) return pauseReasonsFor(category);
  if (status === CLOSED_LOST_STATUS) return closeReasonsFor(category);
  return [];
}

export function needsReason(status: string): boolean {
  return status === PAUSED_STATUS || status === CLOSED_LOST_STATUS;
}

export function clientStatusReasonError(status: unknown, reason: unknown, comment: unknown): string | null {
  if (typeof status !== "string" || !needsReason(status)) return null;
  const reasonText = typeof reason === "string" ? reason.trim() : "";
  if (!reasonText) return "Укажите причину изменения статуса";
  if (reasonText === "Другое" && (typeof comment !== "string" || !comment.trim())) {
    return "Добавьте комментарий к причине «Другое»";
  }
  return null;
}

export function needsResumeDate(status: string): boolean {
  return status === PAUSED_STATUS;
}

// Завершение подтверждается только после оформления сделки через /api/deals/complete.
export function newClientStatusFields(input: {
  completed?: unknown; reason?: unknown; status_comment?: unknown; resume_date?: unknown;
}) {
  const raw = input.completed ?? NEW_CLIENT_STATUS;
  if (typeof raw !== "string") return { error: "Выберите статус клиента" } as const;
  const status = activeClientStatus(raw.trim() || NEW_CLIENT_STATUS);
  if (!CLIENT_FUNNEL_STATUSES.some(value => value === status)) {
    return { error: "Выберите статус клиента" } as const;
  }
  const error = clientStatusReasonError(status, input.reason, input.status_comment);
  if (error) return { error } as const;
  const date = needsResumeDate(status) && typeof input.resume_date === "string" ? input.resume_date.trim() : "";
  if (needsResumeDate(status)) {
    const time = Date.parse(date + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) {
      return { error: "Укажите корректную дату повторного контакта" } as const;
    }
  }
  return {
    fields: {
      completed: status === DEAL_DONE_STATUS ? "Сделка в процессе" : status,
      reason: needsReason(status) && typeof input.reason === "string" ? input.reason.trim() : "",
      status_comment: needsReason(status) && typeof input.status_comment === "string" ? input.status_comment.trim() : "",
      resume_date: date,
    },
  } as const;
}

export const CLIENT_FUNNEL_COLORS: Record<string, string> = {
  "Новый Клиент": "bg-sky-100 text-sky-800",
  "Запрос уточняется": "bg-cyan-100 text-cyan-800",
  "Подбор объектов": "bg-blue-100 text-blue-800",
  "Варианты отправлены": "bg-indigo-100 text-indigo-800",
  "Просмотр": "bg-violet-100 text-violet-800",
  "Переговоры": "bg-amber-100 text-amber-800",
  "Подготовка к сделке": "bg-orange-100 text-orange-800",
  "Сделка в процессе": "bg-yellow-100 text-yellow-800",
  "Сделка завершена": "bg-green-100 text-green-800",
  "Заморожен": "bg-blue-100 text-blue-800",
  "Приостановлен": "bg-gray-100 text-gray-700",
  "Закрыт без сделки": "bg-red-100 text-red-800",
};

export const CLIENT_FUNNEL_STAT_COLORS: Record<string, string> = {
  "Новый Клиент": "text-sky-600",
  "Запрос уточняется": "text-cyan-600",
  "Подбор объектов": "text-blue-600",
  "Варианты отправлены": "text-indigo-600",
  "Просмотр": "text-violet-600",
  "Переговоры": "text-amber-600",
  "Подготовка к сделке": "text-orange-600",
  "Сделка в процессе": "text-yellow-600",
  "Сделка завершена": "text-green-600",
  "Заморожен": "text-blue-600",
  "Приостановлен": "text-gray-500",
  "Закрыт без сделки": "text-red-500",
};

export const CLIENT_CATEGORIES = ["VIP", "Приоритетный", "Обычный"] as const;

export const CLIENT_TAGS = [
  "VIP",
  "Инвестор",
  "Повторный клиент",
  "Срочный",
  "Требует внимания",
] as const;

export function availableClientTags(type: string): string[] {
  const commercial = ["Помещение", "Помещения"].includes(type);
  return commercial ? [...CLIENT_TAGS.filter(tag => !["Инвестор", "Требует внимания"].includes(tag)), "Партнёры"] : [...CLIENT_TAGS];
}

export function activeClientStatus(status: string): string {
  switch (status) {
    case "Варианты отправлены":
    case "Просмотр": return "Подбор объектов";
    case "В процессе":
    case "Подготовка к сделке": return "Сделка в процессе";
    case "Заморожен":
    case "Заморожено": return "Приостановлен";
    default: return status;
  }
}

export const PREMISE_TYPES = [
  "Отдельно стоящее здание",
  "В ЖК",
] as const;

export const FINISHING_TYPES = [
  "Черновая",
  "С ремонтом",
] as const;

export const CONTRACT_KINDS = [
  "Эксклюзивный",
  "Стандартный",
] as const;

export function parseTags(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter(x => typeof x === "string") : [];
  } catch {
    return raw.split(",").map(s => s.trim()).filter(Boolean);
  }
}
