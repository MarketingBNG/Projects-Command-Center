// Tailwind v4 has no JS config and no separate autoprefixer step; the single
// PostCSS plugin does both. The theme itself lives in app/globals.css, in the
// @theme block that maps Tailwind's colour names onto the app's existing tokens.
//
// `plugins` MUST be an object here, not the ['@tailwindcss/postcss'] array form
// the Tailwind docs show. Next.js reads this file itself, and with the array form
// `next dev` compiles the page and then dies loading it — the pages-router
// webpack runtime ends up requiring ./996.js from .next/server while the chunk is
// emitted to .next/server/chunks, and every request returns 500. `next build` is
// unaffected, so this only ever shows up in dev.
const config = {
  plugins: {
    '@tailwindcss/postcss': {},
  },
};

export default config;
