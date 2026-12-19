import { writeFileSync } from 'node:fs';
import { z } from 'zod';
import { projectSchema } from '../src/lib/organizer/schema.ts';

const schema = z.toJSONSchema(projectSchema, { reused: 'ref' });
writeFileSync(new URL('../static/organizer-v1.schema.json', import.meta.url), JSON.stringify(schema, null, 2) + '\n');
