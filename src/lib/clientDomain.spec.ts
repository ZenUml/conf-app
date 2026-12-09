import { describe, expect, it } from 'vitest';
import { toClientDomain } from './clientDomain';

describe('toClientDomain', () => {
  it.each([
    ['example-tenant', 'example-tenant'],
    ['example-tenant.atlassian.net', 'example-tenant'],
    ['https://Example-Tenant.atlassian.net/wiki/spaces/X', 'example-tenant'],
    ['  EXAMPLE-TENANT.ATLASSIAN.NET  ', 'example-tenant'],
    ['wiki.example.com', 'wiki.example.com'],
    ['https://wiki.example.com/wiki', 'wiki.example.com'],
    // An all-digit label is a client domain, not an IPv4 address (Codex review).
    ['1024', '1024'],
    ['1024.atlassian.net', '1024'],
    ['', ''],
    ['   ', ''],
    ['not a host', 'not a host'],
  ])('%j gives %j', (input, expected) => {
    expect(toClientDomain(input)).toBe(expected);
  });
});
