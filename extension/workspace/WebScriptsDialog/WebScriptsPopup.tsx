/**
 * @created 2026-12-10
 * @description 在标题栏浮层中管理当前网页的脚本
 * @author yunhungo
 */
import { useCallback, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { WorkspacePopover } from '@/extension/workspace/WorkspacePopover/WorkspacePopover';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import type { SavedScript, ScriptDraft } from '@/extension/web-agent/script-contract';
import type { ScriptCommand } from '@/extension/web-agent/script-protocol';
import type { PageScriptControls } from './use-page-scripts';
import './WebScriptsPopup.scss';

type Props = { url: URL; toolbar: Element | null; controls: PageScriptControls; canOptimize: boolean;
  onEdit: (script: ScriptDraft) => void; onOptimize: (script: SavedScript) => void };

export function WebScriptsPopup({ url, toolbar, controls, canOptimize, onEdit, onOptimize }: Props) {
  const [mount, setMount] = useState<{ toolbar: Element; anchor: HTMLElement; portal: HTMLElement }>();
  const [open, setOpen] = useState(false);
  const [remove, setRemove] = useState('');
  const [error, setError] = useState('');
  const running = new Set(controls.running.map(({ id }) => id));
  const previews = controls.running.filter(({ id }) => !controls.scripts.some((script) => script.id === id));
  const disabled = !controls.ready || controls.busy;
  useLayoutEffect(() => {
    if (!toolbar) return;
    const owner = toolbar.ownerDocument;
    const previous = toolbar.querySelector<HTMLElement>('[data-web-scripts-portal]');
    const previousPortal = previous?.dataset.webScriptsPortal;
    if (previousPortal) owner.getElementById(previousPortal)?.remove();
    previous?.remove();

    const anchor = owner.createElement('div');
    const portal = owner.createElement('div');
    anchor.className = 'web-scripts-mount';
    portal.id = `dsquick-scripts-${crypto.randomUUID()}`;
    anchor.dataset.webScriptsPortal = portal.id;
    toolbar.append(anchor);
    owner.body.append(portal);
    setMount({ toolbar, anchor, portal });
    function detach() {
      anchor.remove();
      portal.remove();
    }
    // The iframe can navigate without React unmounting its portals in the panel document.
    function pageHide(event: PageTransitionEvent) {
      if (!event.persisted) detach();
    }
    window.addEventListener('pagehide', pageHide);
    return () => { window.removeEventListener('pagehide', pageHide); detach(); };
  }, [toolbar]);
  const toggle = useCallback((visible: boolean) => {
    setOpen(visible);
    setRemove('');
    setError('');
  }, []);
  async function execute(command: ScriptCommand) {
    setError('');
    try {
      await controls.execute(command);
      if (command.kind === 'delete') setRemove('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '脚本操作失败。');
    }
  }
  const current = mount?.toolbar === toolbar ? mount : undefined;
  const popup = <WorkspacePopover className='web-scripts-popup' label='当前网页脚本' align='end' side='bottom'
    portal={current?.portal} open={open} onOpenChange={toggle}
    trigger={{ className: toolbar ? 'icon-button web-scripts-trigger' : 'icon-control quiet-control web-scripts-trigger',
      'aria-label': '管理网页脚本', title: '管理网页脚本', children: <WorkspaceIcon name='script' /> }}>
    <div className='web-scripts-popup-heading'>
      <div><strong>网页脚本</strong><span title={url.host + url.pathname}>{url.host}</span></div>
      <button className='web-scripts-action' type='button' title='新建脚本' aria-label='新建脚本' disabled={disabled}
        onClick={() => {
          toggle(false);
          onEdit({ id: crypto.randomUUID(), origin: url.origin, path: url.pathname, name: '', code: '' });
        }}><WorkspaceIcon name='plus' /></button>
    </div>
    {!controls.ready && controls.busy && <p role='status'>正在读取脚本…</p>}
    {controls.ready && !controls.scripts.length && !previews.length && <p>此页还没有脚本。</p>}
    <ul className='web-scripts-popup-list'>
      {controls.scripts.map((script) => <li key={script.id}>
        <div className='web-scripts-popup-row'>
          <div className='web-scripts-item-name'><strong>{script.name}</strong>
            <span>{script.path === null ? '整个网站' : '本页'}{running.has(script.id) ? ' · 已应用' : ''}</span>
          </div>
          <button className='web-scripts-action' type='button' disabled={disabled}
            aria-label={running.has(script.id) ? '撤销' : '运行'} title={running.has(script.id) ? '撤销' : '运行'}
            onClick={() => void execute(running.has(script.id) ? { kind: 'pause', id: script.id }
              : { kind: 'run', id: script.id, revision: script.revision })}>
            <WorkspaceIcon name={running.has(script.id) ? 'undo' : 'play'} />
          </button>
          <button className='web-scripts-action' type='button' aria-label='编辑脚本' title='编辑脚本' disabled={disabled}
            onClick={() => {
              toggle(false);
              onEdit({ ...script, id: crypto.randomUUID(), base: { id: script.id, revision: script.revision } });
            }}><WorkspaceIcon name='edit' /></button>
          <button className='web-scripts-action' type='button' aria-label='让 Agent 优化' title='让 Agent 优化'
            disabled={!canOptimize || disabled} onClick={() => { toggle(false); onOptimize(script); }}>
            <WorkspaceIcon name='agent' />
          </button>
        </div>
        <div className='web-scripts-popup-settings'>
          <label><input type='checkbox' checked={script.autoRun} disabled={disabled}
            onChange={(event) => void execute({ kind: 'auto', id: script.id, enabled: event.target.checked })} />自动运行</label>
          <div>
            {remove === script.id ? <>
              <button type='button' className='web-scripts-action' disabled={disabled}
                onClick={() => void execute({ kind: 'delete', id: script.id })}>确认删除</button>
              <button type='button' className='web-scripts-action' onClick={() => setRemove('')}>取消</button>
            </> : <button className='web-scripts-action' type='button' disabled={disabled} onClick={() => setRemove(script.id)}>删除</button>}
          </div>
        </div>
      </li>)}
      {previews.map((script) => <li key={script.id} className='web-scripts-popup-row'>
        <div className='web-scripts-item-name'><strong>{script.name}</strong><span>试运行中</span></div>
        <button className='web-scripts-action' type='button' disabled={disabled} aria-label='撤销试运行' title='撤销试运行'
          onClick={() => void execute({ kind: 'pause', id: script.id })}><WorkspaceIcon name='undo' /></button>
      </li>)}
    </ul>
    {(error || controls.error) && <p role='alert'>{error || controls.error}</p>}
  </WorkspacePopover>;
  return toolbar ? current ? createPortal(popup, current.anchor) : null : popup;
}
