'use strict';
// The PATPS engine packages ship vitest-style tests (`import { describe, it, expect, vi } from "vitest"`). The API runs Jest, whose API is the same for what they use,
// so those tests run unchanged and "vitest" resolves to this shim (see moduleNameMapper in jest.config.js). `vi` is Jest's own `jest` object.
module.exports = {describe, it, test, expect, beforeAll, afterAll, beforeEach, afterEach, vi: jest};
