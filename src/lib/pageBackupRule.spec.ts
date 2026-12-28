import { describe, expect, it, vi } from 'vitest';
import { backupHomeOf, confirmPageBackup, pageBackupScope, type BackupHome } from './pageBackupRule';

const SOURCE: BackupHome = { id: '200', kind: 'page' };

/** Answers by path; a path with no answer is a 404. */
function reader(answers: Record<string, unknown>) {
  return vi.fn(async (path: string) => {
    const answer = answers[path];
    if (answer instanceof Error) throw answer;
    if (typeof answer === 'number') return new Response('{}', { status: answer });
    return answer === undefined ? new Response('{}', { status: 404 }) : Response.json(answer);
  });
}

const open = { state: 'OPEN' };
const ANCESTORS = '/api/v2/pages/200/ancestors?limit=250';
const sameSpace = {
  '/api/v2/pages/100': { spaceId: '7' },
  '/api/v2/pages/200': { spaceId: '7' },
};
const openSource = {
  ...sameSpace,
  '/api/v2/pages/200/restriction-state': open,
  [ANCESTORS]: { results: [{ id: '1', type: 'page' }, { id: '2', type: 'folder' }], _links: {} },
  '/api/v2/pages/1/restriction-state': { state: 'EDIT_RESTRICTED' },
  '/api/v2/folders/2/restriction-state': open,
};
const confirm = (answers: Record<string, unknown>, over: object = {}) => {
  const read = reader(answers);
  return { read, result: confirmPageBackup({
    hostPageId: '100', contentId: '9', home: SOURCE, editing: () => true, read, ...over,
  }) };
};

describe('pageBackupScope (no request)', () => {
  it.each([
    ['diagram on this page, reading', { id: '100', kind: 'page' }, false, 'here'],
    ['diagram on this page, editing', { id: '100', kind: 'page' }, true, 'here'],
    ['diagram on another page, reading', SOURCE, false, 'not_editing'],
    ['diagram on another page, editing', SOURCE, true, 'confirm'],
    ['home not known yet', undefined, false, 'confirm'],
  ] as const)('%s', (_name, home, editing, expected) => {
    expect(pageBackupScope({ hostPageId: '100', home, editing })).toBe(expected);
  });
});

describe('confirmPageBackup', () => {
  it('writes when the source page and everything above it are open to read', async () => {
    const { read, result } = confirm(openSource);
    await expect(result).resolves.toBeUndefined();
    expect(read).toHaveBeenCalledTimes(6);
  });

  it('asks nothing for a diagram on this page', async () => {
    const { read, result } = confirm({}, { home: { id: '100', kind: 'page' }, editing: () => false });
    await expect(result).resolves.toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it('asks nothing for a reader of a diagram on another page', async () => {
    const { read, result } = confirm(openSource, { editing: () => false });
    await expect(result).resolves.toBe('not_editing');
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    ['the source page', '/api/v2/pages/200/restriction-state'],
    ['a page above it', '/api/v2/pages/1/restriction-state'],
    ['a folder above it', '/api/v2/folders/2/restriction-state'],
  ])('does not write when %s limits who can view it', async (_name, path) => {
    await expect(confirm({ ...openSource, [path]: { state: 'VIEW_RESTRICTED' } }).result).resolves.toBe('source_restricted');
  });

  it.each([
    ['the source state answers 429', '/api/v2/pages/200/restriction-state', 429],
    ['the source state has no known value', '/api/v2/pages/200/restriction-state', { state: 'NEW_VALUE' }],
    ['the ancestors request fails', ANCESTORS, new Error('network')],
    ['the ancestors answer has no list', ANCESTORS, {}],
    ['there are more ancestors than one answer holds', ANCESTORS, { results: [], _links: { next: '/x' } }],
    ['an ancestor type has no restriction lookup', ANCESTORS, { results: [{ id: '3', type: 'embed' }], _links: {} }],
    ['an ancestor cannot be read', '/api/v2/pages/1/restriction-state', 404],
  ])('does not write when %s', async (_name, path, answer) => {
    await expect(confirm({ ...openSource, [path]: answer }).result).resolves.toBe('source_unknown');
  });

  it('does not write a diagram from another space, and asks nothing more', async () => {
    const { read, result } = confirm({ ...openSource, '/api/v2/pages/200': { spaceId: '8' } });
    await expect(result).resolves.toBe('other_space');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['this page has no space', '/api/v2/pages/100', {}],
    ['this page cannot be read', '/api/v2/pages/100', 404],
    ['the source page has no space', '/api/v2/pages/200', {}],
    ['the source page cannot be read', '/api/v2/pages/200', 503],
  ])('does not write when %s', async (_name, path, answer) => {
    await expect(confirm({ ...openSource, [path]: answer }).result).resolves.toBe('source_unknown');
  });

  it('does not write when a full list of ancestors has no next link', async () => {
    const results = Array.from({ length: 250 }, () => ({ id: '1', type: 'page' }));
    await expect(confirm({ ...openSource, [ANCESTORS]: { results, _links: {} } }).result).resolves.toBe('source_unknown');
  });

  const post = {
    '/api/v2/pages/100': { spaceId: '7' },
    '/api/v2/blogposts/300': { spaceId: '7' },
    '/api/v2/blogposts/300/restriction-state': open,
  };

  it('checks only the post itself for a diagram on a blog post', async () => {
    const { read, result } = confirm(post, { home: { id: '300', kind: 'blogpost' } });
    await expect(result).resolves.toBeUndefined();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('reads the space of a blog post that shows the diagram', async () => {
    const answers = { ...openSource, '/api/v2/blogposts/100': { spaceId: '7' }, '/api/v2/pages/100': 404 };
    await expect(confirm(answers, { hostKind: 'blogpost' }).result).resolves.toBeUndefined();
  });

  it('looks the home up when it is not known, then applies the same rule', async () => {
    const lookup = '/api/v2/custom-content/9';
    await expect(confirm({ [lookup]: { pageId: '100' } }, { home: undefined, editing: () => false }).result).resolves.toBeUndefined();
    await expect(confirm({ [lookup]: { pageId: '200' } }, { home: undefined, editing: () => false }).result).resolves.toBe('not_editing');
    await expect(confirm({ [lookup]: 500 }, { home: undefined }).result).resolves.toBe('home_unknown');
  });
});

it('backupHomeOf reads the page or the blog post that holds the content', () => {
  expect(backupHomeOf({ pageId: 5 })).toEqual({ id: '5', kind: 'page' });
  expect(backupHomeOf({ blogPostId: '6' })).toEqual({ id: '6', kind: 'blogpost' });
  expect(backupHomeOf({})).toBeUndefined();
});
