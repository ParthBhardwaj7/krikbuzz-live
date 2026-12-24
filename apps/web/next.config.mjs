import { resolve } from 'node:path';

/** The site is exported as static files and served by the API, so there is one address and one process. */
export default {
  output: 'export',
  reactStrictMode: true,
  images: { unoptimized: true },
  turbopack: { root: resolve(import.meta.dirname, '../..') },
};
