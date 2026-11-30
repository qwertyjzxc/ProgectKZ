"use client";

import { Children, isValidElement, useRef } from "react";
import type { ComponentType, KeyboardEvent, ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { pickerTrigger, popupOption, popupSurface, usePopover } from "./popover";

type OptionProps = { value?: string | number; disabled?: boolean; children: ReactNode };
type SelectProps = {
  value: string | number | null | undefined;
  onChange: (value: string) => void;
  children: ReactNode;
  className?: string;
  id?: string;
  disabled?: boolean;
  "aria-label"?: string;
};

export const SelectOption: ComponentType<OptionProps> = () => null;

function optionText(children: ReactNode): string {
  return Children.toArray(children).map(child =>
    typeof child === "string" || typeof child === "number" ? String(child) : "",
  ).join("").trim();
}

export function Select({ value, onChange, children, className, disabled, ...props }: SelectProps) {
  const { id, open, setAnchor, setPanel, show: showPopover, hide: hidePopover, onToggle } = usePopover({ matchWidth: true });
  const itemsRef = useRef<Array<HTMLButtonElement | null>>([]);
  const typeahead = useRef({ query: "", at: 0 });
  const options = Children.toArray(children).flatMap(child => {
    if (!isValidElement<OptionProps>(child) || child.type !== SelectOption) return [];
    const label = optionText(child.props.children);
    return [{ label, value: String(child.props.value ?? label), disabled: child.props.disabled }];
  });
  const selected = options.findIndex(option => option.value === String(value ?? ""));
  const label = options[selected]?.label || String(value ?? "") || "Выберите значение";

  const move = (target: number) => itemsRef.current[target]?.focus();
  const enabled = options.flatMap((option, index) => option.disabled ? [] : [index]);
  const show = (fromEnd = false) => {
    showPopover();
    move(enabled.includes(selected) ? selected : enabled.at(fromEnd ? -1 : 0) ?? -1);
  };

  function onListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const current = itemsRef.current.findIndex(item => item === event.target);
    const index = enabled.indexOf(current);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      hidePopover(true);
    } else if (event.key === "Tab") {
      hidePopover(true);
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) && enabled.length) {
      event.preventDefault();
      const target = event.key === "Home" ? enabled[0] : event.key === "End" ? enabled.at(-1)! :
        enabled[(index + (event.key === "ArrowDown" ? 1 : enabled.length - 1)) % enabled.length];
      move(target);
    } else if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = event.timeStamp;
      const query = (now - typeahead.current.at < 650 ? typeahead.current.query : "") + event.key.toLocaleLowerCase("ru");
      typeahead.current = { query, at: now };
      const ordered = [...enabled.slice(index + 1), ...enabled.slice(0, index + 1)];
      const target = ordered.find(item => options[item].label.toLocaleLowerCase("ru").startsWith(query));
      if (target !== undefined) move(target);
    }
  }

  return (
    <>
      <button
        {...props}
        type="button"
        ref={setAnchor}
        className={cn(pickerTrigger, "justify-between", className)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        disabled={disabled}
        data-slot="select-trigger"
        onClick={() => open ? hidePopover(true) : show()}
        onKeyDown={event => {
          if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
          event.preventDefault();
          show(event.key === "ArrowUp");
        }}
      >
        <span className="truncate">{label}</span>
        <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
      </button>
      <div
        ref={setPanel}
        id={id}
        popover="auto"
        role="listbox"
        aria-label={props["aria-label"] || "Варианты выбора"}
        tabIndex={-1}
        className={cn(popupSurface, "w-max max-w-[min(24rem,var(--popup-width))] p-1")}
        onToggle={onToggle}
        onKeyDown={onListKeyDown}
      >
        {options.map((option, index) => (
          <button
            key={index}
            ref={el => { itemsRef.current[index] = el; }}
            type="button"
            role="option"
            tabIndex={-1}
            disabled={option.disabled}
            aria-selected={index === selected}
            className={cn(popupOption, "flex w-full items-center justify-between gap-3 px-2.5 py-2 disabled:opacity-50",
              index === selected && "bg-blue-50 font-medium text-blue-700 dark:bg-accent dark:text-foreground")}
            onClick={() => {
              onChange(option.value);
              hidePopover(true);
            }}
          >
            <span className="min-w-0 break-words">{option.label}</span>
            {index === selected && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
          </button>
        ))}
      </div>
    </>
  );
}
