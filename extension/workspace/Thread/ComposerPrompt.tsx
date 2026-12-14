/**
 * @created 2026-12-13
 * @description 在输入框上方显示当前请求和直接操作
 * @author yunhungo
 */
import { useId } from 'react';
import type { ReactNode } from 'react';
import './ComposerPrompt.scss';

type Props = {
  className: string;
  children: ReactNode;
  actions?: ReactNode;
  alert?: boolean;
  stacked?: boolean;
};

export function ComposerPrompt({ className, children, actions, alert, stacked }: Props) {
  const id = useId();
  return <section className={'composer-prompt ' + className} aria-labelledby={id} data-stacked={stacked || undefined}>
    <div className='composer-prompt-body' id={id} role={alert ? 'alert' : 'status'}>{children}</div>
    {actions && <div className='composer-prompt-actions'>{actions}</div>}
  </section>;
}
