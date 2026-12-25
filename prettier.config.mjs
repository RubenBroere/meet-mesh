import { createRequire } from 'node:module';

const require = createRequire(new URL('./src/MeetMesh.Web/package.json', import.meta.url));

/** @type {import('prettier').Config} */
export default {
  singleQuote: true,
  printWidth: 100,
  plugins: [require.resolve('prettier-plugin-tailwindcss')],
  tailwindStylesheet: './src/MeetMesh.Web/src/index.css',
};
