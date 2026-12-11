/**
 * @created 2026-12-10
 * @description 接收浏览器拖出的图片并转换成普通聊天附件
 * @author yunhungo
 */
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const supportedData = /^data:image\/(?:png|jpeg|webp|gif);base64,/i;

export function browserImageDrag(data: DataTransfer) {
  return !data.types.includes('Files') && data.types.includes('text/html') && data.types.includes('text/uri-list');
}

export function droppedImageURL(data: DataTransfer) {
  if (!browserImageDrag(data)) return;
  const html = data.getData('text/html');
  // Template content stays inert, including any page-supplied event handlers.
  const template = document.createElement('template');
  template.innerHTML = html;
  const text = data.getData('text/uri-list').split(/\r?\n/).map((line) => line.trim())
    .find((line) => line && !line.startsWith('#'));
  const image = template.content.querySelector('img');
  const candidate = image?.getAttribute('src') || text;
  if (!candidate || (!image && !/\.(?:png|jpe?g|webp|gif)(?:[?#]|$)/i.test(candidate))) return;
  try {
    const url = new URL(candidate, text);
    if ((['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) ||
        supportedData.test(url.href)) return url;
  } catch { /* Ignore malformed drag data. */ }
}

export async function droppedImageFile(url: URL) {
  const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(10_000) });
  const type = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (!response.ok || !type || !imageTypes.has(type)) throw new Error('无法读取拖入的图片。');
  const image = await response.blob();
  const fileName = url.protocol === 'data:' ? '' : url.pathname.split('/').at(-1);
  return new File([image], fileName || `图片.${type.slice(6)}`, { type });
}
