/**
 * @created 2026-12-10
 * @description 按当前宿主绘制 Mermaid 并提取图表原始尺寸
 * @author yunhungo
 */
import { renderSandboxedMermaid } from './render-mermaid-sandbox';

export async function renderMermaid(code: string, dark: boolean, signal: AbortSignal) {
  const svg = import.meta.env.REASONQUICK_EXTENSION
    ? await renderSandboxedMermaid(code, dark, signal)
    : await (await import('./mermaid-svg')).renderMermaidSvg(code, dark, signal);
  if (signal.aborted) return;
  if (!svg) throw new Error('Diagram renderer returned no SVG');
  const viewBox = /^<svg\b[^>]*\bviewBox="([^"]+)"/i.exec(svg)?.[1];
  const [, , width, height] = viewBox?.trim().split(/[\s,]+/).map(Number) ?? [];
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new Error('Invalid diagram size');
  return { svg, width: Math.ceil(width), height: Math.ceil(height) };
}
