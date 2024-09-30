// @ts-check
import { defineConfig } from 'astro/config';

import tailwind from '@astrojs/tailwind';
import db from '@astrojs/db';
import svelte from '@astrojs/svelte';

import clerk from '@clerk/astro'
import node from '@astrojs/node'

// https://astro.build/config
export default defineConfig({
  integrations: [tailwind(), db(), svelte(), clerk()],
  adapter: node({ mode: 'standalone' }),
  output: 'server'
});
