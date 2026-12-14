/**
 * @created 2026-12-12
 * @description 展示一次网页操作的目标、状态和可展开的脱敏详情
 * @author yunhungo
 */
import { useAuiState } from '@assistant-ui/react';
import { useState } from 'react';
import { browserPayloadForDisplay, browserStepTarget, browserToolTitle } from '@/extension/workspace/browser-trace';
import type { BrowserTrace as Trace } from '@/extension/workspace/browser-trace';
import { CodeBlock } from '@/extension/workspace/MarkdownContent/CodeBlock';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';

const states = {
  waiting: '等待确认', running: '执行中', success: '已完成', partial: '待核对', failure: '未完成', denied: '已拒绝',
  'needs-user': '需手动处理', 'already-met': '已满足条件',
};

const actionDetails = ['操作参数', '执行结果'] as const;
const scriptDetails = ['脚本信息', '生成结果'] as const;
const stepDetails: Readonly<Record<string, readonly [string, string]>> = {
  inspectPage: ['查看范围', '页面信息'],
  readPage: ['读取范围', '选区内容'],
  capturePageScreenshot: ['截图范围', '截图结果'],
  clickPageElement: ['操作目标', '执行结果'],
  fillPageFields: actionDetails,
  submitPageForm: actionDetails,
  uploadPageFile: actionDetails,
  managePageTabs: actionDetails,
  handlePageDialog: actionDetails,
  proposePageScript: scriptDetails,
  revisePageScript: scriptDetails,
  runPageScript: ['运行参数', '运行结果'],
  savePageScript: ['保存参数', '保存结果'],
};

export function BrowserTraceStep({ item }: { item: Trace[number] }) {
  const [expanded, setExpanded] = useState(false);
  const awaitingScript = useAuiState((s) => item.state === 'running' && !s.thread.isRunning &&
    (item.tool === 'runPageScript' || item.tool === 'savePageScript'));
  const state = awaitingScript ? 'waiting' : item.state;
  const target = state !== 'waiting' && browserStepTarget(item);
  const note = (state === 'failure' || state === 'partial' || state === 'needs-user') && item.result;
  const [requestLabel, resultLabel] = stepDetails[item.tool] ?? ['请求', '结果'];
  const hasDraft = item.state === 'success' && Boolean(item.draftId && item.code);
  const parameters = expanded && !hasDraft ? browserPayloadForDisplay(item.parameters) : undefined;
  const response = expanded && !hasDraft ? browserPayloadForDisplay(item.response) : undefined;
  return <li>
    <details className='browser-trace-step' onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>
        <WorkspaceIcon name='chevron-down' />
        <span>{browserToolTitle(item.tool)}</span>
        {target && <bdi className='browser-trace-target' title={target}>{target}</bdi>}
        <small data-state={item.verified ? 'verified' : state}>{item.verified ? '已验证' : item.plan ? '已制定' : states[state]}</small>
      </summary>
      {expanded && <div className='browser-trace-detail'>
        {item.screenshot && !item.showInReply && <figure className='page-screenshot'>
          <img src={item.screenshot} alt='网页截图' />
        </figure>}
        {!hasDraft && <section className='browser-trace-payload' aria-label={requestLabel} data-section='request'>
          <header><span>{requestLabel}</span><code>{item.tool}</code></header>
          {parameters && <pre tabIndex={0}><code>{parameters}</code></pre>}
        </section>}
        {item.code && <CodeBlock code={item.code} language='javascript' settled={item.state !== 'running'} />}
        {!hasDraft && (response || item.result) && <section className='browser-trace-payload' aria-label={resultLabel} data-section='result'>
          <header><span>{resultLabel}</span>{item.responseTruncated && <small>部分内容</small>}</header>
          {response ? <pre tabIndex={0}><code>{response}</code></pre> : item.result && <p>{item.result}</p>}
        </section>}
      </div>}
    </details>
    {item.plan && !expanded && <ol className='browser-trace-plan'>{item.plan.map((step, index) =>
      <li key={index}>{step}</li>)}</ol>}
    {!expanded && note && <p className='browser-trace-note'>{note}</p>}
  </li>;
}
