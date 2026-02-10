import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), basicSsl()],
  assetsInclude: ['**/*.glb','**/*.gltf', '**/*.mp3'],
  base: '/sky-is-free/',
  server: {
    // Expose on the local network so the VR headset browser can reach this machine.
    host: true,
    // HTTPS is required for WebXR on non-localhost origins.
    // basicSsl() generates a self-signed certificate automatically.
  },
})
