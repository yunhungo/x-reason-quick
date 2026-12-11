/**
 * @created 2026-12-10
 * @description 跟踪当前文档的脚本库、运行状态和管理操作
 * @author yunhungo
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { capturePageTarget } from '@/extension/web-agent/page-target';
import type { PageTarget } from '@/extension/web-agent/page-target';
import { requestAutoRun, scriptCommand } from '@/extension/web-agent/script-client';
import { scriptStorageKey } from '@/extension/web-agent/script-contract';
import type { ScriptCommand, ScriptState } from '@/extension/web-agent/script-protocol';
import type { PageSource } from '@/extension/workspace/page-source';

function errorText(error: unknown) {
  return error instanceof Error ? error.message : '网页脚本操作失败。';
}

const emptyState: ScriptState = { scripts: [], running: [] };
export function usePageScripts(source: PageSource | null) {
  const [loaded, setLoaded] = useState<{ source: PageSource; state: ScriptState; ready: boolean; error?: string }>();
  const [pending, setPending] = useState<{ source: PageSource; target: PageTarget } | null>(null);
  const binding = useRef<{ source: PageSource; target: PageTarget; pending: boolean }>(null);
  const transaction = useRef(0);

  useEffect(() => {
    if (!source) return;
    let disposed = false;
    void capturePageTarget(source).then(async (target) => {
      const state = await scriptCommand(target, { kind: 'list' });
      if (disposed) return;
      binding.current = { source, target, pending: false };
      setLoaded({ source, state, ready: true });
    }).catch((err: unknown) => {
      if (!disposed) setLoaded({ source, state: emptyState, ready: false, error: errorText(err) });
    });
    function changed(changes: Record<string, chrome.storage.StorageChange>, area: string) {
      const document = binding.current;
      if (!document || area !== 'local' || !changes[scriptStorageKey]) return;
      const request = ++transaction.current;
      void scriptCommand(document.target, { kind: 'list' }).then((state) => {
        if (!disposed && request === transaction.current) setLoaded({ source: document.source, state, ready: true });
      }, (err: unknown) => {
        if (!disposed && request === transaction.current) setLoaded((current) => current && { ...current, error: errorText(err) });
      });
    }
    chrome.storage.onChanged.addListener(changed);
    return () => {
      disposed = true;
      binding.current = null;
      chrome.storage.onChanged.removeListener(changed);
    };
  }, [source]);

  const execute = useCallback(async (command: ScriptCommand) => {
    const document = binding.current;
    if (!document || document.source !== source) throw new Error('暂时无法访问当前网页。');
    if (document.pending) throw new Error('上一项脚本操作正在进行。');
    const { target } = document;
    const request = ++transaction.current;
    document.pending = true;
    setPending(document);
    try {
      if (command.kind === 'auto' && command.enabled) await requestAutoRun(target.url);
      if (binding.current !== document) throw new Error('来源网页已切换。');
      const state = await scriptCommand(target, command);
      if (binding.current === document && request === transaction.current) setLoaded({ source: document.source, state, ready: true });
      return state;
    } finally {
      document.pending = false;
      setPending((current) => current === document ? null : current);
    }
  }, [source]);
  const current = loaded?.source === source ? loaded : undefined;
  const ready = current?.ready ?? false;
  const busy = Boolean(source && (!current || pending?.source === source));
  return useMemo(() => ({ ...current?.state ?? emptyState, ready, busy, error: current?.error, execute }),
    [busy, current, execute, ready]);
}

export type PageScriptControls = ReturnType<typeof usePageScripts>;
