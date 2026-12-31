import { docx } from './docx';
import { html } from './html';
import { markdownZip } from './markdown';
import type { File, Report } from './model';
import { pdf } from './pdf';

export const FORMATS = {
  word: { ext: 'docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', make: docx },
  pdf: { ext: 'pdf', type: 'application/pdf', make: pdf },
  html: { ext: 'html', type: 'text/html', make: html },
  markdown: { ext: 'zip', type: 'application/zip', make: markdownZip },
} as const;
export type Format = keyof typeof FORMATS;
/** A file or folder name OneDrive and SharePoint accept. */
export const fileName = (s: string) => s.normalize('NFC').replace(/["*:<>?/\\|#%\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/^[~.\s]+|[.\s]+$/g, '') || 'Report';
export const render = (r: Report, formats: Format[]): File[] => formats.map((f) => ({ name: `${fileName(r.title)}.${FORMATS[f].ext}`, type: FORMATS[f].type, bytes: FORMATS[f].make(r) }));
