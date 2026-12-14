import { AccessibilityPanel } from "@/components/accessibility-panel";
import { AccessibilityProvider } from "@/components/accessibility-context";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { clinic } from "@/lib/content";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <AccessibilityProvider>
      <a href="#main-content" className="skip-link">
        Перейти к содержимому
      </a>
      <SiteHeader primaryPhone={clinic.phones[0]} />
      <main id="main-content" className="flex-1">
        {children}
      </main>
      <SiteFooter />
      <AccessibilityPanel />
    </AccessibilityProvider>
  );
}
