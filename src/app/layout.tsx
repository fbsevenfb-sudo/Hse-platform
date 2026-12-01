import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HSE Workstation",
  description: "Your personal Health, Safety and Environment workspace.",
  applicationName: "HSE Workstation",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
