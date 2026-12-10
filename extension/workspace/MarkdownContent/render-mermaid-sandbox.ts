/**
 * @created 2026-12-10
 * @description 通过独立的消息端口向扩展沙盒请求图表绘制
 * @author yunhungo
 */
let renderer: Promise<HTMLIFrameElement> | undefined;
const timeoutMs = 20_000;

function getRenderer() {
  renderer ??= new Promise<HTMLIFrameElement>((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.className = 'mermaid-renderer';
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    frame.title = 'Mermaid 图表绘制';
    frame.src = './workspace-diagram.html';
    const timeout = setTimeout(() => {
      frame.remove();
      renderer = undefined;
      reject(new Error('Diagram renderer did not load'));
    }, timeoutMs);
    frame.addEventListener('load', () => { clearTimeout(timeout); resolve(frame); }, { once: true });
    document.body.append(frame);
  });
  return renderer;
}

export async function renderSandboxedMermaid(code: string, dark: boolean, signal: AbortSignal) {
  const frame = await getRenderer();
  if (signal.aborted) return;
  const target = frame.contentWindow;
  if (!target) throw new Error('Diagram renderer is unavailable');

  return new Promise<string | undefined>((resolve, reject) => {
    const channel = new MessageChannel();
    function close() {
      clearTimeout(timeout);
      channel.port1.close();
      signal.removeEventListener('abort', abort);
    }
    function abort() { close(); resolve(undefined); }
    const timeout = setTimeout(() => { close(); reject(new Error('Diagram render timed out')); }, timeoutMs);
    signal.addEventListener('abort', abort, { once: true });
    channel.port1.onmessage = ({ data }: MessageEvent<unknown>) => {
      close();
      if (typeof data === 'string' && data.startsWith('<svg')) resolve(data);
      else reject(new Error('Diagram renderer returned no SVG'));
    };
    // This frame has an opaque origin. Only its transferred reply port is accepted.
    target.postMessage({ type: 'dsquick-render-diagram', code, dark }, '*', [channel.port2]);
  });
}
