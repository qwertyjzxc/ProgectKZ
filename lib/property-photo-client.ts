import { createClient } from "@/lib/supabase/client";
import { validateUploadFile } from "@/lib/upload-guard";

// Leave room for multipart headers under the hosting platform's request size limit.
const PHOTO_REQUEST_BYTES = 3_800_000;

async function preparePhoto(file: File): Promise<File> {
  if (file.size <= PHOTO_REQUEST_BYTES) {
    const invalid = validateUploadFile(file);
    if (invalid) throw new Error(invalid);
    return file;
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Не удалось обработать фотографию");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    // Avoid unnecessary quality loss before the server produces the final AVIF versions.
    for (const quality of [0.94, 0.85, 0.7]) {
      let blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", quality));
      if (blob?.type !== "image/webp") {
        blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
      }
      if (blob && blob.size <= PHOTO_REQUEST_BYTES) {
        return new File([blob], blob.type === "image/webp" ? "photo.webp" : "photo.jpg", { type: blob.type });
      }
    }
    throw new Error("Не удалось сжать фотографию");
  } catch {
    throw new Error(`Не удалось подготовить фото «${file.name}». Попробуйте JPG, PNG или WebP.`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function uploadPropertyPhotoFiles(files: File[], onProgress: (count: number) => void) {
  if (!files.length) return { paths: [], discard: async () => {} };
  const bucket = createClient().storage.from("property-images");
  const paths: string[] = [];
  const names: string[] = [];
  const discard = async () => {
    if (!names.length) return;
    try {
      const { error } = await bucket.remove(names);
      if (error) console.error("[property-photos] cleanup:", error.message);
    } catch (error) {
      console.error("[property-photos] cleanup:", error);
    }
  };
  try {
    for (const file of files) {
      const form = new FormData();
      form.append("photo", await preparePhoto(file));
      const response = await fetch("/api/properties/photos", { method: "POST", body: form });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.path || !Array.isArray(data.names)) {
        throw new Error(data?.error || `Не удалось загрузить фото «${file.name}»`);
      }
      paths.push(data.path);
      names.push(...data.names);
      onProgress(paths.length);
    }
  } catch (error) {
    await discard();
    throw error;
  }
  return { paths, discard };
}
