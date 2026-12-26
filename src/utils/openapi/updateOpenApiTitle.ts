import yaml from 'js-yaml'
import { isEqual } from 'lodash'

interface NodeRange {
  start: number
  end: number
  kind?: string | null
  value?: unknown
  children: NodeRange[]
}

interface Edit {
  start: number
  end: number
  text: string
}

const trivia = /(?:[ \t\r\n]+|#[^\r\n]*)*/y
const properties = /(?:!<[^>]*>|![^ \t\r\n]*|&[^ \t\r\n,[\]{}]+)(?=[ \t\r\n])/y

function afterTrivia(source: string, offset: number) {
  trivia.lastIndex = offset
  return offset + trivia.exec(source)![0].length
}

function tokenStart(source: string, offset: number) {
  let start = afterTrivia(source, offset)
  properties.lastIndex = start
  while (properties.test(source)) {
    start = afterTrivia(source, properties.lastIndex)
    properties.lastIndex = start
  }
  return start
}

function parseRanges(source: string) {
  const roots: NodeRange[] = []
  const stack: NodeRange[] = []
  const bom = source.startsWith('\uFEFF') ? 1 : 0
  const documents = yaml.loadAll(source, null, {
    listener(event, state) {
      // js-yaml strips the BOM and may supply a final newline internally.
      const position = Math.min(state.position + bom, source.length)
      if (event === 'open') {
        stack.push({ start: position, end: position, children: [] })
      } else {
        const node = stack.pop()!
        node.end = position
        node.kind = state.kind
        node.value = state.result
        const siblings = stack.at(-1)?.children ?? roots
        siblings.push(node)
      }
    },
  })
  return { roots, documents }
}

function mapping(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
    ? value as Record<string, unknown>
    : undefined
}

function mappingChildren(node: NodeRange): NodeRange[] {
  // A top-level flow mapping can be reported twice, with the actual entries
  // nested under a second node for the same parsed object.
  const [only] = node.children
  return node.children.length === 1 && only.kind === 'mapping' && only.value === node.value
    ? only.children
    : node.children
}

function findField(source: string, node: NodeRange, name: string) {
  const children = mappingChildren(node)
  for (let index = 0; index < children.length; index++) {
    const key = children[index]
    const value = children[index + 1]
    if (!value) break
    // An explicit YAML key may put the separator on the next line.
    const separator = afterTrivia(source, key.end)
    if (source[separator] !== ':' || separator >= value.start) continue
    if (key.value === name) return { separator, value }
    index++
  }
}

function jsonDocument(source: string) {
  try {
    JSON.parse(source.replace(/^\uFEFF/, ''))
    return true
  } catch {
    return false
  }
}

function renderTitle(title: string, previous: string, json: boolean) {
  if (json) {
    // Escape YAML's non-printable characters while keeping the result JSON.
    return JSON.stringify(title).replace(/[\u007F-\u009F\u2028\u2029\uFFFE\uFFFF]/g,
      char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
  }
  const quotingType = previous === "'" ? "'" : '"'
  const forceQuotes = previous === '"' || previous === "'" || previous === '|' || previous === '>'
  // A flow sequence makes js-yaml quote strings that are unsafe in a flow
  // mapping. Only the single scalar is used in the source edit.
  return yaml.dump([title], { flowLevel: 0, lineWidth: -1, quotingType, forceQuotes }).slice(1, -2)
}

function replaceTitle(source: string, field: NonNullable<ReturnType<typeof findField>>, title: string, json: boolean): Edit | undefined {
  const { separator, value } = field
  const start = tokenStart(source, value.start)
  const previous = start < value.end ? source[start] : ''
  const text = renderTitle(title, previous, json)
  if (previous === '*') {
    const alias = /^\*[^ \t\r\n,[\]{}]+/.exec(source.slice(start, value.end))
    if (alias) return { start, end: start + alias[0].length, text }
  }
  if (value.kind == null && value.value == null) {
    return { start: separator + 1, end: separator + 1, text: ` ${text}` }
  }
  if (value.kind !== 'scalar' || start >= value.end) return

  if (previous === '|' || previous === '>') {
    const header = /[|>][+1-9-]*/y
    header.lastIndex = start
    const headerEnd = start + header.exec(source)![0].length
    const lineEnd = /\r\n|\n|\r/g
    lineEnd.lastIndex = headerEnd
    const breakAfterHeader = lineEnd.exec(source)
    if (!breakAfterHeader) return { start, end: headerEnd, text }

    // A block scalar ends at the first following line with less indentation.
    // Keep the header's inline comment and any blank lines before that line.
    const end = value.end === source.length ? value.end : Math.max(lineEnd.lastIndex,
      source.lastIndexOf('\n', value.end - 1) + 1, source.lastIndexOf('\r', value.end - 1) + 1)
    const body = source.slice(lineEnd.lastIndex, end)
    const trailingBlankLines = body.match(/(?:^|\r\n|\n|\r)((?:[ \t]*(?:\r\n|\n|\r))*)$/)?.[1] ?? ''
    const headerSuffix = source.slice(headerEnd, breakAfterHeader.index)
    const boundary = end === source.length && !/[\r\n]$/.test(source) ? '' : breakAfterHeader[0]
    return { start, end, text: text + headerSuffix + boundary + trailingBlankLines }
  }

  const end = start + source.slice(start, value.end).replace(/[ \t\r\n]+$/, '').length
  return { start, end, text }
}

function insertTitle(source: string, node: NodeRange, title: string, json: boolean): Edit | undefined {
  const start = tokenStart(source, node.start)
  const [first] = mappingChildren(node)
  const text = renderTitle(title, '', json)
  if (source[start] === '{') {
    const key = json ? '"title"' : 'title'
    if (!first) {
      const position = start + 1
      return { start: position, end: position, text: `${key}: ${text}` }
    }

    const position = afterTrivia(source, start + 1)
    const afterBrace = source.slice(start + 1, position)
    const lineIndent = afterBrace.match(/(\r\n|\n|\r)[ \t]*$/)?.[0]
    const colon = json && !/[ \t\r\n]/.test(afterBrace) ? ':' : ': '
    const separator = lineIndent ?? (afterBrace ? ' ' : '')
    return { start: position, end: position, text: `${key}${colon}${text},${separator}` }
  }
  if (!first) return

  const beforeKey = source.slice(node.start, start).match(/(\r\n|\n|\r)( *)$/)
  if (!beforeKey) return
  const [lineIndent] = beforeKey
  return { start, end: start, text: `title: ${text}${lineIndent}` }
}

/** Update only the source ranges for info.title. Undefined means no safe edit was found. */
export function updateOpenApiTitle(source: string, title: string): string | undefined {
  const { roots, documents } = parseRanges(source)
  const json = jsonDocument(source)
  const edits: Edit[] = []
  const expected = documents.slice()
  let hasInfo = false

  for (const [index, document] of documents.entries()) {
    const root = mapping(document)
    const info = mapping(root?.info)
    if (!info) continue
    hasInfo = true
    if (info.title === title) continue

    const node = findField(source, roots[index], 'info')?.value
    if (!node || node.kind !== 'mapping') return
    const field = findField(source, node, 'title')
    const edit = field ? replaceTitle(source, field, title, json) : insertTitle(source, node, title, json)
    if (!edit) return

    edits.push(edit)
    expected[index] = { ...root, info: { ...info, title } }
  }

  if (!hasInfo) return
  if (!edits.length) return source
  const candidate = edits.reduceRight((code, edit) => code.slice(0, edit.start) + edit.text + code.slice(edit.end), source)
  try {
    if ((!json || jsonDocument(candidate)) && isEqual(yaml.loadAll(candidate), expected)) return candidate
  } catch {
    // A source span js-yaml cannot locate unambiguously must leave the text alone.
  }
}
