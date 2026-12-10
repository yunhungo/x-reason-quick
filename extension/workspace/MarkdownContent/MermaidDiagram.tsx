/**
 * @created 2026-12-10
 * @description 以适配主题的静态图呈现 Mermaid 并提供源码
 * @author yunhungo
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { CodeBlock } from './CodeBlock';
import { renderMermaid } from './render-mermaid';
import './MermaidDiagram.scss';

const darkScheme = '(prefers-color-scheme: dark)';
function isDark() {
  const theme = document.documentElement.dataset.theme;
  return theme === 'dark' || (theme !== 'light' && matchMedia(darkScheme).matches);
}

function subscribeTheme(refresh: () => void) {
  const media = matchMedia(darkScheme);
  const observer = new MutationObserver(refresh);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  media.addEventListener('change', refresh);
  return () => { observer.disconnect(); media.removeEventListener('change', refresh); };
}

type Drawing = { code: string; dark: boolean; image?: { url: string; width: number; height: number } };

export function MermaidDiagram({ code }: { code: string }) {
  const dark = useSyncExternalStore(subscribeTheme, isDark, () => false);
  const [drawing, setDrawing] = useState<Drawing>();

  useEffect(() => {
    const abort = new AbortController();
    let url: string | undefined;
    void renderMermaid(code, dark, abort.signal).then((graphic) => {
      if (!graphic || abort.signal.aborted) return;
      const { svg, width, height } = graphic;
      url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      setDrawing({ code, dark, image: { url, width, height } });
    }).catch(() => {
      if (!abort.signal.aborted) setDrawing({ code, dark });
    });
    return () => {
      abort.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [code, dark]);

  const current = drawing?.code === code && drawing.dark === dark ? drawing : undefined;
  if (current && !current.image) return <CodeBlock code={code} language='mermaid' settled />;

  return <figure className='mermaid-diagram'>
    {current?.image
      ? <div className='mermaid-scroll' tabIndex={0} role='region' aria-label='Mermaid 图表'>
          <img src={current.image.url} width={current.image.width} height={current.image.height} alt='Mermaid 图表'
            style={{ minInlineSize: Math.round(current.image.width * .82) }}
            onError={() => setDrawing({ code, dark })} />
        </div>
      : <div className='mermaid-pending' role='status'>正在绘制图表…</div>}
    <details className='mermaid-source'>
      <summary>查看源码</summary>
      <CodeBlock code={code} language='mermaid' settled />
    </details>
  </figure>;
}
