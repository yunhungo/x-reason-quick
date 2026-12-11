/**
 * @created 2026-12-10
 * @description 提供单页与整个站点的脚本范围选项
 * @author yunhungo
 */
import { useId } from 'react';

export function ScriptScopeField({ path, url, disabled, onChange }: {
  path: string | null; url: URL; disabled?: boolean; onChange: (path: string | null) => void;
}) {
  const id = useId();
  return <div className='web-script-field'>
    <label htmlFor={id}>适用范围</label>
    <select id={id} value={path === null ? 'site' : 'page'} disabled={disabled}
      onChange={(event) => onChange(event.target.value === 'site' ? null : url.pathname)}>
      <option value='page'>本页 · {url.pathname}</option>
      <option value='site'>整个网站 · {url.host}</option>
    </select>
  </div>;
}
