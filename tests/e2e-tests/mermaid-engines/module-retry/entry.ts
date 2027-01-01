// The app's own render path, bundled for the module retry tests.
import { renderMermaid } from '@/utils/mermaid/renderMermaid';

let renders = 0;
const draw = async (source = 'flowchart TD\n  A --> B'): Promise<string> => {
  try {
    const { svg } = await renderMermaid(`retry-${++renders}`, source);
    return svg.includes('<svg') ? 'drawn' : 'empty';
  } catch (error) {
    return String((error as Error).message);
  }
};

(window as unknown as { draw: typeof draw }).draw = draw;
