import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { bytesToHex, magicSourceHash, sha256Hex } from './sha256Hex';
import { magicSourceHash as viewerMagicSourceHash } from '@/utils/magic/artifact';

describe('sha256Hex', () => {
  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ])('known vector %j', async (input, expected) => {
    expect(await sha256Hex(input)).toBe(expected);
  });

  // Not trimmed or normalised (Magic contract), and UTF-8, not UTF-16:
  // agree with Node's own SHA-256 on the raw bytes.
  it.each([' abc', 'abc\n', 'é', 'sequenceDiagram\n  A->>B: 你好'])('matches node:crypto for %j', async (input) => {
    expect(await sha256Hex(input)).toBe(createHash('sha256').update(input, 'utf8').digest('hex'));
  });

  it('distinguishes whitespace variants', async () => {
    expect(await sha256Hex(' abc')).not.toBe(await sha256Hex('abc'));
  });
});

describe('bytesToHex', () => {
  it('pads each byte to two lowercase hex digits', () => {
    expect(bytesToHex(new Uint8Array([0, 1, 15, 16, 255]))).toBe('00010f10ff');
    expect(bytesToHex(new Uint8Array([171, 205]).buffer)).toBe('abcd');
  });
});

describe('Magic source hash contract (#891)', () => {
  it('viewer and backend share one function', () => {
    // functions/magic-writeback.ts imports magicSourceHash from this module too.
    expect(viewerMagicSourceHash).toBe(magicSourceHash);
    expect(magicSourceHash).toBe(sha256Hex);
  });
});
