// @ts-check
// @ts-check
import { defineConfig } from 'astro/config';

import svelte from '@astrojs/svelte';
import db from '@astrojs/db';
import tailwind from '@astrojs/tailwind';

// https://astro.build/config
export default defineConfig({
  integrations: [svelte(), db(), tailwind()]
});