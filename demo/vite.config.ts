import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { copyFileSync, existsSync } from 'node:fs';
export default defineConfig({
  plugins: [
    vue(),
    {
      name: 'standalone-tools',
      closeBundle() {
        for (const file of ['walk.js', 'device-pair.html', 'room-builder.html']) {
          if (existsSync(file)) copyFileSync(file, 'dist/' + file);
        }
      },
    },
  ],
  build: { rollupOptions: { input: ['index.html'] }, target: 'es2022', assetsDir: 'build' },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8768',
      '/assets': 'http://127.0.0.1:8768',
      '/vendor': 'http://127.0.0.1:8768',
    },
  },
});
