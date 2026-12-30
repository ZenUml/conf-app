// Renders one description through the real OpenAPI and AsyncAPI renderers and
// pins what their DOMPurify copies keep and remove. A dependency bump that
// drops author content, or lets removed markup through, fails here.
import { describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

// The fence has no highlighted language on purpose: swagger-ui's highlighter
// reconfigures the highlight.js instance AsyncAPI uses, and Vitest runs both in one
// realm. In the product each viewer has its own frame.
const DESCRIPTION = `# Heading

Text with **bold**, *italic*, ~~struck~~ and \`inline code\`.

[Link](https://example.com/docs "Docs") and [mail](mailto:api@example.com) and [anchor](#section).

- one
- two
  1. nested

> quoted

| Name | Type |
|:-----|-----:|
| id   | int  |

![Logo](https://example.com/logo.png "Logo")
![Inline](data:image/png;base64,iVBORw0KGgo=)

\`\`\`text
{ "id": 1, "html": "<b>not bold</b>" }
\`\`\`

<details open><summary>More</summary><p align="center">Body <kbd>Ctrl</kbd><br><sub>sub</sub> <mark>mark</mark></p></details>

<table><tr><td colspan="2" style="color:red" class="wide">Cell</td></tr></table>

<img src="https://example.com/a.png" alt="Sized" width="40" height="20">

<svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0L10 10" stroke="red"></path></svg>

<div data-kind="note" id="note-1" title="Note">Block</div>

<form action="https://example.com"><input name="q" value="v"></form>

<iframe src="https://example.com"></iframe>

<custom-tag>custom text</custom-tag>
`;

/**
 * Until `find` returns something; both renderers draw asynchronously.
 *
 * All rendering here runs inside act(), which flushes React's work itself. Outside
 * act() React hands it to its scheduler, which keeps the setImmediate it saw when it
 * was loaded. Workers are shared, so a spec that ran earlier may have loaded it
 * under fake timers, and then nothing is ever drawn.
 */
async function waitFor<T>(find: () => T | null | undefined): Promise<T> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const found = find();
    if (found) return found;
    if (Date.now() > deadline) throw new Error('renderer drew nothing');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  }
}

function mount(): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  return host;
}

async function openApi(spec: object, options: object = {}): Promise<HTMLElement> {
  // The file the app's build resolves. Node's own condition picks a bundle
  // with a DOMPurify baked in, which the lockfile does not control.
  const { default: SwaggerUI } = await import('../../../node_modules/swagger-ui/dist/swagger-ui-es-bundle-core.js' as string);
  const host = mount();
  await act(async () => {
    SwaggerUI({
      domNode: host, spec, presets: [SwaggerUI.presets.apis], validatorUrl: null,
      docExpansion: 'full', defaultModelsExpandDepth: 5, defaultModelExpandDepth: 5, ...options,
    });
  });
  return host;
}

// The first test in each block also loads its renderer. Not vi.setConfig(): it only
// takes effect in the first spec file a shared worker runs.
const SLOW_LOAD = { timeout: 30_000 };

describe('OpenAPI viewer', SLOW_LOAD, () => {
  // OpenAPI 3 and Swagger 2 descriptions go through different Markdown components.
  it('keeps the author content of an OpenAPI 3 description', async () => {
    const host = await openApi({ openapi: '3.0.3', info: { title: 'T', version: '1', description: DESCRIPTION }, paths: {} });
    const markdown = await waitFor(() => host.querySelector('.info .renderedMarkdown'));
    expect(markdown.innerHTML).toMatchInlineSnapshot(`
      "<h1>Heading</h1>
      <p>Text with <strong>bold</strong>, <em>italic</em>, ~~struck~~ and <code>inline code</code>.</p>
      <p><a href="https://example.com/docs" title="Docs" target="_blank" rel="noopener noreferrer">Link</a> and <a href="mailto:api@example.com" target="_blank" rel="noopener noreferrer">mail</a> and <a href="#section" target="_blank" rel="noopener noreferrer">anchor</a>.</p>
      <ul>
      <li>one</li>
      <li>two
      <ol>
      <li>nested</li>
      </ol></li>
      </ul>
      <blockquote>
      <p>quoted</p>
      </blockquote>
      <table>
      <thead>
      <tr><th>Name</th><th>Type</th></tr>
      </thead>
      <tbody>
      <tr><td>id</td><td>int</td></tr>
      </tbody>
      </table>
      <p><img src="https://example.com/logo.png" alt="Logo" title="Logo">
      ![Inline](data:image/png;base64,iVBORw0KGgo=)</p>
      <pre><code>{ "id": 1, "html": "&lt;b&gt;not bold&lt;/b&gt;" }
      </code></pre>
      <p></p><details open=""><summary>More</summary><p align="center">Body <kbd>Ctrl</kbd><br><sub>sub</sub> <mark>mark</mark></p></details><p></p>
      <table><tbody><tr><td colspan="2">Cell</td></tr></tbody></table>
      <p><img src="https://example.com/a.png" alt="Sized" width="40" height="20"></p>
      <p><svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0L10 10" stroke="red"></path></svg></p>
      <div id="note-1" title="Note">Block</div>
      <input name="q" value="v">

      <p>&lt;custom-tag&gt;custom text&lt;/custom-tag&gt;</p>"
    `);
  });

  it('keeps the author content of a Swagger 2 description', async () => {
    const host = await openApi({ swagger: '2.0', info: { title: 'T', version: '1', description: DESCRIPTION }, paths: {} });
    const markdown = await waitFor(() => host.querySelector('.info .markdown'));
    expect(markdown.innerHTML).toMatchInlineSnapshot(`
      "<h1>Heading</h1>
      <p>Text with <strong>bold</strong>, <em>italic</em>, <del>struck</del> and <code>inline code</code>.</p>
      <p><a href="https://example.com/docs" title="Docs" target="_blank" rel="noopener noreferrer">Link</a> and <a href="mailto:api@example.com" target="_blank" rel="noopener noreferrer">mail</a> and <a href="#section" target="_blank" rel="noopener noreferrer">anchor</a>.</p>
      <ul>
      <li>one</li>
      <li>two
      <ol>
      <li>nested</li>
      </ol></li>
      </ul>
      <blockquote>
      <p>quoted</p>
      </blockquote>
      <table>
      <thead>
      <tr><th>Name</th><th>Type</th></tr>
      </thead>
      <tbody>
      <tr><td>id</td><td>int</td></tr>
      </tbody>
      </table>
      <p><img src="https://example.com/logo.png" alt="Logo" title="Logo"><br>
      ![Inline](data:image/png;base64,iVBORw0KGgo=)</p>
      <pre><code>{ "id": 1, "html": "&lt;b&gt;not bold&lt;/b&gt;" }
      </code></pre>
      <p></p><details open=""><summary>More</summary><p align="center">Body <kbd>Ctrl</kbd><br><sub>sub</sub> <mark>mark</mark></p></details><p></p>
      <table><tbody><tr><td colspan="2">Cell</td></tr></tbody></table>
      <p><img src="https://example.com/a.png" alt="Sized" width="40" height="20"></p>
      <p><svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0L10 10" stroke="red"></path></svg></p>
      <div id="note-1" title="Note">Block</div>
      <input name="q" value="v">

      <p>&lt;custom-tag&gt;custom text&lt;/custom-tag&gt;</p>
      "
    `);
  });

  it('draws schema properties and parameters', async () => {
    const host = await openApi({
      openapi: '3.0.3', info: { title: 'T', version: '1' },
      paths: { '/cars': { get: {
        summary: 'List', description: 'Operation *text*',
        parameters: [{ name: 'ids', in: 'query', description: 'Param *text*', schema: { type: 'array', items: { type: 'string' }, default: ['a', 'b'] } }],
        responses: { 200: { description: 'OK **text**', content: { 'application/json': { schema: { $ref: '#/components/schemas/Car' } } } } },
      } } },
      components: { schemas: { Car: { type: 'object', properties: {
        id: { type: 'integer', example: 7 }, name: { type: 'string', example: 'Lotus' },
      } } } },
    });
    await waitFor(() => host.querySelector('.model-box .property-row, .models .model'));
    await waitFor(() => (host.textContent?.includes('"id": 7') ? host : null));
    expect({
      text: host.textContent,
      markdown: [...host.querySelectorAll('.markdown, .renderedMarkdown')].map((el) => el.innerHTML),
    }).toMatchInlineSnapshot(`
      {
        "markdown": [
          "<p>Operation <em>text</em></p>",
          "<p>Param <em>text</em></p>",
          "<p><i>Default value</i> : List [ "a", "b" ]</p>",
          "<p>OK <strong>text</strong></p>",
        ],
        "text": "T 1 OAS 3.0default GET/carsList Operation textParametersTry it out NameDescriptionidsarray<string>(query)Param textDefault value : List [ "a", "b" ]ResponsesCodeDescriptionLinks200OK textMedia typeapplication/jsonControls Accept header.Example ValueSchema{
        "id": 7,
        "name": "Lotus"
      }No links  Schemas Car  ",
      }
    `);
  });

  // immutable 3.8.3 and later leave these keys out of toJS(), so the reader would not
  // see the field and would get no hint. This keeps the lockfile on 3.8.2.
  it.each(['2.0', '3.0.3', '3.1.0'])('shows a field and a schema named constructor (%s)', async (version) => {
    const schema = { type: 'object', properties: { constructor: { type: 'string', description: 'Team that built the car' } } };
    const schemas = { constructor: { type: 'object', title: 'ConstructorSchema', properties: { name: { type: 'string' } } } };
    const info = { title: 'T', version: '1' };
    const host = await openApi(version === '2.0'
      ? { swagger: version, info, definitions: schemas, paths: { '/cars': { get: {
        produces: ['application/json'], responses: { 200: { description: 'OK', schema } } } } } }
      : { openapi: version, info, components: { schemas }, paths: { '/cars': { get: {
        responses: { 200: { description: 'OK', content: { 'application/json': { schema } } } } } } } },
    { defaultModelRendering: 'model' });
    await waitFor(() => (host.textContent?.includes('Team that built the car') ? host : null));
    await waitFor(() => (host.textContent?.includes('ConstructorSchema') ? host : null));
  });
});

describe('AsyncAPI viewer', SLOW_LOAD, () => {
  it('keeps the author content of a description', async () => {
    const { default: AsyncApiViewer } = await import('./AsyncApiViewer/AsyncApiViewer');
    const host = mount();
    await act(async () => {
      createRoot(host).render(React.createElement(AsyncApiViewer, { spec: JSON.stringify({
        asyncapi: '2.6.0', info: { title: 'T', version: '1', description: DESCRIPTION }, channels: {},
      }) }));
    });
    const markdown = await waitFor(() => host.querySelector('.prose'));
    expect(markdown.innerHTML).toMatchInlineSnapshot(`
      "<h1 id="heading">Heading</h1>
      <p>Text with <strong>bold</strong>, <em>italic</em>, <del>struck</del> and <code>inline code</code>.</p>
      <p><a title="Docs" href="https://example.com/docs">Link</a> and <a href="mailto:api@example.com">mail</a> and <a href="#section">anchor</a>.</p>
      <ul>
      <li>one</li>
      <li>two<ol>
      <li>nested</li>
      </ol>
      </li>
      </ul>
      <blockquote>
      <p>quoted</p>
      </blockquote>
      <table>
      <thead>
      <tr>
      <th align="left">Name</th>
      <th align="right">Type</th>
      </tr>
      </thead>
      <tbody><tr>
      <td align="left">id</td>
      <td align="right">int</td>
      </tr>
      </tbody></table>
      <p><img title="Logo" alt="Logo" src="https://example.com/logo.png">
      <img alt="Inline" src="data:image/png;base64,iVBORw0KGgo="></p>
      <pre><code class="hljs language-text">{ "id": 1, "html": "&lt;b&gt;not bold&lt;/b&gt;" }
      </code></pre>
      <details open=""><summary>More</summary><p align="center">Body <kbd>Ctrl</kbd><br><sub>sub</sub> <mark>mark</mark></p></details>

      <table><tbody><tr><td class="wide" style="color:red" colspan="2">Cell</td></tr></tbody></table>

      <img height="20" width="40" alt="Sized" src="https://example.com/a.png">

      <p><svg viewBox="0 0 10 10" height="10" width="10"><path stroke="red" d="M0 0L10 10"></path></svg></p>
      <div title="Note" id="note-1" data-kind="note">Block</div>

      <form action="https://example.com"><input value="v" name="q"></form>



      <p>custom text</p>
      "
    `);
  });
});
