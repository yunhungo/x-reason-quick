/**
 * @created 2026-11-24
 * @description 在对话中确认需要审批的网页操作
 * @author yunhungo
 */
import { useState } from 'react';
import { ComposerPrompt } from '@/extension/workspace/Thread/ComposerPrompt';
import { taskTabURL } from '@/extension/web-agent/page-tabs';
import { hostPermission } from '@/extension/web-agent/script-contract';
import type { PageSource } from '@/extension/workspace/page-source';
import type { PageApproval } from './page-approval';
import './ToolActivity.scss';

type Props = {
  part: PageApproval; source: PageSource | null; siteChanged: boolean; canRespond: boolean;
  onApproval: (id: string, approved: boolean) => void;
};

export function ToolActivity({ part, source, siteChanged, canRespond, onApproval }: Props) {
  const [requesting, setRequesting] = useState(false);
  const { id } = part.approval;
  const address = part.type === 'tool-managePageTabs' && part.input.action === 'open' && source
    ? taskTabURL(source, part.input.url) : null;
  let action = '操作', request = '操作网页', note = '';
  switch (part.type) {
    case 'tool-readPage': action = '读取'; request = '读取选中的文字'; break;
    case 'tool-clickPageElement': action = '点击'; request = `点击「${part.input.name}」`; break;
    case 'tool-fillPageFields': action = '填写'; request = '填写表单'; break;
    case 'tool-submitPageForm':
      action = '提交';
      request = `提交「${part.input.name}」`;
      break;
    case 'tool-uploadPageFile':
      action = '选中文件';
      request = `为「${part.input.name}」选择 ${part.input.filename}`;
      note = '仅选择文件，不提交。';
      break;
    case 'tool-managePageTabs':
      action = part.input.action === 'open' ? '打开' : '关闭';
      request = part.input.action === 'open' ? '打开新标签页' : '关闭任务标签页';
      if (part.input.action === 'open' && !address) note = '只能打开本站地址。';
      break;
    case 'tool-handlePageDialog':
      action = part.input.accept ? '确认对话框' : '取消对话框';
      request = part.input.accept ? '确认网页对话框' : '取消网页对话框'; break;
  }
  function approve() {
    if (!address) { onApproval(id, true); return; }
    setRequesting(true);
    void chrome.permissions.request({ origins: [hostPermission(address)] }).then(
      (granted) => onApproval(id, granted), () => onApproval(id, false),
    ).finally(() => setRequesting(false));
  }
  const warning = siteChanged ? '已切换网页，请返回原站点或拒绝。' : note;
  const fields = part.type === 'tool-fillPageFields' && !siteChanged ? part.input.fields.map(({ name, ref, value }) => ({
    name, ref, text: typeof value === 'boolean' ? (value ? '勾选' : '取消勾选') :
      (Array.isArray(value) ? value.join('、') : value) || '清空',
  })) : [];
  const multiple = fields.length > 1;
  const stacked = Boolean(warning) || multiple || fields.some(({ name, text }) => name.length + text.length > 12);
  return <ComposerPrompt className={multiple ? 'tool-activity tool-form' : 'tool-activity'} stacked={stacked} actions={<>
    {multiple && <span className='tool-field-count'>共 {fields.length} 项</span>}
    <button type='button' className='quiet-control' disabled={!canRespond || requesting} onClick={() => onApproval(id, false)}>拒绝</button>
    <button type='button' className='primary' aria-label={requesting || action === '提交' ? undefined : `允许${action}`}
      disabled={!canRespond || requesting || siteChanged || (part.type === 'tool-managePageTabs' && part.input.action === 'open' && !address)}
      onClick={approve}>
      {requesting ? '等待授权…' : action === '提交' ? '确认提交' : action === '填写' ? '允许填写' : '允许'}
    </button>
  </>}>
    {fields.length ? <dl>{fields.map(({ name, ref, text }) =>
      <div key={ref}><dt>{name}</dt><dd><bdi>{text}</bdi></dd></div>)}</dl> : <strong>{request}</strong>}
    {warning && <p className='tool-warning'>{warning}</p>}
  </ComposerPrompt>;
}
