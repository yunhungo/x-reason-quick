/**
 * @created 2026-12-11
 * @description 分别控制当前对话的网页 Agent 开关和本站操作权限
 * @author yunhungo
 */
import { useState } from 'react';
import { siteModeLabels } from '@/extension/web-agent/site-policy';
import type { AgentMode, SiteMode } from '@/extension/web-agent/site-policy';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import { WorkspacePopover } from '@/extension/workspace/WorkspacePopover/WorkspacePopover';
import './AgentMenu.scss';

const options: { mode: AgentMode; hint: string }[] = [
  { mode: 'ask', hint: '操作前询问' },
  { mode: 'read', hint: '仅允许读取网页' },
  { mode: 'auto', hint: '自动执行低风险操作，提交、上传等仍需确认' },
];

export function AgentMenu({ host, enabled, disabled, unsupported, mode, onMode, onToggle }: {
  host?: string; enabled: boolean; disabled: boolean; unsupported: boolean; mode: SiteMode;
  onMode: (mode: AgentMode) => Promise<void>; onToggle: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const unavailable = !host ? '在当前网页点击浏览器工具栏上的 ReasonQuick 图标，即可使用网页 Agent。'
    : unsupported ? '当前思考档位不支持网页 Agent。请先关闭深度思考或切换模型。' : '';
  const permission = host ? siteModeLabels[mode] : '权限';
  const toggleTitle = unavailable || (mode === 'block' ? '请先选择本站权限' : enabled ? '关闭网页 Agent' : '开启网页 Agent');

  if (open && disabled) setOpen(false);

  function choose(value: AgentMode) {
    setError('');
    if (mode === value) return;
    setSaving(true);
    void onMode(value).catch(() => {
      setError('未能更新本站权限，请重试。');
      setOpen(true);
    }).finally(() => setSaving(false));
  }

  return <div className='agent-control' role='group' aria-label='网页助手'>
    <button type='button' className='icon-control agent-toggle' aria-label='网页 Agent' aria-pressed={enabled}
      title={toggleTitle} disabled={disabled || Boolean(unavailable) || mode === 'block'} onClick={onToggle}>
      <WorkspaceIcon name='agent' />
    </button>
    <WorkspacePopover className='agent-mode-menu' label='网页 Agent 权限' menu={!unavailable}
      open={open} onOpenChange={setOpen}
      trigger={{ className: 'quiet-control agent-permission', 'aria-label': `网页 Agent 权限 · ${permission}`,
        title: unavailable || `本站权限 · ${permission}`, disabled, 'aria-busy': saving,
        children: <>{permission}<WorkspaceIcon name='chevron-down' /></> }}>
      {unavailable || !host ? <p className='agent-access-hint'>{unavailable}</p> : <>
        <div className='agent-menu-site' title={host}>{new URL(host).host}</div>
        {options.map(({ mode: value, hint }) => <button key={value} type='button' role='menuitemradio'
          aria-checked={mode === value} title={hint} aria-description={hint}
          disabled={saving} onClick={() => choose(value)}>
          {siteModeLabels[value]}
          {mode === value && <WorkspaceIcon name='check' />}
        </button>)}
      </>}
      {error && <p role='alert'>{error}</p>}
    </WorkspacePopover>
  </div>;
}
