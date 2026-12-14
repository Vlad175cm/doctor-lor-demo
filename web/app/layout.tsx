import type { Metadata, Viewport } from "next";
import "@fontsource-variable/onest/wght.css";
import "./globals.css";

const siteUrl =
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Доктор ЛОР — ЛОР-кабинет в Переславле-Залесском",
    template: "%s — Доктор ЛОР",
  },
  description:
    "ЛОР-кабинет «Доктор ЛОР» в Переславле-Залесском: консультации взрослым и детям, диагностика и процедуры. Онлайн-запись на консультацию.",
  robots: {
    index: false,
    follow: false,
    noarchive: true,
    nosnippet: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
  applicationName: "Доктор ЛОР",
  authors: [{ name: "ООО «Доктор ЛОР»" }],
};

export const viewport: Viewport = {
  themeColor: "#00595f",
  colorScheme: "light",
};

const accessibilityInit = `(function(){try{var s=JSON.parse(localStorage.getItem("doctor-lor-a11y")||"{}");var c=document.documentElement.classList;if(s.font===1)c.add("a11y-font-1");if(s.font===2)c.add("a11y-font-2");if(s.contrast)c.add("a11y-contrast");if(s.lineSpacing)c.add("a11y-spacing");if(s.letterSpacing)c.add("a11y-letter-spacing");if(s.hideImages)c.add("a11y-hide-images");if(s.serif)c.add("a11y-serif");}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" className="h-full" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: accessibilityInit }} />
      </head>
      <body className="flex min-h-full flex-col font-sans">
        {children}
      </body>
    </html>
  );
}
