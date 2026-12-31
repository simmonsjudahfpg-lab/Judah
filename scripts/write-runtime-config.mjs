import { writeFile } from 'node:fs/promises';

const apiBase = (process.env.RIVL_API_URL || '').trim().replace(/\/$/, '');
const privacyUrl = (process.env.RIVL_PRIVACY_URL || '').trim().replace(/\/$/, '');
if (apiBase && !/^https:\/\//i.test(apiBase)) {
  throw new Error('RIVL_API_URL must be an HTTPS URL for mobile builds.');
}
if (privacyUrl && !/^https:\/\//i.test(privacyUrl)) {
  throw new Error('RIVL_PRIVACY_URL must be an HTTPS URL.');
}
const config = `window.RIVL_CONFIG = Object.freeze(${JSON.stringify({API_BASE:apiBase,PRIVACY_URL:privacyUrl})});\n`;
await Promise.all([writeFile('web/runtime-config.js', config), writeFile('web/public/runtime-config.js', config)]);
if (!apiBase) console.warn('RIVL_API_URL is not set: the web preview uses same-origin API requests; native apps need a deployed HTTPS API URL.');
