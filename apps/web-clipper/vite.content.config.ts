import { defineConfig } from 'vite';
import path from 'node:path';

export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2022',
    minify: true,
    lib: {
      entry: path.resolve(__dirname, 'src/content/contentScript.ts'),
      name: 'YundianClipperContent',
      formats: ['iife'],
      fileName: () => 'content.js',
    },
    rollupOptions: {
      output: {
        extend: false,
        inlineDynamicImports: true,
      },
    },
  },
});
