/**
 * @created 2026-12-10
 * @description 跟踪当前文档的脚本库、运行状态和管理操作
 * @author yunhungo
 */
import { useEffect, useRef, useState } from 'react';
import { capturePageTarget } from '@/extension/web-agent/page-target';
import type { PageTarget } from '@/extension/web-agent/page-target';
import { requestAutoRun, scriptCommand } from '@/extension/web-agent/script-client';
import { scriptStorageKey } from '@/extension/web-agent/script-contract';
import type { ScriptCommand, ScriptState } from '@/extension/web-agent/script-protocol';
import type { PageSource } from '@/extension/workspace/page-source';

function errorText(error: unknown) {
  return error instanceof Error ? error.message : '网页脚本操作失败。';
}

export function usePageScripts(source: PageSource) {
  const [state, setState] = useState<ScriptState>({ scripts: [], running: [] });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const target = useRef<PageTarget>(null);
  const pending = useRef(false);
  const transaction = useRef(0);

  useEffect(() => {
    let disposed = false;
    void capturePageTarget(source).then(async (page) => {
      const current = await scriptCommand(page, { kind: 'list' });
      if (disposed) return;
      target.current = page;
      setState(current);
      setReady(true);
    }).catch((err: unknown) => {
      if (!disposed) setError(errorText(err));
    }).finally(() => {
      if (!disposed) setBusy(false);
    });
    function changed(changes: Record<string, chrome.storage.StorageChange>, area: string) {
      const page = target.current;
      if (!page || area !== 'local' || !changes[scriptStorageKey]) return;
      const request = ++transaction.current;
      void scriptCommand(page, { kind: 'list' }).then((current) => {
        if (!disposed && request === transaction.current) setState(current);
      }, (err: unknown) => {
        if (!disposed && request === transaction.current) setError(errorText(err));
      });
    }
    chrome.storage.onChanged.addListener(changed);
    return () => {
      disposed = true;
      target.current = null;
      chrome.storage.onChanged.removeListener(changed);
    };
  }, [source]);

  async function execute(command: ScriptCommand) {
    const page = target.current;
    if (!page || pending.current) return false;
    const request = ++transaction.current;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      if (command.kind === 'auto' && command.enabled) await requestAutoRun(page.url);
      const current = await scriptCommand(page, command);
      if (target.current === page && request === transaction.current) setState(current);
      return true;
    } catch (err) {
      if (target.current === page) setError(errorText(err));
      return false;
    } finally {
      pending.current = false;
      if (target.current === page) setBusy(false);
    }
  }
  return { ...state, ready, busy, error, execute, clearError: () => setError('') };
}
