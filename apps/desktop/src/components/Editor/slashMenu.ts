import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';

export interface SlashActions {
  getDatabases: () => Array<{ rel_path: string; name: string }>;
  onCreateDatabase?: () => void;
  getTemplates?: () => Array<{ name: string; rel_path: string }>;
  onInsertTemplate?: (tplRelPath: string, from: number, to: number) => void;
}

export function createSlashCompletion(actions: SlashActions) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const before = ctx.matchBefore(/(?:^|\s)\/[^\s]*$/);
    if (!before) return null;
    const slashOffset = before.text.lastIndexOf('/');
    const from = before.from + slashOffset;

    const baseOptions: Completion[] = [
      { label: '/h1 一级标题', detail: 'Heading 1', apply: '# ', boost: 98 },
      { label: '/h2 二级标题', detail: 'Heading 2', apply: '## ', boost: 96 },
      { label: '/h3 三级标题', detail: 'Heading 3', apply: '### ', boost: 94 },
      { label: '/todo 待办清单', detail: 'Task list', apply: '- [ ] ', boost: 92 },
      { label: '/list 无序列表', detail: 'Bullet list', apply: '- ', boost: 90 },
      { label: '/num 有序列表', detail: 'Numbered list', apply: '1. ', boost: 88 },
      { label: '/quote 引用块', detail: 'Blockquote', apply: '> ', boost: 86 },
      {
        label: '/callout 提示卡片',
        detail: 'Callout',
        apply: '> [!note] 标题\n> 内容',
        boost: 84,
      },
      {
        label: '/code 代码块',
        detail: 'Code fence',
        apply: '```ts\n\n```',
        boost: 82,
      },
      {
        label: '/mermaid 流程图',
        detail: 'Mermaid Flowchart',
        apply: '```mermaid\nflowchart LR\n  A[开始] --> B{判断}\n  B -->|是| C[执行]\n  B -->|否| D[结束]\n```',
        boost: 91,
      },
      {
        label: '/sequence 时序图',
        detail: 'Mermaid Sequence',
        apply: '```mermaid\nsequenceDiagram\n  participant U as 用户\n  participant S as 服务端\n  U->>S: 请求\n  S-->>U: 响应\n```',
        boost: 87,
      },
      {
        label: '/mindmap 思维导图',
        detail: 'Mermaid Mindmap',
        apply: '```mermaid\nmindmap\n  root((核心主题))\n    分支 A\n      要点 1\n    分支 B\n      要点 2\n```',
        boost: 85,
      },
      {
        label: '/gantt 甘特图',
        detail: 'Mermaid Gantt',
        apply: '```mermaid\ngantt\n  title 项目计划\n  dateFormat YYYY-MM-DD\n  section 阶段一\n  调研 :a1, 2026-12-25, 3d\n  开发 :after a1, 5d\n```',
        boost: 81,
      },
      {
        label: '/pie 饼图',
        detail: 'Mermaid Pie',
        apply: '```mermaid\npie title 时间分配\n  "开发" : 50\n  "调研" : 30\n  "测试" : 20\n```',
        boost: 79,
      },
      {
        label: '/state 状态图',
        detail: 'Mermaid State',
        apply: '```mermaid\nstateDiagram-v2\n  [*] --> 待办\n  待办 --> 进行中\n  进行中 --> 已完成\n  已完成 --> [*]\n```',
        boost: 77,
      },
      {
        label: '/er ER图',
        detail: 'Mermaid ER Diagram',
        apply: '```mermaid\nerDiagram\n  NOTE ||--o{ LINK : contains\n  NOTE {\n    string title\n    string path\n  }\n```',
        boost: 75,
      },
      {
        label: '/math 数学公式块',
        detail: 'LaTeX KaTeX',
        apply: '$$\n\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}\n$$',
        boost: 83,
      },
      {
        label: '/table Markdown 表格',
        detail: 'GFM Table',
        apply: '| 列 1 | 列 2 | 列 3 |\n| :--- | :---: | ---: |\n| 内容 | 内容 | 内容 |',
        boost: 80,
      },
      {
        label: '/highlight 高亮文本',
        detail: 'Highlight ==text==',
        apply: '==高亮内容==',
        boost: 73,
      },
      {
        label: '/hr 分割线',
        detail: 'Divider',
        apply: '---\n',
        boost: 72,
      },
      {
        label: '/2col 双栏布局',
        detail: '2 columns',
        apply: ':::columns [50, 50]\n:::column\n左侧内容\n:::\n:::column\n右侧内容\n:::\n:::',
        boost: 89,
      },
      {
        label: '/3col 三栏布局',
        detail: '3 columns',
        apply: ':::columns [33, 33, 34]\n:::column\n栏 1\n:::\n:::column\n栏 2\n:::\n:::column\n栏 3\n:::\n:::',
        boost: 78,
      },
    ];

    const dbs = actions.getDatabases();
    for (const db of dbs) {
      baseOptions.push({
        label: `/db 嵌入：${db.name}`,
        detail: db.rel_path,
        apply: `![[${db.rel_path}]]`,
        boost: 76,
      });
    }

    const templates = actions.getTemplates?.() ?? [];
    for (const tpl of templates) {
      baseOptions.push({
        label: `/template 模板：${tpl.name}`,
        detail: tpl.rel_path,
        apply: (_view, _completion, start, end) => {
          actions.onInsertTemplate?.(tpl.rel_path, start, end);
        },
        boost: 74,
      });
    }

    if (actions.onCreateDatabase) {
      baseOptions.push({
        label: '/newdb 新建数据库',
        detail: 'Create .ydbase.yaml',
        apply: (view, _completion, start, end) => {
          view.dispatch({ changes: { from: start, to: end, insert: '' } });
          actions.onCreateDatabase?.();
        },
        boost: 70,
      });
    }

    return {
      from,
      options: baseOptions,
      validFor: /^\/[^\s]*$/,
    };
  };
}
