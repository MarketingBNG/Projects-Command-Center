import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import Providers from '@/components/Providers';
import './globals.css';

// Mirrors the two <link> tags at public/index.html:7-9 — same families, same
// weights, same display=swap. Exposed as CSS variables that globals.css feeds
// into --font / --mono, so none of the ~30 call sites had to change.
const inter = Inter({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-inter',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  display: 'swap',
  variable: '--font-jetbrains-mono',
});

export const metadata: Metadata = {
  title: 'BNG | Command Center v27',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // No theme provider and no colorScheme: the app is dark-only by design and has
  // never had a light palette. Anything that introduces `color-scheme` here would
  // repaint form controls and scrollbars that globals.css already styles.
  //
  // `dark` is a static class, not a toggle. shadcn components ship `dark:` variants
  // and globals.css scopes that variant to `.dark *`, so without this the shadcn
  // parts would resolve to their light branch inside an otherwise dark app. There
  // is nothing to switch it off.
  return (
    <html lang="en" className={`dark ${inter.variable} ${jetbrainsMono.variable}`}>
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
