import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HSE Workstation",
  description: "مساحة عملك الشخصية للصحة والسلامة والبيئة والتطوير المهني.",
  applicationName: "HSE Workstation",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ar" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
