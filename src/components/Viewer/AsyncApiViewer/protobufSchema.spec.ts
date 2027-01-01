// @vitest-environment node
// Runs the parser and the Protobuf schema plugin that the AsyncAPI viewer bundles.
// Parsing is synchronous, so a parser that never returns would also stop Vitest's own
// timeout. The parse runs in a child process, which can be killed from outside.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const KILL_AFTER_MS = 20_000;

const SCRIPT = `
const [, viewer, schema] = process.argv;
const load = require('node:module').createRequire(viewer);
const { Parser } = load('@asyncapi/parser');
const { ProtoBuffSchemaParser } = load('@asyncapi/protobuf-schema-parser');
const parser = new Parser();
parser.registerSchemaParser(ProtoBuffSchemaParser());
process.stdout.write('loaded\\n');
parser.parse({
  asyncapi: '2.6.0',
  info: { title: 'T', version: '1' },
  channels: { c: { publish: { message: {
    schemaFormat: 'application/vnd.google.protobuf;version=3',
    payload: schema,
  } } } },
}).then(({ document, diagnostics }) => {
  const errors = diagnostics.filter(({ severity }) => severity === 0).map(({ message }) => message);
  process.stdout.write(JSON.stringify({ parsed: Boolean(document), errors }));
});
`;

function parse(schema: string): { parsed: boolean; errors: string[] } {
  const viewer = createRequire(import.meta.url).resolve('@asyncapi/react-component/package.json');
  const child = spawnSync(process.execPath, ['-e', SCRIPT, viewer, schema], {
    encoding: 'utf8',
    timeout: KILL_AFTER_MS,
    killSignal: 'SIGKILL',
  });
  const [loaded, result] = child.stdout.split('\n');
  expect(loaded, child.stderr).toBe('loaded');
  expect(child.signal, 'the parser did not return').toBeNull();
  return JSON.parse(result);
}

describe('AsyncAPI viewer Protobuf schemas', () => {
  it('parses a valid schema', () => {
    const result = parse('syntax = "proto3"; message Car { string name = 1; }');
    expect(result).toEqual({ parsed: true, errors: [] });
  }, KILL_AFTER_MS + 5_000);

  it('reports an incomplete schema as an error', () => {
    const result = parse('syntax = "proto3"; option name');
    expect(result.parsed).toBe(false);
    expect(result.errors.join('\n')).toContain('illegal end of input');
  }, KILL_AFTER_MS + 5_000);
});
