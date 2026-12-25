import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { api } from '../../lib/ipc';

export function wikilinkCompletion(ctx: CompletionContext): Promise<CompletionResult | null> | null {
  const match = ctx.matchBefore(/!?\[\[[^\]\n]*$/);
  if (!match) return null;
  const isEmbed = match.text.startsWith('![[');
  const inner = match.text.slice(isEmbed ? 3 : 2);
  const from = match.from + (isEmbed ? 3 : 2);

  return api
    .wikilinkSuggest(inner, 15)
    .then((candidates) => {
      const options: Completion[] = candidates.map((c) => {
        const target = c.rel_path.replace(/\.(md|markdown)$/i, '');
        return {
          label: c.title,
          detail: c.rel_path,
          apply: `${target}]]`,
        };
      });
      if (inner.trim().length > 0 && !options.some((o) => o.label === inner.trim())) {
        options.push({
          label: `创建：${inner.trim()}`,
          detail: 'New note',
          apply: `${inner.trim()}]]`,
        });
      }
      return {
        from,
        options,
        validFor: /^[^\]\n]*$/,
      };
    })
    .catch(() => null);
}

export function tagCompletion(ctx: CompletionContext): Promise<CompletionResult | null> | null {
  const match = ctx.matchBefore(/(?:^|\s)#[a-zA-Z0-9_\u4e00-\u9fa5/-]*$/);
  if (!match) return null;
  const hashIdx = match.text.lastIndexOf('#');
  const from = match.from + hashIdx + 1;
  const prefix = match.text.slice(hashIdx + 1).toLowerCase();

  return api
    .tagList()
    .then((tags) => ({
      from,
      options: tags
        .filter((t) => t.tag.includes(prefix))
        .slice(0, 20)
        .map((t) => ({
          label: t.tag,
          detail: `${t.count}`,
          apply: `${t.tag} `,
        })),
      validFor: /^[a-zA-Z0-9_\u4e00-\u9fa5/-]*$/,
    }))
    .catch(() => null);
}
