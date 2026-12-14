/**
 * @created 2026-12-11
 * @description 在消息的原始位置展开网页操作和核对结果
 * @author yunhungo
 */
import type { BrowserTrace as Trace } from '@/extension/workspace/browser-trace';
import { BrowserTraceStep } from './BrowserTraceStep';
import './BrowserTrace.scss';

export function BrowserTrace({ items }: { items: Trace }) {
  return <ol className='browser-trace' aria-label='网页操作记录'>
    {items.map((item) => <BrowserTraceStep key={item.id} item={item} />)}
  </ol>;
}
