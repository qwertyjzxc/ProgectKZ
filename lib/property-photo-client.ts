import { createClient } from "@/lib/supabase/client";
import { validateUploadFile } from "@/lib/upload-guard";

async function preparePhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 1920 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Не удалось обработать фотографию");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", 0.82));
    if (!blob) throw new Error("Не удалось сжать фотографию");
    return blob;
  } catch {
    // Сохранить исходный файл, если браузер не умеет перекодировать этот формат.
    const error = validateUploadFile(file);
    if (error) throw new Error(error);
    if (!/^image\/(jpeg|png|webp|gif|avif|heic|heif|bmp|tiff)$/.test(file.type)) {
      throw new Error(`Не удалось открыть фото «${file.name}»`);
    }
    return file;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function uploadPropertyPhotoFiles(files: File[], onProgress: (count: number) => void) {
  if (!files.length) return { paths: [], discard: async () => {} };
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Войдите в CRM заново");
  const bucket = supabase.storage.from("property-images");
  const paths: string[] = [];
  const discard = async () => {
    if (!paths.length) return;
    try {
      const { error } = await bucket.remove(paths);
      if (error) console.error("[property-photos] cleanup:", error.message);
    } catch (error) {
      console.error("[property-photos] cleanup:", error);
    }
  };
  try {
    for (const file of files) {
      const blob = await preparePhoto(file);
      const extension = blob.type === "image/jpeg" ? "jpg" : blob.type.split("/")[1];
      const name = `${user.id}_${crypto.randomUUID()}.${extension}`;
      const { error } = await bucket.upload(name, blob, {
        contentType: blob.type, cacheControl: "31536000", upsert: false,
      });
      if (error) throw new Error(`Не удалось загрузить фото «${file.name}»: ${error.message}`);
      paths.push(name);
      onProgress(paths.length);
    }
  } catch (error) {
    await discard();
    throw error;
  }
  return { paths, discard };
}
