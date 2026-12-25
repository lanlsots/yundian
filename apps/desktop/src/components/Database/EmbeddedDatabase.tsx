import { createElement } from 'react';
import { DatabaseView } from './DatabaseView';

export function renderEmbeddedDatabase(dbRelPath: string, onOpenDb: () => void) {
  return createElement(DatabaseView, {
    dbRelPath,
    compact: true,
    onOpenFull: onOpenDb,
  });
}
