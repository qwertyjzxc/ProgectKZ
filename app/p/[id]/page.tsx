import type { Metadata } from "next";
import { cache } from "react";
import { serviceClient } from "@/lib/supabase/service";
import { notFound } from "next/navigation";
import PropertyGallery from "@/components/PropertyGallery";
import { formatMoney } from "@/lib/format";
import { propertyPhotoUrls } from "@/lib/property-photos";
import { propertyDisplayTitle } from "@/lib/property-title";

interface PublicProperty {
  title: string;
  price: number;
  deal_type?: string;
  rental_price?: number | null;
  rooms: number | null;
  address: string;
  description: string;
  image_url?: string;
  image_urls?: string[];
  city?: string;
  building_type?: string;
  complex_name?: string;
  year_built?: number;
  area?: number;
  area_unit?: string | null;
  property_type?: string;
  plot_shape?: string | null;
  relief?: string | null;
  restrictions?: string | null;
  bathroom?: string;
  ceiling_height?: number;
}

const getPublicProperty = cache(async (id: string) => {
  const { data: raw } = await serviceClient.from("properties")
    .select("title,price,rental_price,deal_type,rooms,address,description,image_url,image_urls,city,building_type,complex_name,year_built,area,area_unit,bathroom,ceiling_height,property_type,plot_shape,relief,restrictions")
    .eq("id", id).eq("status", "Активно").single();
  if (!raw) notFound();
  return raw as unknown as PublicProperty;
});

function propertyImages(p: PublicProperty): string[] {
  return propertyPhotoUrls(p.image_url, p.image_urls);
}

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = await getPublicProperty((await params).id);
  const title = propertyDisplayTitle(p);
  const description = [p.price ? formatMoney(p.price) : "", p.deal_type === "both" && p.rental_price ? "Аренда " + formatMoney(p.rental_price) + "/мес" : "", p.complex_name, p.address]
    .filter(Boolean).join(" · ") || "Объявление Romanov Estate";
  const image = propertyImages(p).find(url => /^https?:\/\//i.test(url));

  return {
    title,
    description,
    openGraph: { title, description, images: image ? [image] : undefined, type: "website" },
  };
}

export default async function PublicPropertyPage({ params }: Props) {
  const p = await getPublicProperty((await params).id);
  const images = propertyImages(p);
  const saleLand = p.property_type === "Участок" && ["both", "pokupka", "prodaja", "Продажа"].includes(p.deal_type || "");

  return (
    <div className="min-h-screen bg-white">
      <div className="border-b"><div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center text-sm text-gray-500"><span className="text-gray-900 font-medium">Объявление</span></div></div>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className="space-y-5 order-2 lg:order-1">
          <h1 className="text-2xl sm:text-3xl font-semibold text-gray-900 leading-tight">{propertyDisplayTitle(p)}</h1>
          <p className="text-3xl font-bold text-gray-900 dark:text-price">{formatMoney(p.price)}{p.deal_type === "arenda" && "/мес"}</p>
          {p.deal_type === "both" && <p className="text-lg font-medium text-gray-700">Аренда {formatMoney(p.rental_price || 0)}/мес</p>}
          <div className="space-y-2 text-base text-gray-700">
            {p.property_type && <p><span className="text-gray-400 w-36 inline-block">Тип объекта:</span> {p.property_type}</p>}
            {p.rooms != null && !["Помещение", "Помещения", "Земля", "Участок"].includes(p.property_type || "") && <p><span className="text-gray-400 w-36 inline-block">Кол-во комнат:</span> {p.rooms}</p>}
            {p.address && <p><span className="text-gray-400 w-36 inline-block">Адрес:</span> {p.address}</p>}
            {p.city && <p><span className="text-gray-400 w-36 inline-block">Город:</span> {p.city}</p>}
            {p.building_type && <p><span className="text-gray-400 w-36 inline-block">Тип дома:</span> {p.building_type}</p>}
            {p.complex_name && <p><span className="text-gray-400 w-36 inline-block">Жилой комплекс:</span> {p.complex_name}</p>}
            {p.year_built && <p><span className="text-gray-400 w-36 inline-block">Год постройки:</span> {p.year_built}</p>}
            {p.area && <p><span className="text-gray-400 w-36 inline-block">Площадь:</span> {p.area} {p.area_unit || "м²"}</p>}
            {saleLand && p.plot_shape && <p><span className="text-gray-400 w-36 inline-block">Форма участка:</span> {p.plot_shape}</p>}
            {saleLand && p.relief && <p><span className="text-gray-400 w-36 inline-block">Рельеф:</span> {p.relief}</p>}
            {saleLand && p.restrictions && <p><span className="text-gray-400 w-36 inline-block">Ограничения:</span> {p.restrictions}</p>}
            {p.bathroom && <p><span className="text-gray-400 w-36 inline-block">Санузел:</span> {p.bathroom}</p>}
            {p.ceiling_height && <p><span className="text-gray-400 w-36 inline-block">Потолки:</span> {p.ceiling_height} м</p>}
          </div>
          <hr className="border-gray-200" />
          {p.description && (<div><h2 className="text-base font-semibold text-gray-900 mb-2">Описание</h2><p className="text-gray-600 leading-relaxed whitespace-pre-wrap text-sm">{p.description}</p></div>)}
        </div>
        <div className="order-1 lg:order-2"><PropertyGallery images={images} /></div>
      </div>
      {/* Map */}
      {(p.address || p.city) && (
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pb-6">
          <h2 className="text-base font-semibold text-gray-900 mb-3">Расположение</h2>
          <div className="rounded-2xl overflow-hidden border h-72 sm:h-96">
            <iframe
              src={`https://yandex.ru/map-widget/v1/?text=${encodeURIComponent([p.city, p.address].filter(Boolean).join(', '))}&z=15`}
              width="100%"
              height="100%"
              frameBorder="0"
              allowFullScreen
              className="w-full h-full"
            />
          </div>
        </div>
      )}

      <div className="border-t mt-8"><div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 text-xs text-gray-400 text-center">Romanov Estate</div></div>
    </div>
  );
}
