import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Non-VITE_ variables the browser bundle needs, read at build time from .env.local or the
  // Vercel environment. Only list values that are safe to make public.
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  return {
    plugins: [react()],
    define: {
      __PRIVACY_CONTACT_EMAIL__: JSON.stringify(env.PRIVACY_CONTACT_EMAIL ?? ''),
    },
  }
})
