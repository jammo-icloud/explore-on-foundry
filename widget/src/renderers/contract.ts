/**
 * What a map engine has to do, and all it may do: put marks on a map and say where they are on screen.
 *
 * Not a renderer's job, because the core does it once for all of them: popups, labels, the legend, the scrubber,
 * playing, what is visible when, sizes, colours, text, fetching data, access tokens, coordinate systems.
 * test/map-core.test.ts fails if a renderer starts doing any of them.
 */
import type { Block } from '../../../src/map/block';
import type { Mark } from '../../../src/map/frame';
import type { MapSettings } from '../../../src/map/look';
import type { Box4, Picture, Sheet } from '../../../src/map/scene';
import type { Skin } from '../../../src/map/skin';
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
  /** For an engine that brings its own background: the one a style asks for. The shared one is already chosen. */
  background?: MapSettings['background'];
  /** This engine's own access token. The core keeps and renews it, so ask each time. Null: none is set up. */
  token: (() => Promise<string>) | null;
  /** A section's picture, cut to its plot. Kept by the page, so ask as often as you like. Rejects when it can't be had. */
  picture(p: Picture): Promise<HTMLCanvasElement>;
  /** A surface ready to draw: its points, how bright each is, and its triangles. Kept by the page too. */
  skin(s: Sheet): Promise<Skin>;
  /** The user clicked a mark, or empty map. `where`: the place on the ground under the click, since a line is long and its popup belongs where it was clicked. On a surface underground, the point on it that was hit, with its height. */
  onPick(key: string | null, where?: Spot): void;
  /** The view moved, so anything tied to a mark has to be placed again. */
  onMove(): void;
  onProblem(message: string): void;
}
/** Any place: degrees, and metres above the ground the engine draws. */
export interface Spot { lon: number; lat: number; z: number }
export type Locate = (p: Spot) => { x: number; y: number } | null;
export interface Renderer {
  readonly engine: string;
  /** The shape this engine gives each kind of thing. The legend is drawn from it. */
  readonly symbols: SymbolBook;
  /** It draws depth: marks at `at.z`, hollow where `guess` is true. The page then explains both. */
  readonly deep: boolean;
  /** 'own': it brings its own background map and must not use the shared one, whose terms may tie it to its maker's maps. Left out: 'shared'. */
  readonly background?: 'shared' | 'own';
  mount(stage: Stage): Promise<void>;
  /**
   * Everything on the map now. A mark's colour, solidity, line and shape come from inkOf, solidOf, strokeOf and shapeOf
   * (frame.ts), never straight from style.ts, so that a style reaches every engine. Its `path` is drawn as its stroke says. One with a `wall` also hangs its picture, in an
   * engine with `deep`: from `wall.top` to `wall.bottom` along the path, its left side at the path's start, and clickable.
   * One with a `sheet` is drawn there as its skin, in its colour (or the skin's `rgb`) times each point's light, as solid as the mark's `alpha` when it has one, solid or see-through as it says, and clickable. Called for
   * each step of the scrubber: use changes() and touch only what changed.
   */
  draw(marks: Mark[]): void;
  /**
   * For an engine with `deep`: draw this block of ground, its top with the grid and a firm edge, and its sides with a line
   * at each level. Null takes it away. Called before fit(). It must not be clickable, or it hides the marks behind it.
   */
  block?(b: Block | null): void;
  /** Where any place is on screen, even outside the view. Null only when it is behind the camera. The page puts popups and the ruler with it. */
  locate: Locate;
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
