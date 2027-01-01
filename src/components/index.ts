import type { Component } from '../core/component';
import { pdfDocument, type PdfReader } from './document';
import { surface } from './surface';
import { wellLog } from './well-log';

/** Every kind of data this build can take in. */
export const components = (pdf: PdfReader): ReadonlyArray<Component<any>> => [wellLog, surface, pdfDocument(pdf)];
