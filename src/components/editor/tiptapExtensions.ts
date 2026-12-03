import { Extension, Node, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    pageBreak: {
      insertPageBreak: () => ReturnType;
    };
    searchHighlight: {
      setSearchHighlight: (options: {
        term: string;
        caseSensitive: boolean;
        activeIndex: number;
      }) => ReturnType;
    };
  }
}

export const PageBreakNode = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,

  parseHTML() {
    return [{ tag: 'div[data-page-break="true"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-page-break': 'true',
        class: 'pf-page-break',
        contenteditable: 'false',
      }),
      ['span', {}, 'Page Break'],
    ];
  },

  addCommands() {
    return {
      insertPageBreak:
        () =>
        ({ chain }) =>
          chain()
            .insertContent([{ type: this.name }, { type: 'paragraph' }])
            .run(),
    };
  },
});

export interface SearchMatchRange {
  from: number;
  to: number;
}

export function collectEditorSearchMatches(
  doc: Parameters<typeof DecorationSet.create>[0],
  term: string,
  caseSensitive: boolean
): SearchMatchRange[] {
  const clean = term.trim();
  if (!clean) return [];
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(escaped, caseSensitive ? 'g' : 'gi');
  const ranges: SearchMatchRange[] = [];

  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(node.text)) !== null) {
      if (m[0].length === 0) break;
      ranges.push({ from: pos + m.index, to: pos + m.index + m[0].length });
    }
  });

  return ranges;
}

interface SearchPluginState {
  term: string;
  caseSensitive: boolean;
  activeIndex: number;
  matches: SearchMatchRange[];
  decorations: DecorationSet;
}

const searchPluginKey = new PluginKey<SearchPluginState>('pfSearchHighlight');

function buildDecorations(
  doc: Parameters<typeof DecorationSet.create>[0],
  term: string,
  caseSensitive: boolean,
  activeIndex: number
): { matches: SearchMatchRange[]; decorations: DecorationSet } {
  const matches = collectEditorSearchMatches(doc, term, caseSensitive);
  if (matches.length === 0) {
    return { matches, decorations: DecorationSet.empty };
  }
  const safeActive = ((activeIndex % matches.length) + matches.length) % matches.length;
  const decos = matches.map((m, idx) =>
    Decoration.inline(m.from, m.to, {
      class: idx === safeActive ? 'pf-search-match-active' : 'pf-search-match',
    })
  );
  return { matches, decorations: DecorationSet.create(doc, decos) };
}

export const SearchHighlightExtension = Extension.create({
  name: 'searchHighlight',

  addCommands() {
    return {
      setSearchHighlight:
        ({ term, caseSensitive, activeIndex }) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(searchPluginKey, { term, caseSensitive, activeIndex });
            dispatch(tr);
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<SearchPluginState>({
        key: searchPluginKey,
        state: {
          init: () => ({
            term: '',
            caseSensitive: false,
            activeIndex: 0,
            matches: [],
            decorations: DecorationSet.empty,
          }),
          apply(tr, prev) {
            const meta = tr.getMeta(searchPluginKey) as
              | { term: string; caseSensitive: boolean; activeIndex: number }
              | undefined;
            if (meta) {
              const { matches, decorations } = buildDecorations(
                tr.doc,
                meta.term,
                meta.caseSensitive,
                meta.activeIndex
              );
              return {
                term: meta.term,
                caseSensitive: meta.caseSensitive,
                activeIndex: meta.activeIndex,
                matches,
                decorations,
              };
            }
            if (tr.docChanged && prev.term.trim()) {
              const { matches, decorations } = buildDecorations(
                tr.doc,
                prev.term,
                prev.caseSensitive,
                prev.activeIndex
              );
              return { ...prev, matches, decorations };
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            return searchPluginKey.getState(state)?.decorations ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
