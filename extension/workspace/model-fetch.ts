/**
 * @created 2026-12-14
 * @description 按每次模型请求等待响应和接收数据的空闲时间检测超时
 * @author yunhungo
 */
import { apiFetch } from '@/extension/chat-host.js';

export function modelFetch(idleMs: number): typeof apiFetch {
  return async (input, init) => {
    const idle = new AbortController();
    const caller = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const signal = caller ? AbortSignal.any([caller, idle.signal]) : idle.signal;
    const expire = () => idle.abort(new DOMException('Response timed out', 'TimeoutError'));
    let timer = setTimeout(expire, idleMs);
    const stop = () => clearTimeout(timer);
    try {
      const response = await apiFetch(input, { ...init, signal, redirect: 'error', credentials: 'omit' });
      stop();
      if (!response.body) return response;
      timer = setTimeout(expire, idleMs);
      const stream = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          stop();
          timer = setTimeout(expire, idleMs);
          controller.enqueue(chunk);
        },
      });
      // End the timer on EOF, network errors and cancellation, including a rejected frame.
      void response.body.pipeTo(stream.writable, { signal }).then(stop, stop);
      return new Response(stream.readable, response);
    } catch (error) {
      stop();
      throw error;
    }
  };
}
