import { defineConfig } from 'wxt';

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifestVersion: 3,
  manifest: {
    name: 'LexiWeb',
    description:
      'Privacy-first reading accessibility tools for people with dyslexia.',
    version: '0.1.0',
    permissions: ['activeTab', 'scripting', 'storage', 'offscreen', 'alarms'],
    host_permissions: [
      'https://huggingface.co/*',
      'http://127.0.0.1/*',
      'http://localhost/*',
    ],
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
    optional_host_permissions: [
      'https://*/*',
      'http://*/*',
    ],
    web_accessible_resources: [
      {
        resources: ['fonts/*.woff2'],
        matches: [
          'https://*/*',
          'http://*/*',
        ],
      },
    ],
  },
});
