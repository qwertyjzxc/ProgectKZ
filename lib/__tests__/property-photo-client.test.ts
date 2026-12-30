import { afterEach, expect, it, vi } from "vitest";
import { uploadPropertyPhotoFiles } from "@/lib/property-photo-client";

const remove = vi.hoisted(() => vi.fn(async () => ({ error: null })));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ storage: { from: () => ({ remove }) } }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const files = ["a", "b", "c"].map(x => new File([x], x + ".jpg", { type: "image/jpeg" }));
const saved = (name: string) => Response.json({ path: name, names: [name, name + "-thumb"] });

it("сохраняет порядок и повторяет только второй файл при временной ошибке", async () => {
  const attempts: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    const file = (options.body as FormData).get("photo") as File;
    attempts.push(file.name);
    if (file.name === "b.jpg" && attempts.filter(x => x === file.name).length === 1)
      return new Response("", { status: 502 });
    return saved(file.name);
  });
  const progress: number[] = [];
  const result = await uploadPropertyPhotoFiles(files, n => progress.push(n));
  expect(result.paths).toEqual(files.map(f => f.name));
  expect(attempts.sort()).toEqual(["a.jpg", "b.jpg", "b.jpg", "c.jpg"]);
  expect(progress).toEqual([1,2,3]);
  expect(remove).not.toHaveBeenCalled();
});

it("при ошибке формата показывает имя файла и очищает загруженные варианты", async () => {
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    const file = (options.body as FormData).get("photo") as File;
    return file.name === "b.jpg" ? Response.json({ error: "Ошибка формата" }, { status: 422 }) : saved(file.name);
  });
  await expect(uploadPropertyPhotoFiles(files.slice(0, 2), vi.fn())).rejects.toThrow(/b.jpg/);
  expect(remove).toHaveBeenCalledWith(["a.jpg", "a.jpg-thumb"]);
});
