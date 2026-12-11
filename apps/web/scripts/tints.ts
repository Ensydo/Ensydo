// Writes src/routes/tints.css from src/lib/tints.ts (`pnpm tints`).
import { writeFileSync } from 'node:fs';
import { tintsCss } from '../src/lib/tints.ts';

writeFileSync(new URL('../src/routes/tints.css', import.meta.url), tintsCss());
