/**
 * @created 2026-12-10
 * @description 通过独立的消息端口向扩展沙盒请求图表绘制
 * @author yunhungo
 */
let renderer: { frame: HTMLIFrameElement; ready: Promise<HTMLIFrameElement> } | undefined;
const startupTimeoutMs = 3_000;
const renderTimeoutMs = 20_000;

function discard(frame: HTMLIFrameElement) {
  if (renderer?.frame === frame) renderer = undefined;
  frame.remove();
}

function getRenderer() {
  if (renderer?.frame.isConnected) return renderer.ready;
  const frame = document.createElement('iframe');
  const ready = new Promise<HTMLIFrameElement>((resolve, reject) => {
    frame.className = 'mermaid-renderer';
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    frame.title = 'Mermaid 图表绘制';
    frame.src = './workspace-diagram.html';
    // Chrome also fires load for a blocked iframe. Only the sandbox's own
    // startup signal establishes that the drawing code can receive messages.
    function onReady(event: MessageEvent<unknown>) {
      if (event.source !== frame.contentWindow || event.origin !== 'null' || event.data !== 'dsquick-diagram-ready') return;
      cleanup();
      resolve(frame);
    }
    function cleanup() {
      clearTimeout(timeout);
      window.removeEventListener('message', onReady);
    }
    const timeout = setTimeout(() => {
      cleanup();
      discard(frame);
      reject(new Error('Diagram renderer did not load'));
    }, startupTimeoutMs);
    window.addEventListener('message', onReady);
    document.body.append(frame);
  });
  renderer = { frame, ready };
  return ready;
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
    const timeout = setTimeout(() => {
      close();
      discard(frame);
      reject(new Error('Diagram render timed out'));
    }, renderTimeoutMs);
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
