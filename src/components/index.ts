import type { Component } from '../core/component';
import type { AnalyzeResult } from '../lib/documents';
import { pdfDocument } from './document';
import { wellLog } from './well-log';

/** Every kind of data this build can take in. */
export const components = (analyze: (pdf: Buffer) => Promise<AnalyzeResult>): ReadonlyArray<Component<any>> => [wellLog, pdfDocument(analyze)];
