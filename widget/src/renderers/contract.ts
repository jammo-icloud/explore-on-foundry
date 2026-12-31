/**
 * What a map engine has to do, and all it may do: put marks on a map and say where they are on screen.
 *
 * Not a renderer's job, because the core does it once for all of them: popups, labels, the legend, the scrubber,
 * playing, what is visible when, sizes, colours, text, fetching data, access tokens, coordinate systems.
 * test/map-core.test.ts fails if a renderer starts doing any of them.
 */
import type { Mark } from '../../../src/map/frame';
import type { Box4 } from '../../../src/map/scene';
import type { SymbolBook, Theme } from '../../../src/map/style';

/** The background map, from the core: it signs the requests, renews the token and remembers recent tiles. */
export interface Basemap {
  readonly attribution: string;
  /** One web-mercator tile. Rejects when it can't be had. */
  tile(z: number, x: number, y: number, theme: Theme): Promise<ImageBitmap>;
}
export interface Stage {
  el: HTMLElement; theme: Theme;
  /** Null: no background map is set up. Draw the marks without one. */
  basemap: Basemap | null;
  /** This engine's own access token. The core keeps and renews it, so ask each time. Null: none is set up. */
  token: (() => Promise<string>) | null;
  /** The user clicked a mark, or empty map. */
  onPick(key: string | null): void;
  /** The view moved, so anything tied to a mark has to be placed again. */
  onMove(): void;
  onProblem(message: string): void;
}
export interface Renderer {
  readonly engine: string;
  /** The shape this engine gives each kind of thing. The legend is drawn from it. */
  readonly symbols: SymbolBook;
  /** It draws depth: marks at `at.z`, hollow where `guess` is true. The page then explains both. */
  readonly deep: boolean;
  mount(stage: Stage): Promise<void>;
  /** Everything on the map now. Called for each step of the scrubber: use changes() and touch only what changed. */
  draw(marks: Mark[]): void;
  theme(t: Theme): void;
  fit(bounds: Box4, padding: number): void;
  /** Where the user is looking, so a view survives a change of engine. */
  bounds(): Box4 | null;
  /** Where a drawn mark is, in pixels from the top left of `el`. Null when it isn't in view. */
  screen(key: string): { x: number; y: number } | null;
  resize(): void;
  destroy(): void;
}
export type MakeRenderer = () => Renderer;
