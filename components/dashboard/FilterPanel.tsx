"use client";
import { Select, SelectOption } from "@/components/ui/select";
import { useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import RoomCountSelect from "@/components/RoomCountSelect";
import { roomOptions } from "@/lib/room-options";
import { ExternalLink, ChevronDown } from "lucide-react";
import { buildKrishaUrl } from "@/lib/krisha-links";
import { getReference } from "@/lib/ref-cache";
import {
  KRISHA_BUILDING_TYPES, KRISHA_CONDITIONS, KRISHA_SELLERS,
  KRISHA_PROP_TYPES, KRISHA_PROP_TYPE_LABELS,
} from "@/lib/krisha-filters";

interface SearchFilters {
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

const DEFAULT_FILTERS: SearchFilters = {
  dealType: "Продажа", propType: "Квартира", district: "", jc: "", rooms: null,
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

export default function FilterPanel() {
  const [f, setF] = useState<SearchFilters>(DEFAULT_FILTERS);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [districtOptions, setDistrictOptions] = useState<string[]>([]);
  const [complexOptions, setComplexOptions] = useState<string[]>([]);
  const set = <K extends keyof SearchFilters>(k: K, v: SearchFilters[K]) => setF(prev => prev[k] === v ? prev : { ...prev, [k]: v });

  useEffect(() => {
    let active = true;
    getReference("districts").then(options => { if (active) setDistrictOptions(options); });
    getReference("residential-complexes").then(options => { if (active) setComplexOptions(options); });
    return () => { active = false; };
  }, []);

  const showRooms = ["Квартира", "Дом", "Зарубежная"].includes(f.propType);
  const selectedRooms = showRooms ? roomOptions(f.rooms ?? "") : [];
  const rent = f.dealType === "Аренда";
  // Единица цены зависит от сделки (ТЗ п.15.7): продажа — ₸, аренда — ₸/мес
  const unit = rent ? "₸/мес" : "₸";
  const ph = rent ? ["300 000", "500 000"] : ["40 000 000", "60 000 000"];
  const advancedCount = [f.areaFrom, f.areaTo, f.floorFrom, f.floorTo, f.yearFrom, f.yearTo, f.condition, f.buildingType, f.seller].filter(Boolean).length;

  return (
    <div className="crm-panel p-4">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-foreground">Поиск объявлений в Шымкенте</h2>
          <p className="mt-1 text-xs text-muted-foreground">Результаты откроются на Krisha.kz в новой вкладке.</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setF(DEFAULT_FILTERS)}>Сбросить фильтры</Button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-4">
        <Field label="Тип сделки">
          <Select aria-label="Тип сделки" value={f.dealType} onChange={next => set("dealType", next)}>
            <SelectOption>Продажа</SelectOption><SelectOption>Аренда</SelectOption>
          </Select>
        </Field>
        <Field label="Тип объекта">
          <Select aria-label="Тип объекта" value={f.propType} onChange={next => set("propType", next)}>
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
        {showRooms && <Field label="Кол-во комнат">
          <RoomCountSelect value={f.rooms ?? ""} onChange={value => set("rooms", value)} />
        </Field>}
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

      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        {selectedRooms.length > 1 && <span className="text-sm text-muted-foreground">Результаты на Krisha.kz</span>}
        {(selectedRooms.length ? selectedRooms : [undefined]).map(rooms => (
          <a key={rooms ?? "all"} className={buttonVariants({ variant: "blue", size: "lg" })}
            href={buildKrishaUrl({ ...f, rooms })} target="_blank" rel="noreferrer">
            {selectedRooms.length > 1 ? rooms + " комн." : "Открыть результаты на Krisha.kz"} <ExternalLink className="size-4" />
          </a>
        ))}
      </div>
    </div>
  );
}
