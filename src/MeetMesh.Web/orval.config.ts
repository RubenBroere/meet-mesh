import { defineConfig } from 'orval';

export default defineConfig({
  'meet-mesh': {
    input: {
      target: process.env.OPENAPI_SPEC_PATH || '../MeetMesh.Api/obj/openapi/v1.json',
    },
    output: {
      mode: 'tags-split',
      target: './src/generated/endpoints',
      schemas: './src/generated/models',
      client: 'react-query',
      httpClient: 'fetch',
      clean: true,
      override: {
        mutator: {
          path: './src/api/mutator.ts',
          name: 'customFetch',
        },
        fetch: {
          includeHttpResponseReturnType: false,
        },
        query: {
          signal: true,
        },
      },
    },
  },
});
