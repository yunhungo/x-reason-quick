/**
 * @created 2026-12-14
 * @description 在代码详情和脚本编辑器中复制原文，权限受限时保留可手动复制的选区
 * @author yunhungo
 */
import { useEffect, useRef, useState } from 'react';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';

async function copySource(text: string, source: HTMLElement | null) {
  const policy = (document as Document & { featurePolicy?: { allowsFeature(name: string): boolean } }).featurePolicy;
  if (policy?.allowsFeature('clipboard-write') !== false && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* Embedded contexts may disallow asynchronous clipboard access. */ }
  }
  if (!source?.isConnected) return false;
  // Select the real source, not the formatted header or hidden mirror of the editor.
  source.focus({ preventScroll: true });
  if (source instanceof HTMLTextAreaElement) source.select();
  else {
    const selection = document.getSelection();
    const range = document.createRange();
    range.selectNodeContents(source);
    selection?.removeAllRanges();
    selection?.addRange(range);
    if (selection?.toString() !== text) return false;
  }
  try { return document.execCommand('copy'); } catch { return false; }
}

export function CopyCodeButton({ code, compact = false }: { code: string; compact?: boolean }) {
  const [state, setState] = useState<'ready' | 'copied' | 'manual'>('ready');
  const label = state === 'copied' ? '已复制' : state === 'manual' ? '请按快捷键复制' : '复制代码';
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const version = useRef(0);
  useEffect(() => () => { ++version.current; clearTimeout(timer.current); }, []);

  async function copy(button: HTMLButtonElement) {
    const current = ++version.current;
    clearTimeout(timer.current);
    const source = compact ? button.closest('.web-script-editor')?.querySelector('textarea')
      : button.closest('.markdown-code')?.querySelector('pre');
    const copied = await copySource(code, source ?? null);
    if (version.current !== current) return;
    setState(copied ? 'copied' : 'manual');
    timer.current = setTimeout(() => setState('ready'), copied ? 2000 : 5000);
  }

  return <button type='button' aria-label={label} title={label} disabled={!code}
    className={compact ? 'icon-control quiet-control' : 'markdown-code-copy quiet-control'}
    onClick={(event) => void copy(event.currentTarget)}>
    <WorkspaceIcon name={state === 'copied' ? 'check' : 'copy'} />
    {(!compact || state === 'manual') && <span role='status'>{label}</span>}
  </button>;
}
