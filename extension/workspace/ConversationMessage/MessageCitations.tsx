/**
 * @created 2026-12-08
 * @description 将回答引用整理为可独立订阅的安全来源胶囊
 * @author yunhungo
 */
import { memo, useId, useState } from 'react';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import { searchHostname } from '@/extension/workspace/search-activity';
import type { SearchSource } from '@/extension/workspace/search-activity';

const previewSize = 4;

export const MessageCitations = memo(function MessageCitations({ citations }: { citations: readonly SearchSource[] }) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  if (!citations.length) return null;
  const expandable = citations.length > previewSize;
  const visible = expanded ? citations : citations.slice(0, previewSize);
  return <div className='message-citations'>
    <div className='message-citations-heading'>
      <span>{expandable ? `引用来源 · ${citations.length}` : '引用来源'}</span>
      {expandable && <button type='button' className='message-citations-toggle' aria-expanded={expanded}
        aria-controls={listId} onClick={() => setExpanded((open) => !open)}>
        {expanded ? '收起' : '展开全部'}
        <WorkspaceIcon name='chevron-down' />
      </button>}
    </div>
    <ul id={listId} aria-label='引用来源'>
      {visible.map(({ url, title }) => <li key={url}>
        <a className='message-citation' href={url} target='_blank' rel='noopener noreferrer' title={title || url}>
          <WorkspaceIcon name='link' />
          <span>{searchHostname(url)}</span>
          {title && <span>{title}</span>}
        </a>
      </li>)}
    </ul>
  </div>;
});
