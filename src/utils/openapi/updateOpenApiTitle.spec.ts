import yaml from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { updateOpenApiTitle } from './updateOpenApiTitle'

describe('updateOpenApiTitle', () => {
  it('changes only the root info.title, preserving a BOM, CRLF, spacing and comments', () => {
    const source = '\uFEFF# heading\r\npaths: { /example: { x: { info: { title: Other } } } }\r\n'
      + 'info: # info comment\r\n    # title comment\r\n    title: Old name  # inline comment\r\n'
      + '    version: 1.0\r\n# end'

    expect(updateOpenApiTitle(source, 'New name')).toBe(source.replace('Old name', 'New name'))
  })

  it('keeps JSON and makes a minimal edit to an escaped title in minified JSON', () => {
    const source = String.raw`{"info":{"ti\u0074le":"Old\/name","version":"1\/2"},"paths":{}}`
    const title = ' "Quotes" \\ \u0085 \r\n\u2028 \t 😀 '
    const expected = source.replace(String.raw`"Old\/name"`, String.raw`" \"Quotes\" \\ \u0085 \r\n\u2028 \t 😀 "`)

    expect(updateOpenApiTitle(source, title)).toBe(expected)
    expect(JSON.parse(expected).info.title).toBe(title)
  })

  it('retains the existing quotes and escapes a YAML title when needed', () => {
    const source = "info: { title: 'Old', version: 1 } # info\npaths: {}"
    const title = "We're here: # now"

    expect(updateOpenApiTitle(source, title)).toBe(source.replace("'Old'", "'We''re here: # now'"))
  })

  it.each(['', 'true', 'null', '200', '[a, b]', '# comment', 'a: b', '   ', 'one\ntwo', '\u0000'])('writes %j as a string', title => {
    const source = 'info: { title: Old, version: 1 }'
    const updated = updateOpenApiTitle(source, title)!

    expect(yaml.load(updated)).toEqual({ info: { title, version: 1 } })
    expect(updated).toMatch(/^info: \{ title: .+, version: 1 \}$/)
  })

  it('fills an empty title without touching the inline or subsequent comments', () => {
    const source = 'info:\n  title: # title\n  # version\n  version: 1\npaths: {}'

    expect(updateOpenApiTitle(source, 'New')).toBe(source.replace('title: #', 'title: New #'))
  })

  it('replaces a title on the next line without changing its indentation', () => {
    const source = 'info:\n  title: # title\n    Old name # comment\n  version: 1\npaths: {}'

    expect(updateOpenApiTitle(source, 'New name')).toBe(source.replace('Old name', 'New name'))
  })

  it('replaces a YAML multiline title while preserving the header comment and following blank lines', () => {
    const source = 'info:\r\n  title: |- # title\r\n    Old\r\n    name\r\n\r\n  # version\r\n  version: 1'
    const expected = 'info:\r\n  title: "New" # title\r\n\r\n  # version\r\n  version: 1'

    expect(updateOpenApiTitle(source, 'New')).toBe(expected)
  })

  it('keeps a missing final newline when replacing a block scalar at EOF', () => {
    expect(updateOpenApiTitle('info:\n  title: | # title\n    Old', 'New'))
      .toBe('info:\n  title: "New" # title')
  })

  it('replaces a title alias while preserving the anchor and any other references', () => {
    const source = 'x-title: &name Old\ninfo:\n  title: *name # title\n  x-shared: *name\n'

    expect(updateOpenApiTitle(source, 'New')).toBe(source.replace('title: *name', 'title: New'))
  })

  it('preserves explicit YAML keys and scalar tags', () => {
    const source = 'info:\n  ? title\n  : !!str Old # title\n  version: 1'

    expect(updateOpenApiTitle(source, 'New')).toBe(source.replace('!!str Old', '!!str New'))
  })

  it.each([
    ['info:\r\n    version: 1\r\npaths: {}', 'info:\r\n    title: New\r\n    version: 1\r\npaths: {}'],
    ['info: { version: 1 }', 'info: { title: New, version: 1 }'],
    ['info: {\n  version: 1, # version\n}', 'info: {\n  title: New,\n  version: 1, # version\n}'],
    ['info: {} # info', 'info: {title: New} # info'],
    ['{"info":{}}', '{"info":{"title": "New"}}'],
    ['{"info":{"version":1}}', '{"info":{"title":"New","version":1}}'],
    ['{\n  "info": {\n    "version": "1"\n  }\n}', '{\n  "info": {\n    "title": "New",\n    "version": "1"\n  }\n}'],
    ['shared: &shared { title: Old }\ninfo:\n  <<: *shared', 'shared: &shared { title: Old }\ninfo:\n  title: New\n  <<: *shared'],
  ])('adds a missing title in %j without reformatting its existing fields', (source, expected) => {
    expect(updateOpenApiTitle(source, 'New')).toBe(expected)
  })

  it('keeps all documents and separators in a YAML stream', () => {
    const source = '---\ninfo: { title: First }\n--- # next\ninfo: { title: Second }\n...\n'

    expect(updateOpenApiTitle(source, 'New')).toBe(source.replace('First', 'New').replace('Second', 'New'))
  })

  it('keeps the exact source when its title matches the supplied title', () => {
    const source = 'info: { title: "A\\u0020B" } # note'

    expect(updateOpenApiTitle(source, 'A B')).toBe(source)
  })

  it.each([
    'info: []',
    'paths: {}',
    'defaults: &base {title: Old}\ninfo: *base',
    'info: &info {title: Old}\nx-reuse: *info',
    'info: {title: &original Old}\nx-reuse: *original',
    'info: {title: { x: 1 }}',
  ])('does not produce an unsafe edit for %j', source => {
    expect(updateOpenApiTitle(source, 'New')).toBeUndefined()
  })

  it('surfaces a parse error for invalid input before proposing any edit', () => {
    expect(() => updateOpenApiTitle('info: [', 'New')).toThrow(yaml.YAMLException)
    expect(() => updateOpenApiTitle('---\ninfo: { title: Old }\n---\ninfo: [', 'New')).toThrow(yaml.YAMLException)
  })
})
