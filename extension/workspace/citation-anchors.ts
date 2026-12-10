/**
 * @created 2026-12-10
 * @description 验证正文引用及其 UTF-16 位置
 * @author yunhungo
 */
import { z } from 'zod';
import { searchURLSchema } from './search-activity';

export const maxCitationAnchors = 256;
export const citationAnchorsSchema = z.array(z.object({
  offset: z.number().int().positive(),
  url: searchURLSchema,
})).max(maxCitationAnchors);

export type CitationAnchor = z.infer<typeof citationAnchorsSchema>[number];

const anthropicCitation = z.object({ type: z.literal('web_search_result_location'), url: searchURLSchema });
const responsesCitation = z.object({ type: z.literal('url_citation'), url: searchURLSchema,
  start_index: z.number().int().nonnegative(), end_index: z.number().int().positive() });

export function citationOffsets(points: string[], positions: readonly CitationAnchor[], start = 0) {
  const end = start + points.length;
  const anchors = positions.filter(({ offset }) => offset > start && offset <= end).sort((a, b) => a.offset - b.offset);
  let pointIndex = 0;
  let offsetUtf16 = 0;
  return anchors.map(({ offset, url }) => {
    while (pointIndex < offset - start) offsetUtf16 += points[pointIndex++].length;
    return { offset: offsetUtf16, url };
  });
}

export function sdkCitationAnchors(text: string, anthropic: unknown, responses: unknown): CitationAnchor[] {
  if (Array.isArray(anthropic)) {
    const offset = text.trimEnd().length;
    if (!offset) return [];
    const urls = new Set(anthropic.slice(0, maxCitationAnchors).flatMap((item) => {
      const value = anthropicCitation.safeParse(item).data;
      return value ? [value.url] : [];
    }));
    return [...urls].map((url) => ({ url, offset }));
  }
  if (Array.isArray(responses)) {
    const positions = responses.slice(0, maxCitationAnchors).flatMap((item) => {
      const value = responsesCitation.safeParse(item).data;
      return value && value.start_index < value.end_index ? [{ url: value.url, offset: value.end_index }] : [];
    });
    return citationOffsets(Array.from(text), positions);
  }
  return [];
}
