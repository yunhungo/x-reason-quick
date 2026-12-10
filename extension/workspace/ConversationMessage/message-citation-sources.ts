/**
 * @created 2026-12-10
 * @description 以稳定顺序提供正文和文末共用的引用来源
 * @author yunhungo
 */
import type { ThreadMessage } from '@assistant-ui/react';
import { searchURLSchema } from '@/extension/workspace/search-activity';
import type { SearchSource } from '@/extension/workspace/search-activity';

export function createCitationSelector() {
  let previous: SearchSource[] = [];
  return (content: ThreadMessage['content']) => {
    const byURL = new Map<string, SearchSource>();
    for (const part of content) {
      if (part.type !== 'source' || part.sourceType !== 'url' || !searchURLSchema.safeParse(part.url).success) continue;
      const existing = byURL.get(part.url);
      if (!existing?.title) byURL.set(part.url, { url: part.url, title: part.title?.trim() || undefined });
    }
    const next = [...byURL.values()];
    if (previous.length !== next.length || next.some((link, i) => link.url !== previous[i]?.url || link.title !== previous[i]?.title)) {
      previous = next;
    }
    return previous;
  };
}
