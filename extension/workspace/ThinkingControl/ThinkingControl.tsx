/**
 * @created 2026-12-07
 * @description 用分段按钮切换深度思考并选择模型支持的思考档位
 * @author yunhungo
 */
import { memo } from 'react';
import { composerKeys, readChoice, rememberChoice } from '@/extension/workspace/composer-preferences';
import { thinkingLabel } from '@/extension/workspace/config';
import type { Connection, ThinkingLevel } from '@/extension/workspace/config';
import { isThinking } from '@/extension/workspace/provider-capabilities';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import { WorkspacePopover } from '@/extension/workspace/WorkspacePopover/WorkspacePopover';
import './ThinkingControl.scss';

type Props = {
  profileId: string;
  connection: Connection;
  levels: ThinkingLevel[];
  effort: ThinkingLevel;
  disabled: boolean;
  onChange: (level: ThinkingLevel) => void;
};

export const ThinkingControl = memo(function ThinkingControl({ profileId, connection, levels, effort, disabled, onChange }: Props) {
  const { provider, model } = connection;
  const key = composerKeys(profileId, connection).lastEffort;
  const enabled = isThinking(effort);
  const available = levels.filter(isThinking);
  const label = (level: ThinkingLevel) => thinkingLabel(provider, level, model);
  const title = enabled ? `深度思考 · ${label(effort)}` : '深度思考';
  if (levels.length <= 1) return null;

  function select(level: ThinkingLevel) {
    if (isThinking(level)) rememberChoice(key, level);
    onChange(level);
  }

  function toggle() {
    if (enabled) {
      rememberChoice(key, effort);
      select(levels.includes('none') ? 'none' : 'off');
    } else {
      const previous = readChoice(key);
      const next = available.find((level) => level === previous) ??
        (available.includes('high') ? 'high' : available.includes('medium') ? 'medium' : available[0]);
      if (next) select(next);
    }
  }

  return <div className='thinking-control' data-enabled={enabled}>
    <button type='button' className='thinking-toggle' aria-label={title} title={title} aria-pressed={enabled}
      disabled={disabled || !available.length} onClick={toggle}>
      <WorkspaceIcon name='thinking' />
    </button>
    <WorkspacePopover menu className='model-menu thinking-menu' label='思考级别' align='end'
      trigger={{ className: 'thinking-picker', 'aria-label': '选择思考级别', title: '选择思考级别', disabled,
        children: <WorkspaceIcon name='chevron-down' /> }}>
      <div className='model-menu-label' aria-hidden='true'>思考级别</div>
      {levels.map((level) => <button type='button' className='model-menu-item' key={level} role='menuitemradio'
        aria-checked={level === effort} tabIndex={-1} onClick={() => select(level)}>
        <span>{label(level)}</span>{level === effort && <WorkspaceIcon name='check' />}
      </button>)}
    </WorkspacePopover>
  </div>;
});
