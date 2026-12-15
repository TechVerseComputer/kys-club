import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://kysckalwa.vercel.app',
  build: { inlineStylesheets: 'always' }, // critical CSS inline = no render-blocking request
  // English at /, Hindi at /hi/, Marathi at /mr/ (pages in src/pages/hi and src/pages/mr reuse src/views)
  i18n: { locales: ['en', 'hi', 'mr'], defaultLocale: 'en', routing: { prefixDefaultLocale: false } },
});
