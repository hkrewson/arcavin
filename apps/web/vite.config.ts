import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const target = process.env.ARCAVIN_API_TARGET ?? 'http://127.0.0.1:8080';
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: process.env.ARCAVIN_MOCK_API === "1" ? {} : { '/api': { target }, '/health': { target } },
  },
});
