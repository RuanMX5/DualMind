const { defineConfig } = require('vite');
const react = require('@vitejs/plugin-react').default;

// Política de seguridad de contenido solo para el build de producción (en
// desarrollo React Refresh necesita un script inline).
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'";

function cspPlugin() {
  return {
    name: 'dualmind-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`);
    },
  };
}

// Servidor en 5173 (lo espera dev:electron con wait-on) y salida en dist/.
module.exports = defineConfig({
  plugins: [react(), cspPlugin()],
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1600,
  },
});
