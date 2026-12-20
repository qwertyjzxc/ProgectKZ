import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { optimizePropertyPhoto } from "@/lib/image-convert";
import { validateUploadFile } from "@/lib/upload-guard";

const BUCKET = "property-images";

export function propertyUploadedPhotoUrls(supabase: SupabaseClient, userId: string, entries: FormDataEntryValue[]): string[] {
  const bucket = supabase.storage.from(BUCKET);
  return [...new Set(entries.map(entry => {
    if (typeof entry !== "string" || !entry.startsWith(userId + "_") ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(webp|jpg|png|gif|avif|heic|heif|bmp|tiff)$/i.test(entry.slice(userId.length + 1))) {
      throw new Error("Некорректная ссылка на загруженную фотографию");
    }
    return bucket.getPublicUrl(entry).data.publicUrl;
  }))];
}

export async function uploadPropertyPhotos(
  supabase: SupabaseClient, userId: string, entries: FormDataEntryValue[],
): Promise<{ urls: string[]; discard: () => Promise<void>; error?: string; status?: number }> {
  const bucket = supabase.storage.from(BUCKET);
  const names: string[] = [];
  const urls: string[] = [];
  const discard = async () => {
    if (!names.length) return;
    try {
      const { error } = await bucket.remove(names);
      if (error) console.error("[property-photos] cleanup:", error.message);
    } catch (error) {
      console.error("[property-photos] cleanup:", error);
    }
  };

  const files: File[] = [];
  for (const entry of entries) {
    if (typeof entry === "string") return { urls, discard, error: "Ожидается файл фотографии", status: 400 };
    const error = validateUploadFile(entry);
    if (error) return { urls, discard, error, status: 400 };
    files.push(entry);
  }

  for (const file of files) {
    try {
      const converted = await optimizePropertyPhoto(Buffer.from(await file.arrayBuffer()));
      const extension = converted.ext || file.name.match(/\.([a-z0-9]{1,10})$/i)?.[1] || "jpg";
      const name = `${userId}_${randomUUID()}.${extension}`;
      const { error } = await bucket.upload(name, converted.buffer, {
        contentType: converted.contentType || file.type || "application/octet-stream",
        upsert: false,
        cacheControl: "31536000",
      });
      if (error) throw error;
      names.push(name);
      urls.push(bucket.getPublicUrl(name).data.publicUrl);
    } catch (error) {
      console.error("[property-photos] upload:", error);
      await discard();
      return { urls: [], discard, error: `Не удалось загрузить фото «${file.name}»`, status: 502 };
    }
  }
  return { urls, discard };
}
