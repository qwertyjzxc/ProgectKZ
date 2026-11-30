"use client";
import { Select, SelectOption } from "@/components/ui/select";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Search, ChevronDown } from "lucide-react";
import {
  KRISHA_BUILDING_TYPES, KRISHA_CONDITIONS, KRISHA_SELLERS,
  KRISHA_PROP_TYPES, KRISHA_PROP_TYPE_LABELS,
} from "@/lib/krisha-filters";

export interface SearchFilters {
  dealType: string;
  propType: string;
  district: string;
  jc: string;
  rooms: string | null;
  budgetFrom: string;
  budgetTo: string;
  areaFrom: string;
  areaTo: string;
  floorFrom: string;
  floorTo: string;
  yearFrom: string;
  yearTo: string;
  condition: string;
  buildingType: string;
  seller: string;
}

export const EMPTY_FILTERS: SearchFilters = {
  dealType: "", propType: "", district: "", jc: "", rooms: null,
  budgetFrom: "", budgetTo: "", areaFrom: "", areaTo: "",
  floorFrom: "", floorTo: "", yearFrom: "", yearTo: "",
  condition: "", buildingType: "", seller: "",
};

// «40000000» → «40 000 000»: поле хранит только цифры, на экране — с разрядами
const onlyDigits = (v: string) => v.replace(/\D/g, "");
const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, " ");


function NumberField({ value, onChange, placeholder, grouped = false }: { value: string; onChange: (v: string) => void; placeholder: string; grouped?: boolean }) {
  return (
    <Input
      inputMode="numeric"
      value={grouped ? group(value) : value}
      onChange={e => onChange(onlyDigits(e.target.value))}
      placeholder={placeholder}
      className="h-9 bg-gray-50 text-sm"
 />
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><label className="text-xs text-gray-500 mb-1.5 block">{label}</label>{children}</div>;
}

export default function FilterPanel({
  onSearch,
  autoApply = true,
}: {
  onSearch?: (filters: SearchFilters) => void;
  autoApply?: boolean;
}) {
  const [f, setF] = useState<SearchFilters>(EMPTY_FILTERS);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [districtOptions, setDistrictOptions] = useState<string[]>([]);
  const [complexOptions, setComplexOptions] = useState<string[]>([]);
  const set = <K extends keyof SearchFilters>(k: K, v: SearchFilters[K]) => setF(prev => ({ ...prev, [k]: v }));

  useEffect(() => {
    fetch("/api/districts")
      .then((res) => res.json())
      .then((d) => setDistrictOptions(Array.isArray(d) ? d.map((x: { name: string }) => x.name) : []))
      .catch(() => setDistrictOptions([]));
    fetch("/api/residential-complexes")
      .then((res) => res.json())
      .then((d) => setComplexOptions(Array.isArray(d) ? d.map((x: { name: string }) => x.name) : []))
      .catch(() => setComplexOptions([]));
  }, []);

  const onSearchRef = useRef(onSearch);
  const firstRender = useRef(true);
  useEffect(() => {
    onSearchRef.current = onSearch;
  });

  useEffect(() => {
    if (!autoApply) return;
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const timer = setTimeout(() => onSearchRef.current?.(f), 600);
    return () => clearTimeout(timer);
  }, [autoApply, f]);

  const rent = f.dealType === "Аренда";
  // Единица цены зависит от сделки (ТЗ п.15.7): продажа — ₸, аренда — ₸/мес
  const unit = rent ? "₸/мес" : "₸";
  const ph = rent ? ["300 000", "500 000"] : ["40 000 000", "60 000 000"];
  const advancedCount = [f.areaFrom, f.areaTo, f.floorFrom, f.floorTo, f.yearFrom, f.yearTo, f.condition, f.buildingType, f.seller].filter(Boolean).length;

  return (
    <div className="bg-white rounded-xl shadow-sm border p-5">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-semibold text-gray-800">Фильтры</h2>
        <Button variant="ghost" size="sm" onClick={() => setF(EMPTY_FILTERS)} className="text-xs">Сбросить</Button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-4">
        <Field label="Тип сделки">
          <Select aria-label="Тип сделки" value={f.dealType} onChange={next => set("dealType", next)}>
            <SelectOption value="">Все</SelectOption><SelectOption>Продажа</SelectOption><SelectOption>Аренда</SelectOption>
          </Select>
        </Field>
        <Field label="Тип объекта">
          <Select aria-label="Тип объекта" value={f.propType} onChange={next => set("propType", next)}>
            <SelectOption value="">Все</SelectOption>
            {KRISHA_PROP_TYPES.map(t => <SelectOption key={t} value={t}>{KRISHA_PROP_TYPE_LABELS[t]}</SelectOption>)}
          </Select>
        </Field>
        <Field label="Район">
          <Select aria-label="Район" value={f.district} onChange={next => set("district", next)}>
            <SelectOption value="">Любой</SelectOption>{districtOptions.map(d => <SelectOption key={d}>{d}</SelectOption>)}
          </Select>
        </Field>
        <Field label="Жилой комплекс">
          <Select aria-label="Жилой комплекс" value={f.jc} onChange={next => set("jc", next)}>
            <SelectOption value="">Любой</SelectOption>{complexOptions.map(c => <SelectOption key={c}>{c}</SelectOption>)}
          </Select>
        </Field>
        <Field label="Кол-во комнат">
          <div className="flex gap-1">
            {["1", "2", "3", "4", "5+"].map(v => (
              <button key={v} type="button" onClick={() => set("rooms", f.rooms === v ? null : v)}
                className={"flex-1 h-9 rounded-lg border text-sm font-medium transition-colors " + (f.rooms === v ? "bg-blue-600 text-white border-blue-600" : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50")}>{v}</button>
            ))}
          </div>
        </Field>
        <Field label={"Цена, " + unit}>
          <div className="flex items-center gap-2">
            <NumberField grouped value={f.budgetFrom} onChange={v => set("budgetFrom", v)} placeholder={"от " + ph[0]} />
            <span className="text-gray-400">—</span>
            <NumberField grouped value={f.budgetTo} onChange={v => set("budgetTo", v)} placeholder={"до " + ph[1]} />
          </div>
        </Field>
      </div>

      <button
        type="button"
        onClick={() => setShowAdvanced(v => !v)}
        className="mt-4 inline-flex items-center gap-1.5 text-sm text-blue-600 hover:text-blue-700"
        aria-expanded={showAdvanced}
>
        <ChevronDown className={"w-4 h-4 transition-transform " + (showAdvanced ? "rotate-180" : "")} />
        Расширенные фильтры{advancedCount> 0 ? " · " + advancedCount : ""}
      </button>

      {showAdvanced && (
        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-4">
          <Field label="Площадь, м²">
            <div className="flex items-center gap-2">
              <NumberField value={f.areaFrom} onChange={v => set("areaFrom", v)} placeholder="от" />
              <span className="text-gray-400">—</span>
              <NumberField value={f.areaTo} onChange={v => set("areaTo", v)} placeholder="до" />
            </div>
          </Field>
          <Field label="Этаж">
            <div className="flex items-center gap-2">
              <NumberField value={f.floorFrom} onChange={v => set("floorFrom", v)} placeholder="от" />
              <span className="text-gray-400">—</span>
              <NumberField value={f.floorTo} onChange={v => set("floorTo", v)} placeholder="до" />
            </div>
          </Field>
          <Field label="Год постройки">
            <div className="flex items-center gap-2">
              <NumberField value={f.yearFrom} onChange={v => set("yearFrom", v)} placeholder="от" />
              <span className="text-gray-400">—</span>
              <NumberField value={f.yearTo} onChange={v => set("yearTo", v)} placeholder="до" />
            </div>
          </Field>
          <Field label="Состояние / ремонт">
            <Select aria-label="Состояние / ремонт" value={f.condition} onChange={next => set("condition", next)}>
              <SelectOption value="">Не важно</SelectOption>{Object.keys(KRISHA_CONDITIONS).map(c => <SelectOption key={c}>{c}</SelectOption>)}
            </Select>
          </Field>
          <Field label="Тип дома">
            <Select aria-label="Тип дома" value={f.buildingType} onChange={next => set("buildingType", next)}>
              <SelectOption value="">Не важно</SelectOption>{Object.keys(KRISHA_BUILDING_TYPES).map(c => <SelectOption key={c}>{c}</SelectOption>)}
            </Select>
          </Field>
          <Field label="Кто продаёт / сдаёт">
            <Select aria-label="Кто продаёт / сдаёт" value={f.seller} onChange={next => set("seller", next)}>
              <SelectOption value="">Любой</SelectOption>{Object.keys(KRISHA_SELLERS).map(c => <SelectOption key={c}>{c}</SelectOption>)}
            </Select>
          </Field>
        </div>
      )}

      {autoApply ? (
        <p className="text-xs text-gray-400 mt-4">Объявления обновляются автоматически при изменении фильтров.</p>
      ) : (
        <div className="mt-6 flex justify-end">
          <Button onClick={() => onSearchRef.current?.(f)} className="bg-green-500 hover:bg-green-600 text-white px-10 py-2.5 text-base font-semibold shadow-md shadow-green-200">
            <Search className="w-4 h-4 mr-2" />Загрузить с Krisha
          </Button>
        </div>
      )}
    </div>
  );
}
