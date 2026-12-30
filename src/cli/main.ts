#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { run } from './run.js';

process.exitCode = await run(process.argv.slice(2), {
  read: async (path) => ({ name: basename(path), data: new Uint8Array(await readFile(path)) }),
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
  color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR,
});
