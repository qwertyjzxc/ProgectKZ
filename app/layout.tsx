import type { Metadata } from "next";
import { TooltipProvider } from "@/components/ui/tooltip";
import { themeScript } from "@/lib/theme";
import "./globals.css";
export const metadata: Metadata = { title: "kzproject — CRM", description: "Управление недвижимостью" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru" suppressHydrationWarning className="h-full antialiased">
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body className="h-full bg-[#f1f4f9] dark:bg-background"><TooltipProvider>{children}</TooltipProvider></body>
    </html>
  );
}
