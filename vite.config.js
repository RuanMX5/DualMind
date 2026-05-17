const { defineConfig } = require('vite');
const react = require('@vitejs/plugin-react').default;

// Configuración de Vite: servidor en 5173 (lo espera dev:electron via wait-on)
// y output a dist/ para que electron-builder lo empaquete.
module.exports = defineConfig({
  plugins: [react()],
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
