/**
 * @created 2026-12-12
 * @description 展示一次网页操作的目标、状态和可展开的脱敏详情
 * @author yunhungo
 */
import { useAuiState } from '@assistant-ui/react';
import { useMemo, useState } from 'react';
import { browserPayloadForDisplay, browserReadDetails, browserStepTarget, browserToolTitle } from '@/extension/workspace/browser-trace';
import type { BrowserTrace as Trace } from '@/extension/workspace/browser-trace';
import { CodePreview } from '@/extension/workspace/MarkdownContent/CodePreview';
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
  const target = browserStepTarget(item);
  const note = (state === 'failure' || state === 'partial' || state === 'needs-user') && item.result;
  const [requestLabel, resultLabel] = stepDetails[item.tool] ?? ['请求', '结果'];
  const { overview, parameters, response } = useMemo(() => {
    if (!expanded || item.tool === 'readPageScript' && item.code) return {};
    const overview = browserReadDetails(item);
    return overview ? { overview, response: overview.page } : {
      parameters: browserPayloadForDisplay(item.parameters),
      response: browserPayloadForDisplay(item.response),
    };
  }, [expanded, item]);
  const title = item.tool === 'listPageScripts' && item.response?.includes('"execution"') ? '查看运行情况' :
    item.tool === 'inspectPage' && item.code ? '查询网页' : browserToolTitle(item.tool);
  const status = item.verified ? '已验证' : item.plan ? '已制定' : states[state];
  const hasDetail = Boolean(item.code || item.result || item.plan || item.responseTruncated || item.response && item.response !== '{}' ||
    item.parameters && item.parameters !== '{}' || item.screenshot && !item.showInReply);
  const summary = <>
    <i aria-hidden='true'>{state === 'success' && <WorkspaceIcon name='check' />}</i>
    <span>{title}</span>
    {target && <bdi className='browser-trace-target' title={target}>{target}</bdi>}
    <small data-state={item.verified ? 'verified' : state}>{status}</small>
    {hasDetail && <WorkspaceIcon name='chevron-down' />}
  </>;
  return <div className='browser-trace-step' data-phase={state}>
    {hasDetail ? <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className='browser-trace-line'>{summary}</summary>
      {expanded && <div className='browser-trace-detail'>
        {item.screenshot && !item.showInReply && <figure className='page-screenshot'>
          <img src={item.screenshot} alt='网页截图' />
        </figure>}
        {overview && <section aria-label='正文概览' data-section='overview'>
          <header>{overview.summary}</header>
          {overview.body && <CodePreview language='' code={overview.body} />}
        </section>}
        {parameters && <section aria-label={requestLabel} data-section='request'>
          <header>{requestLabel}</header>
          <CodePreview language='json' code={parameters} />
        </section>}
        {item.code && <CodeBlock script code={item.code} language='javascript' settled={state !== 'running'} />}
        {(response || item.result || item.responseTruncated) && <section aria-label={resultLabel} data-section='result'>
          <header>{resultLabel}{item.responseTruncated && <small>历史未保留完整输出</small>}</header>
          {response ? <CodePreview language='json' code={response} /> : item.result && <p>{item.result}</p>}
        </section>}
      </div>}
    </details> : <div className='browser-trace-line' role='status'>{summary}</div>}
    {item.plan && !expanded && <ol className='browser-trace-plan'>{item.plan.map((step, index) =>
      <li key={index}>{step}</li>)}</ol>}
    {!expanded && note && <p className='browser-trace-note'>{note}</p>}
  </div>;
}
