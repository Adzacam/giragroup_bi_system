import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const proxyConfig = {
  '/api': {
    target: process.env.VITE_API_TARGET || 'http://localhost:8000',
    changeOrigin: true,
  },
  '/pipeline': {
    target: process.env.VITE_API_TARGET || 'http://localhost:8000',
    changeOrigin: true,
  },
  // V1.1-A7: WebSocket de notificaciones vía el gateway nginx (notifications-service no publica puerto al host)
  '/ws': {
    target: process.env.VITE_WS_TARGET || 'http://localhost',
    ws: true,
    changeOrigin: true,
  },
};

export default defineConfig({
  plugins: [react()],
  // V1.1-A9: Vitest + Testing Library (MIT); los __tests__ quedan junto a su módulo
  test: {
    environment: 'node',  // los __tests__ existentes renderizan con renderToStaticMarkup; los nuevos usan // @vitest-environment jsdom
    include: ['src/**/*.test.{js,jsx}'],
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
    watch: {
      usePolling: true,
      interval: 200,
    },
    proxy: proxyConfig
  },
  preview: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
    proxy: proxyConfig
  },
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            // V1.1-F6: lucide primero. Sus íconos PieChart/LineChart viven en archivos «…-chart.js» y la regla de
            // Chart.js los capturaba: el menú los importa y eso metía Chart.js entero en la carga inicial.
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }
            if (/[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(?:chart\.js|react-chartjs-2|chartjs-[^\\/]+|@kurkle)[\\/]/.test(id)) {
              return 'vendor-charts';
            }
            if (id.includes('@tanstack/react-query')) {
              return 'vendor-query';
            }
            if (id.includes('react-router-dom') || id.includes('react-router') || id.includes('@remix-run')) {
              return 'vendor-router';
            }
            if (id.includes('react-dom') || id.includes('/react/') || id.includes('\\react\\') || id.includes('scheduler')) {
              return 'vendor-react';
            }
          }
        }
      }
    }
  }
});
