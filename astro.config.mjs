// @ts-check
import { defineConfig } from 'astro/config';
import vue from '@astrojs/vue';
import { generatedRootFiles } from './src/lib/content/build-files.js';

// https://astro.build/config
export default defineConfig({
  integrations: [vue(), generatedRootFiles()],
});
