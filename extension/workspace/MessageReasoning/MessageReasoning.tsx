/**
 * @created 2026-12-07
 * @description 可折叠地展示助手正在生成或已经保存的思考过程
 * @author yunhungo
 */
import { memo } from 'react';
import { MarkdownContent } from '@/extension/workspace/MarkdownContent/MarkdownContent';
import { useStreamingDetails } from '@/extension/workspace/Thread/use-streaming-details';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import './MessageReasoning.scss';

export const MessageReasoning = memo(function MessageReasoning({ text, streaming }: { text: string; streaming: boolean }) {
  const { ref, open, toggle } = useStreamingDetails(streaming);
  return <details className='message-reasoning' ref={ref} open={open}>
    <summary onClick={toggle} data-live={streaming || undefined}>
      <WorkspaceIcon name='thinking' />
      <span role={streaming ? 'status' : undefined}>{streaming ? '正在思考' : '思考过程'}</span>
      <WorkspaceIcon name='chevron-down' />
    </summary>
    {open && <div className='reasoning-body'><MarkdownContent text={text} streaming={streaming} /></div>}
  </details>;
});
