#!/usr/bin/env node
import { previewUnreleased } from './lib/unreleased-preview.mts';

try {
  await previewUnreleased(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
