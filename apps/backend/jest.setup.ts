// In ESM mode Jest does not inject the `jest` global; expose it so existing specs keep working.
import { jest } from '@jest/globals';

(globalThis as unknown as { jest: typeof jest }).jest = jest;
