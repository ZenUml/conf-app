import { describe, expect, it } from 'vitest';
import { autoTitleFromCode, UNTITLED_DIAGRAM } from './autoTitle';

describe('autoTitleFromCode', () => {
  it.each([
    ['Client -> OrderService: POST /orders', 'Client → OrderService'],
    ['sequenceDiagram\n  Alice->>Bob: hi', 'Alice → Bob'],
    ['A.method() {\n}\nA -> B.call()', 'A → B'],
    ['title Checkout flow\nA -> B: x', 'Checkout flow'],
    ['@startuml\nAlice -> Bob : hello\n@enduml', 'Alice → Bob'],
    ['', UNTITLED_DIAGRAM],
    ['// only a comment', UNTITLED_DIAGRAM],
  ])('%j -> %s', (code, title) => {
    expect(autoTitleFromCode(code)).toBe(title);
  });
});
