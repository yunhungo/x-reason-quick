/**
 * @created 2026-12-10
 * @description 在扩展沙盒中绘制图表并通过请求端口返回 SVG
 * @author yunhungo
 */
import { renderMermaidSvg } from './mermaid-svg';
import './MermaidDiagram.scss';

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  const [port] = event.ports;
  if (!port || window.parent === window || event.source !== window.parent || event.origin !== location.origin) return;
  const data = event.data;
  if (!data || typeof data !== 'object' ||
      !('type' in data) || data.type !== 'dsquick-render-diagram' ||
      !('code' in data) || typeof data.code !== 'string' || !('dark' in data) || typeof data.dark !== 'boolean') {
    port.close();
    return;
  }
  void renderMermaidSvg(data.code, data.dark).then((svg) => port.postMessage(svg), () => port.postMessage(null))
    .finally(() => port.close());
});

// Signal only the embedding extension, after the render listener is installed.
if (window.parent !== window) window.parent.postMessage('dsquick-diagram-ready', location.origin);
