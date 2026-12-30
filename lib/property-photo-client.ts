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
  return convertInBrowser(file);
}

async function convertInBrowser(file: File): Promise<File> {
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

async function uploadOne(file: File) {
  const form = new FormData();
  let prepared = await preparePhoto(file);
  form.append("photo", prepared);
  let retries = 0;
  for (;;) {
    const response = await fetch("/api/properties/photos", { method: "POST", body: form });
    const data = await response.json().catch(() => null);
    if (response.ok && typeof data?.path === "string" && data.path && Array.isArray(data.names)) {
      return { path: data.path as string, names: data.names as string[] };
    }
    // The browser may decode formats the server's AVIF encoder cannot read.
    if (response.status === 422 && prepared === file && typeof Image !== "undefined") {
      prepared = await convertInBrowser(file);
      form.set("photo", prepared);
      continue;
    }
    if (retries < 2 && [429, 502, 503, 504].includes(response.status)) {
      retries++;
      await new Promise(resolve => setTimeout(resolve, 500 * retries));
      continue;
    }
    throw new Error(data?.error || "Сервер не принял файл (" + response.status + ")");
  }
}

export async function uploadPropertyPhotoFiles(files: File[], onProgress: (count: number) => void) {
  const paths: string[] = [];
  const names: string[] = [];
  const discard = async () => {
    if (!names.length) return;
    try {
      const { error } = await createClient().storage.from("property-images").remove(names);
      if (error) console.error("[property-photos] cleanup:", error.message);
    } catch (error) {
      console.error("[property-photos] cleanup:", error);
    }
  };
  let next = 0;
  let completed = 0;
  let failure: Error | undefined;
  async function worker() {
    while (!failure && next < files.length) {
      const index = next++;
      const file = files[index];
      try {
        const saved = await uploadOne(file);
        paths[index] = saved.path;
        names.push(...saved.names);
        onProgress(++completed);
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Ошибка загрузки";
        failure ??= new Error(`Фото ${index + 1} из ${files.length} «${file.name}». ${reason}`);
      }
    }
  }
  // Wait for both pending uploads before deleting any variants on failure.
  await Promise.all([worker(), worker()]);
  if (failure) {
    await discard();
    throw failure;
  }
  return { paths, discard };
}
