/**
 * @created 2026-12-10
 * @description 读取本机脚本库并按当前网页筛选脚本
 * @author yunhungo
 */
import { matchesPage, savedScriptSchema, scriptLimit, scriptStorageKey } from './script-contract';

export async function readScriptLibrary(page?: URL) {
  const { [scriptStorageKey]: values } = await chrome.storage.local.get(scriptStorageKey);
  if (!Array.isArray(values)) return [];
  return values.slice(0, scriptLimit).flatMap((value: unknown) => {
    const saved = savedScriptSchema.safeParse(value);
    return saved.success && (!page || matchesPage(saved.data, page)) ? [saved.data] : [];
  });
}
