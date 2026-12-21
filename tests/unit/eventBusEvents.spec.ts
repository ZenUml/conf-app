import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

/**
 * Every EventBus event is declared in EventMap (src/EventBus.ts), has at least
 * one emitter and at least one listener in src/. An event with only one side
 * is a silent break: a rename on one end, or a consumer that was deleted
 * (`highlight`, #936).
 */
const ROOT = path.resolve(__dirname, '../..');

function declaredEvents(): string[] {
  const src = fs.readFileSync(path.join(ROOT, 'src/EventBus.ts'), 'utf8');
  const body = /export interface EventMap \{([\s\S]*?)\n\}/.exec(src)?.[1] ?? '';
  return [...body.matchAll(/^\s*'([^']+)':/gm)].map((m) => m[1]);
}

function sourceFiles(): string[] {
  return execSync("git ls-files 'src/**/*.ts' 'src/**/*.tsx' 'src/**/*.vue' 'src/**/*.js' 'src/*.ts' 'src/*.js'", { cwd: ROOT })
    .toString()
    .split('\n')
    // git ls-files still lists locally removed components until the deletion is staged.
    .filter((f) => f && !/\.(spec|test|stories)\.[jt]sx?$/.test(f) && fs.existsSync(path.join(ROOT, f)));
}

function usages(): { emit: Set<string>; listen: Set<string> } {
  const emit = new Set<string>();
  const listen = new Set<string>();
  for (const file of sourceFiles()) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    if (!text.includes('EventBus')) continue;
    const consts = new Map([...text.matchAll(/const\s+(\w+)\s*=\s*['"]([^'"]+)['"]/g)].map((m) => [m[1], m[2]]));
    for (const m of text.matchAll(/EventBus\.\$(emit|on|once)\(\s*(?:['"]([^'"]+)['"]|(\w+))/g)) {
      const name = m[2] ?? consts.get(m[3]);
      if (!name) throw new Error(`${file}: cannot resolve EventBus.$${m[1]}(${m[3]}) to an event name`);
      (m[1] === 'emit' ? emit : listen).add(name);
    }
  }
  return { emit, listen };
}

describe('EventBus events', () => {
  const declared = declaredEvents();
  const { emit, listen } = usages();

  it('finds the declarations and the call sites', () => {
    expect(declared.length).toBeGreaterThan(15);
    expect(emit.size).toBeGreaterThan(15);
  });

  it('every emitted or listened event is declared in EventMap', () => {
    const undeclared = [...new Set([...emit, ...listen])].filter((n) => !declared.includes(n)).sort();
    expect(undeclared).toEqual([]);
  });

  it('every declared event has an emitter and a listener', () => {
    const noEmitter = declared.filter((n) => !emit.has(n));
    const noListener = declared.filter((n) => !listen.has(n));
    expect({ noEmitter, noListener }).toEqual({ noEmitter: [], noListener: [] });
  });
});
