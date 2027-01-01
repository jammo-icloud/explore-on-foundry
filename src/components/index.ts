import type { Component } from '../core/component';
import { pdfDocument } from './document';
import type { Reading } from './document/figures';
import { wellLog } from './well-log';

/** Every kind of data this build can take in. */
export const components = (read: Component<Reading>['read']): ReadonlyArray<Component<any>> => [wellLog, pdfDocument(read)];
