import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: true, // Allow LAN access for direct iPhone Safari testing
    port: 5173,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
        },
      },
    },
  },
});
