"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectOption } from "@/components/ui/select";
import { pickerTrigger, popupOption, popupSurface, usePopover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const DATE_LABEL = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" });
const TIME_PATTERN = "(?:[01][0-9]|2[0-3]):[0-5][0-9]";
const TIME = new RegExp(`^${TIME_PATTERN}$`);

interface DatePickerProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  withTime?: boolean;
  required?: boolean;
  "aria-label"?: string;
}

function calendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00");
  return Number.isNaN(date.getTime()) ? null : date;
}

function dateKey(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, i) => String(part).padStart(i ? 2 : 4, "0")).join("-");
}

export default function DatePicker({
  value, onChange, placeholder = "Выберите дату", className, withTime = false, required, "aria-label": label,
}: DatePickerProps) {
  const [day = "", storedTime = ""] = value.split("T");
  const selected = calendarDate(day);
  const today = new Date();
  const [month, setMonth] = useState(() => selected ?? today);
  const [loaded, setLoaded] = useState(false);
  const [timeDraft, setTimeDraft] = useState<{ base: string; text: string }>();
  const time = timeDraft?.base === value ? timeDraft.text : storedTime.slice(0, 5);
  const { id, open, setAnchor, setPanel, getPanel, show: showPopover, hide: hidePopover, onToggle } = usePopover({ heightLimit: 380 });
  const focusDate = useRef("");
  const timeRef = useRef<HTMLInputElement>(null);
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const firstDay = new Date(year, monthIndex, 1);
  const offset = (firstDay.getDay() + 6) % 7;
  const days = Array.from({ length: 42 }, (_, index) => new Date(year, monthIndex, index - offset + 1));
  const firstYear = Math.min(1900, year);
  const lastYear = Math.max(today.getFullYear() + 20, year);

  useLayoutEffect(() => {
    if (!open || !focusDate.current) return;
    getPanel()?.querySelector<HTMLButtonElement>(`[data-date="${focusDate.current}"]`)?.focus();
    focusDate.current = "";
  }, [month, open, getPanel]);

  function pick(date: Date) {
    const nextTime = TIME.test(time) ? time : "00:00";
    onChange(dateKey(date) + (withTime ? "T" + nextTime : ""));
    setTimeDraft(undefined);
    hidePopover(!withTime);
    if (withTime) timeRef.current?.focus();
  }

  function show() {
    if (open) {
      hidePopover(true);
      return;
    }
    const next = selected ?? today;
    focusDate.current = dateKey(next);
    flushSync(() => {
      setLoaded(true);
      setMonth(next);
    });
    showPopover();
  }

  function moveDay(event: KeyboardEvent<HTMLButtonElement>, date: Date) {
    const weekDay = (date.getDay() + 6) % 7;
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekDay, End: 6 - weekDay };
    if (!(event.key in steps)) return;
    event.preventDefault();
    const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + steps[event.key]);
    if (next.getMonth() !== monthIndex) {
      focusDate.current = dateKey(next);
      setMonth(next);
    } else {
      getPanel()?.querySelector<HTMLButtonElement>(`[data-date="${dateKey(next)}"]`)?.focus();
    }
  }

  const trigger = (
    <button
      ref={setAnchor}
      type="button"
      className={cn(pickerTrigger, !selected && "text-muted-foreground", className)}
      data-slot="date-picker-trigger"
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={id}
      onClick={show}
    >
      <CalendarDays className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="truncate">{selected ? selected.toLocaleDateString("ru-RU") : placeholder}</span>
    </button>
  );

  return (
    <>
      {withTime ? (
        <div className="flex items-center gap-2">
          {trigger}
          <Input
            ref={timeRef}
            type="text"
            inputMode="numeric"
            aria-label="Время (часы и минуты)"
            placeholder="ЧЧ:ММ"
            maxLength={5}
            pattern={TIME_PATTERN}
            required={required || !!selected}
            value={time}
            className="h-9 w-20 shrink-0 bg-card text-center tabular-nums"
            onChange={event => {
              const raw = event.target.value;
              const digits = raw.replace(/\D/g, "").slice(0, 4);
              const text = digits.length > 2 ? digits.slice(0, 2) + ":" + digits.slice(2) : digits;
              setTimeDraft({ base: value, text });
              if (selected && TIME.test(text)) onChange(day + "T" + text);
            }}
          />
        </div>
      ) : trigger}
      <div
        ref={setPanel}
        id={id}
        popover="auto"
        role="dialog"
        aria-label="Календарь"
        className={cn(popupSurface, "w-[19rem] p-2.5")}
        onToggle={onToggle}
        onKeyDown={event => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          hidePopover(true);
        }}
      >
        {loaded && <>
        <div className="mb-2 grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-1">
          <button type="button" aria-label="Предыдущий месяц" className={cn(popupOption, "grid size-8 place-items-center")} onClick={() => setMonth(new Date(year, monthIndex - 1, 1))}>
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <Select value={monthIndex} onChange={value => setMonth(new Date(year, Number(value), 1))} aria-label="Месяц" className="h-8 px-2">
            {MONTHS.map((name, index) => <SelectOption key={name} value={index}>{name}</SelectOption>)}
          </Select>
          <Select value={year} onChange={value => setMonth(new Date(Number(value), monthIndex, 1))} aria-label="Год" className="h-8 w-auto px-2 tabular-nums">
            {Array.from({ length: lastYear - firstYear + 1 }, (_, i) => <SelectOption key={i} value={firstYear + i}>{firstYear + i}</SelectOption>)}
          </Select>
          <button type="button" aria-label="Следующий месяц" className={cn(popupOption, "grid size-8 place-items-center")} onClick={() => setMonth(new Date(year, monthIndex + 1, 1))}>
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center" aria-label={MONTHS[monthIndex] + " " + year}>
          {WEEKDAYS.map(name => <span key={name} className="py-1 text-xs font-medium text-muted-foreground">{name}</span>)}
          {days.map(date => {
            const key = dateKey(date);
            const picked = key === day;
            const current = key === dateKey(today);
            const inMonth = date.getMonth() === monthIndex;
            return (
              <button
                key={key}
                type="button"
                tabIndex={key === (selected?.getMonth() === monthIndex && selected.getFullYear() === year ? day : dateKey(firstDay)) ? 0 : -1}
                data-date={key}
                aria-label={DATE_LABEL.format(date)}
                aria-pressed={picked}
                aria-current={current ? "date" : undefined}
                className={cn(popupOption, "h-8 text-center tabular-nums",
                  !inMonth && "text-muted-foreground/70",
                  current && "font-semibold ring-1 ring-inset ring-blue-400/50",
                  picked && "bg-blue-600 font-semibold text-white hover:bg-blue-700 focus-visible:bg-blue-700 dark:hover:bg-blue-700 dark:focus-visible:bg-blue-700")}
                onKeyDown={event => moveDay(event, date)}
                onClick={() => pick(date)}
              >{date.getDate()}</button>
            );
          })}
        </div>
        <div className="mt-2 flex items-center justify-between border-t border-border pt-2 text-xs">
          <button type="button" className="rounded px-2 py-1.5 font-medium text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-accent" onClick={() => pick(today)}>Сегодня</button>
          {value && <button type="button" className="rounded px-2 py-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => { onChange(""); setTimeDraft(undefined); hidePopover(true); }}>Очистить</button>}
        </div>
        </>}
      </div>
    </>
  );
}
