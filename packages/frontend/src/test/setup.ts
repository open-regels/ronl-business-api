import '@testing-library/jest-dom/vitest';
import { setRuntimeConfig, TEST_CONFIG } from './runtimeConfig';

// What config.js does in a browser (#552), before any test file imports a
// module that reads the settings at load.
setRuntimeConfig(TEST_CONFIG);
