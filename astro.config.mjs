import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://kysclub.pages.dev',
  build: { inlineStylesheets: 'always' }, // critical CSS inline = no render-blocking request
});
