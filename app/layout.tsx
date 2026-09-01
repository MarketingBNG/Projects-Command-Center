import type { Metadata, Viewport } from 'next';
import { JetBrains_Mono, Outfit } from 'next/font/google';
import Providers from '@/components/Providers';
import './globals.css';

// OUTFIT, not Inter. The glass revamp specifies it as the display/UI face (spec §8), and
// the two are not interchangeable at these sizes — Outfit is geometric with a taller
// x-height, which is what makes the 12px type floor readable on a translucent card.
//
// The variable name stays --font-inter. It is plumbed into --font in globals.css and read
// by ~30 call sites through that; renaming it would be a rename of the token, not of the
// font, and the token is part of the legacy contract. The family it points at is the part
// that changed.
const outfit = Outfit({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-inter',
});

// 600 added: the revamp sets counts and IDs in mono at semibold, and next/font only ships
// the weights named here — asking for 600 in CSS without this silently synthesises it.
const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  display: 'swap',
  variable: '--font-jetbrains-mono',
});

// ── PRE-PAINT THEME STAMP ────────────────────────────────────────────────────────────
// This runs BEFORE the first paint and before any bundle, which is the only way to avoid
// a flash of the default theme: layout.tsx renders on the server and cannot read
// localStorage, so without it every load would paint the light canvas and then swap.
//
// It duplicates two things on purpose, because it cannot import: the `cc_settings` key
// (lib/client-cache.ts) and the four defaults (lib/prefs.ts). Change a default in one
// place and the first paint disagrees with the first render — the comment in prefs.ts
// says the same thing from the other end.
//
// Everything is wrapped: localStorage itself throws in a private window or with site data
// blocked, and a throw here would be an uncaught error before the app exists. The catch
// leaves the server-rendered defaults in place, which is a correct screen.
const THEME_BOOT = `try{
var c=JSON.parse(localStorage.getItem('cc_settings')||'{}'),e=document.documentElement,
t=c['gl.theme']==='glassdark'?'glassdark':'glass',
a=/^#[0-9a-f]{6}$/i.test(c['gl.accent']||'')?c['gl.accent']:'#F6D465',
m=['off','time','work'].indexOf(c['gl.ambience'])>-1?c['gl.ambience']:'off';
e.dataset.theme=t;e.dataset.solid=c['gl.solid']===true?'true':'false';e.dataset.ambience=m;
e.style.setProperty('--gl-acc',a);if(t==='glassdark')e.classList.add('dark');
}catch(_){}`;

export const metadata: Metadata = {
  title: 'BNG | Command Center v27',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // `dark` is NO LONGER a static class here, and data-theme is not rendered either. Both
  // are stamped by THEME_BOOT above, before paint, from the stored preference — the app
  // has two themes now (Glass and Glass dark) and the server cannot know which.
  //
  // The server therefore renders <html> bare and the script mutates it, which is exactly
  // the mismatch React warns about. suppressHydrationWarning is the intended escape hatch
  // for it and is scoped to this one element's attributes; it does not silence anything
  // inside <body>. Rendering data-theme="glass" here instead would trade the warning for
  // a real flash on every load for anyone using the dark theme.
  //
  // color-scheme is not set here either. It is declared per theme in globals.css, so the
  // native date picker and the scrollbars follow the theme rather than being pinned dark.
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${outfit.variable} ${jetbrainsMono.variable}`}
    >
      <head>
        {/* BLOCKING IS THE POINT. A deferred script, or next/script at any strategy, runs
            after first paint — which is the one thing this must not do. It is ~400 bytes
            and touches only documentElement. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
