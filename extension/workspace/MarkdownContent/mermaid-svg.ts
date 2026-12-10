/**
 * @created 2026-12-10
 * @description 串行绘制 Markdown 中的 Mermaid 图表并返回静态 SVG
 * @author yunhungo
 */
const maxDiagramLength = 24_000;
const externalImages = /<\s*(?:img|image)\b|\bimg\s*['"]?\s*:|url\s*\(/i;
let queue = Promise.resolve();
let nextId = 0;

export function renderMermaidSvg(code: string, dark: boolean, signal?: AbortSignal) {
  const job = queue.then(async () => {
    if (signal?.aborted) return;
    if (!code.trim() || code.length > maxDiagramLength || externalImages.test(code)) throw new Error('Invalid diagram');
    const { default: mermaid } = await import('mermaid');
    if (signal?.aborted) return;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      maxTextSize: maxDiagramLength,
      maxEdges: 200,
      htmlLabels: false,
      theme: 'base',
      fontFamily: 'system-ui, sans-serif',
      flowchart: { htmlLabels: false, curve: 'basis', padding: 16, nodeSpacing: 36, rankSpacing: 34 },
      themeCSS: 'g.node > rect.basic.label-container { rx: 8px; ry: 8px; }',
      secure: ['secure', 'securityLevel', 'startOnLoad', 'suppressErrorRendering', 'maxTextSize', 'maxEdges',
        'htmlLabels', 'flowchart', 'theme', 'themeCSS', 'themeVariables'],
      themeVariables: {
        darkMode: dark,
        background: dark ? '#191c23' : '#f6f8fc',
        primaryColor: dark ? '#24334b' : '#e9f0ff',
        primaryBorderColor: dark ? '#5e7da8' : '#85a3d8',
        primaryTextColor: dark ? '#eef3ff' : '#172b4d',
        secondaryColor: dark ? '#243d3b' : '#e5f4ef',
        tertiaryColor: dark ? '#302c49' : '#f1ecfc',
        lineColor: dark ? '#a1b4d1' : '#51678a',
        textColor: dark ? '#e4eafb' : '#293954',
      },
    });
    const id = `workspace-diagram-${++nextId}`;
    const container = document.createElement('div');
    container.className = 'mermaid-measure';
    document.body.append(container);
    try {
      const { svg } = await mermaid.render(id, code, container);
      if (!signal?.aborted) return svg;
    } finally {
      container.remove();
    }
  });
  queue = job.then(() => undefined, () => undefined);
  return job;
}
