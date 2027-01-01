/**
 * Cesium: a globe you can see into. Earthquakes sit at their depth and wells go down from the surface, under ground
 * that is drawn translucent. It needs WebGL 2 and web workers; without them mount() rejects and Leaflet takes over.
 *
 * Heights. There is no terrain, so the ground drawn is the smooth ellipsoid, at height 0. The core gives each place
 * its height above that ground (Position.z), whatever its source measured from, so nothing is converted here.
 */
import { MaterialAppearance, ArcType, BlendingState, CameraEventType, ColorGeometryInstanceAttribute, CullFace, GeometryInstance, PerInstanceColorAppearance, PolylineColorAppearance, PolylineGeometry, Primitive, PrimitiveCollection, Rectangle, RectangleGeometry, BoundingSphere, ComponentDatatype, Geometry, GeometryAttribute, PrimitiveType, KeyboardEventModifier, BillboardCollection, BlendOption, Cartesian3, Cartesian4, Cartographic, Color, Credit, CreditDisplay, Ellipsoid, Event as Signal, Globe, HeadingPitchRange, HorizontalOrigin, ImageryLayer, IntersectionTests, JulianDate, Material, Math as CMath, Matrix4, PolylineCollection, Scene, Transforms, VerticalOrigin, WebMercatorTilingScheme, type Billboard, type ImageryProvider, type PerspectiveFrustum, type Polyline } from '@cesium/engine';
import type { Block } from '../../../../src/map/block';
import { changes, inkOf, shapeOf, solidOf, strokeOf, type Mark } from '../../../../src/map/frame';
import { isPlan, type Box4, type Position } from '../../../../src/map/scene';
import type { Skin } from '../../../../src/map/skin';
import { stamp, STAMP_ROOM, stampKey } from '../../../../src/map/stamp';
import { EARTH, EDGE, ICONS, PLANS, SEE_THROUGH, type SymbolBook, type Theme } from '../../../../src/map/style';
import type { Basemap, MakeRenderer, Renderer, Stage } from '../contract';
import { ready } from './workers';

const SYMBOLS: SymbolBook = { well: { shape: 'icon', icon: 'disposal-well' }, earthquake: { shape: 'sphere' }, ...PLANS };
const PITCH = CMath.toRadians(-26), LOWEST = CMath.toRadians(86), GROUND = 0.4, NOW = new JulianDate(), IMAGE = 96, SHARP = 2;
// Cesium's typings give these as values only, and leave out two members its own widget uses.
type Point = InstanceType<typeof Cartesian3>;
type View = Scene & { pixelRatio: number; initializeFrame(): void };
const at = (p: Position) => Cartesian3.fromDegrees(p.lon, p.lat, p.z);
const css = (hex: string, alpha = 1) => Color.fromCssColorString(hex).withAlpha(alpha);

/** The core's tiles as Cesium wants them: a copy with the bottom row first. The original is shared, so it isn't touched. */
function imagery(b: Basemap, theme: Theme, problem: (m: string) => void): ImageryProvider {
  const tilingScheme = new WebMercatorTilingScheme();
  return {
    tilingScheme, rectangle: tilingScheme.rectangle, tileWidth: 256, tileHeight: 256, minimumLevel: 0, maximumLevel: 19, hasAlphaChannel: false,
    credit: new Credit(b.attribution, true), errorEvent: new Signal(), tileDiscardPolicy: undefined, proxy: undefined,
    getTileCredits: () => [], pickFeatures: () => undefined,
    requestImage: (x: number, y: number, z: number) => b.tile(z, x, y, theme).then((t) => createImageBitmap(t, { imageOrientation: 'flipY' })).catch((err) => { problem(String(err.message ?? err)); throw err; }),
  } as unknown as ImageryProvider;
}

/** A mark's picture: a lit ball, or the well icon on a disc so it stays readable over any background. */
function picture(m: Mark, theme: Theme): HTMLCanvasElement {
  const c = document.createElement('canvas'), g = c.getContext('2d')!, r = IMAGE / 2, edge = m.focus ? EDGE[theme].focus : EDGE[theme].plain;
  c.width = c.height = IMAGE;
  // A style's icon or ring is drawn at its own size, as on the flat maps: its line must not thicken with it.
  const s = shapeOf(m, SYMBOLS); if (s.shape === 'ring' || m.icon && s.shape === 'icon') { c.width = c.height = Math.ceil(2 * (m.size + STAMP_ROOM) * SHARP); g.translate(c.width / 2, c.width / 2); g.scale(SHARP, SHARP); stamp(g, s, m, theme); return c; }
  g.fillStyle = inkOf(m, theme); g.strokeStyle = edge; g.lineWidth = m.focus ? 10 : 4;
  g.beginPath(); g.arc(r, r, r - g.lineWidth / 2, 0, 7);
  if (m.kind === 'earthquake' && m.guess) { g.lineWidth = m.focus ? 22 : 14; g.strokeStyle = inkOf(m, theme); g.beginPath(); g.arc(r, r, r - g.lineWidth / 2 - 2, 0, 7); g.globalAlpha = 0.12; g.fill(); g.globalAlpha = 1; g.stroke(); return c; }
  if (m.icon === 'dot') { g.globalAlpha = solidOf(m); g.fill(); g.globalAlpha = 1; g.stroke(); return c; } // flat, so its colour is the legend's all over
  if (m.kind === 'earthquake') {
    g.globalAlpha = solidOf(m); g.fill();
    const light = g.createRadialGradient(r * 0.7, r * 0.6, 0, r, r, r); light.addColorStop(0, 'rgba(255,255,255,.75)'); light.addColorStop(0.45, 'rgba(255,255,255,0)'); light.addColorStop(1, 'rgba(0,0,0,.45)');
    g.fillStyle = light; g.fill(); if (m.focus) g.stroke(); return c;
  }
  g.fill(); g.stroke(); if (m.kind === 'line') return c; // where it starts
  g.translate(r * 0.45, r * 0.45); g.scale(r * 1.1 / 24, r * 1.1 / 24); g.strokeStyle = EDGE.light.plain; g.lineWidth = 3; g.lineCap = g.lineJoin = 'round'; g.stroke(new Path2D(ICONS['disposal-well']));
  return c;
}

const cesium: MakeRenderer = (): Renderer => {
  let stage: Stage, theme: Theme, scene: View | null = null, canvas: HTMLCanvasElement, tiles: ImageryLayer | null = null, spots: BillboardCollection, lines: PolylineCollection, earth: PrimitiveCollection, walls: PrimitiveCollection, block: Block | null = null;
  let before = new Map<string, Mark>(), frame = 0, seen = new Matrix4(), refit: { box: Box4; padding: number } | null = null;
  const drawn = new Map<string, { spot: Billboard | null; lines: Polyline[]; walls: unknown[]; at: Point; skin?: Skin }>(), off: Array<() => void> = [];
  const frustum = () => scene!.camera.frustum as InstanceType<typeof PerspectiveFrustum>;

  /** Where a point falls in the view, in pixels, whether or not anything is in front of it. Null behind the camera. */
  const project = (p: Point) => {
    const c = scene!.camera, v = Matrix4.multiplyByVector(c.viewMatrix, new Cartesian4(p.x, p.y, p.z, 1), new Cartesian4()), q = Matrix4.multiplyByVector(frustum().projectionMatrix, v, v);
    return q.w <= 0 ? null : { x: (q.x / q.w + 1) / 2 * stage.el.clientWidth, y: (1 - q.y / q.w) / 2 * stage.el.clientHeight };
  };
  const inside = (p: { x: number; y: number } | null, pad = 0) => p !== null && p.x >= pad && p.y >= pad && p.x <= stage.el.clientWidth - pad && p.y <= stage.el.clientHeight - pad;
  const moved = () => { const v = scene!.camera.viewMatrix; if (!Matrix4.equals(v, seen)) { seen = Matrix4.clone(v); stage.onMove(); } };
  const paint = () => {
    frame = requestAnimationFrame(paint);
    try { scene!.initializeFrame(); scene!.render(NOW); moved(); } catch (err) { cancelAnimationFrame(frame); stage.onProblem(`it stopped drawing: ${(err as Error).message}`); }
  };
  const line = (positions: Point[], m: Mark, width: number, alpha: number) => lines.add({ positions, width, id: m.key, material: Material.fromType('Color', { color: css(inkOf(m, theme), alpha) }) });
  const look = (m: Mark, spot: Billboard) => {
    const s = shapeOf(m, SYMBOLS), own = s.shape === 'ring' || Boolean(m.icon && s.shape === 'icon'); // a picture made for its size
    spot.setImage(own ? stampKey(s, m, theme) : `${m.kind}/${m.guess}/${m.color ?? m.tone}/${m.focus}/${theme}/${m.icon ?? ''}/${m.icon === 'dot' || m.kind === 'earthquake' ? solidOf(m) : ''}`, picture(m, theme)); spot.width = spot.height = own ? (m.size + STAMP_ROOM) * 2 : m.size * 2;
    if (own || m.kind === 'well' && m.icon !== 'dot') spot.color = Color.WHITE.withAlpha(m.alpha ?? 1);
  };
  /** Hangs a section's picture from its path. Solid, so sections that cross cut each other where they meet. Until it comes, and if it can't, its outline shows. */
  const hang = (m: Mark, d: { lines: Polyline[]; walls: unknown[] }) => {
    const w = m.wall!, row = (z: number) => m.path!.map((p) => Cartesian3.fromDegrees(p.lon, p.lat, z)), top = row(w.top), foot = row(w.bottom), n = top.length;
    d.lines.push(line([...top, ...[...foot].reverse(), top[0]], m, 2, 1));
    void stage.picture(w.picture).then((image) => {
      if (!scene || drawn.get(m.key) !== d) return;
      const all = [...top, ...foot], values = new Float64Array(all.flatMap((p) => [p.x, p.y, p.z])), ups = new Float32Array(all.flatMap((p) => { const u = Cartesian3.normalize(p, new Cartesian3()); return [u.x, u.y, u.z]; }));
      const st = new Float32Array(all.flatMap((_, i) => [(i % n) / (n - 1), i < n ? 1 : 0])), indices = new Uint16Array(top.slice(1).flatMap((_, i) => [i, i + n, i + 1, i + 1, i + n, i + n + 1]));
      const float = (componentsPerAttribute: number, v: Float32Array) => new GeometryAttribute({ componentDatatype: ComponentDatatype.FLOAT, componentsPerAttribute, values: v });
      const geometry = new Geometry({ attributes: { position: new GeometryAttribute({ componentDatatype: ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values }), normal: float(3, ups), st: float(2, st) } as never, indices, primitiveType: PrimitiveType.TRIANGLES, boundingSphere: BoundingSphere.fromPoints(all) });
      const appearance = new MaterialAppearance({ flat: true, translucent: false, closed: false, materialSupport: MaterialAppearance.MaterialSupport.TEXTURED, material: Material.fromType('Image', { image }), renderState: { depthTest: { enabled: true }, depthMask: true, cull: { enabled: false } } });
      d.walls.push(walls.add(new Primitive({ geometryInstances: new GeometryInstance({ geometry, id: m.key }), appearance: appearance as never, asynchronous: false }))); scene.requestRender();
    }, (err) => stage.onProblem(`a section's picture: ${(err as Error).message}`));
  };
  /** A surface underground, in its tone times the light at each point. See-through ones are drawn after the solid ones and hide nothing. */
  const spread = (m: Mark, d: { lines: Polyline[]; walls: unknown[]; skin?: Skin }) => {
    void stage.skin(m.sheet!).then((skin) => {
      if (!scene || drawn.get(m.key) !== d) return;
      const n = skin.light.length, values = new Float64Array(n * 3), colours = new Uint8Array(n * 4), tone = css(inkOf(m, theme)), { rgb } = skin, share = m.alpha ?? (m.sheet!.solid ? 1 : SEE_THROUGH), solid = share === 1, alpha = Math.round(255 * share), all: Point[] = [];
      for (let i = 0; i < n; i++) {
        const p = Cartesian3.fromDegrees(skin.points[i * 3], skin.points[i * 3 + 1], skin.points[i * 3 + 2]), l = skin.light[i] * 255; all.push(p);
        values.set([p.x, p.y, p.z], i * 3); colours.set(rgb ? [rgb[i * 3] * skin.light[i], rgb[i * 3 + 1] * skin.light[i], rgb[i * 3 + 2] * skin.light[i], alpha] : [tone.red * l, tone.green * l, tone.blue * l, alpha], i * 4);
      }
      const geometry = new Geometry({ attributes: { position: new GeometryAttribute({ componentDatatype: ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values }), color: new GeometryAttribute({ componentDatatype: ComponentDatatype.UNSIGNED_BYTE, componentsPerAttribute: 4, normalize: true, values: colours }) } as never, indices: skin.triangles as never, primitiveType: PrimitiveType.TRIANGLES, boundingSphere: BoundingSphere.fromPoints(all) });
      const appearance = new PerInstanceColorAppearance({ flat: true, translucent: !solid, closed: false, renderState: { depthTest: { enabled: true }, depthMask: solid, cull: { enabled: false }, ...(solid ? {} : { blending: BlendingState.ALPHA_BLEND }) } });
      d.skin = skin; d.walls.push(walls.add(new Primitive({ geometryInstances: new GeometryInstance({ geometry, id: m.key }), appearance: appearance as never, asynchronous: false }))); scene.requestRender();
    }, (err) => { if (scene && drawn.get(m.key) === d) d.lines.push(line(m.path!.map(at), m, 2, 1)); stage.onProblem(`a surface: ${(err as Error).message}`); });
  };
  /** Where a click meets a surface: the nearest of its triangles along the line of sight. */
  const meets = (skin: Skin, p: { x: number; y: number }) => {
    const ray = scene!.camera.getPickRay(p as never); if (!ray) return null;
    const spot = (i: number) => Cartesian3.fromDegrees(skin.points[i * 3], skin.points[i * 3 + 1], skin.points[i * 3 + 2]), all = Array.from({ length: skin.light.length }, (_, i) => spot(i)), t = skin.triangles; let best = Infinity;
    for (let k = 0; k < t.length; k += 3) { const far = IntersectionTests.rayTriangleParametric(ray, all[t[k]], all[t[k + 1]], all[t[k + 2]]); if (far !== undefined && far > 0 && far < best) best = far; }
    if (best === Infinity) return null;
    const q = Cartographic.fromCartesian(Cartesian3.add(ray.origin, Cartesian3.multiplyByScalar(ray.direction, best, new Cartesian3()), new Cartesian3()));
    return { lon: CMath.toDegrees(q.longitude), lat: CMath.toDegrees(q.latitude), z: q.height };
  };
  // A picture faces the camera, so at the surface its lower half would dip under the ground: those are drawn over it.
  const add = (m: Mark) => {
    const p = at(m.at), plan = isPlan(m.kind), mine: Polyline[] = [], pen = strokeOf(m);
    if (plan) {
      // A section whose depth is known hangs below its line; one without is the stretch of the line it covers.
      if (!m.wall && !m.sheet) mine.push(line(m.path!.map(at), m, pen.width, pen.alpha));
      const dot = m.size ? spots.add({ position: p, id: m.key, disableDepthTestDistance: Infinity }) : null; if (dot) look(m, dot);
      const d = { spot: dot, lines: mine, walls: [], at: p }; drawn.set(m.key, d); if (m.wall) hang(m, d); if (m.sheet) spread(m, d); return;
    }
    // Seen through the ground a mark is paler. One whose colour a style gives a meaning must match the legend, so it is drawn over it, unless a surface is there that could hide it.
    const plain = Boolean(m.color) && ![...before.values()].some((x) => x.sheet);
    const spot = spots.add({ position: p, id: m.key, horizontalOrigin: HorizontalOrigin.CENTER, verticalOrigin: VerticalOrigin.CENTER, disableDepthTestDistance: m.at.z < 0 && !plain ? 0 : Infinity });
    look(m, spot);
    if (m.path && m.path.length > 1) mine.push(line(m.path.map(at), m, 3, 1));
    if (m.at.accuracy_m) {
      const east = Transforms.eastNorthUpToFixedFrame(p), r = m.at.accuracy_m;
      mine.push(line(Array.from({ length: 65 }, (_, i) => Matrix4.multiplyByPoint(east, new Cartesian3(r * Math.cos(i * Math.PI / 32), r * Math.sin(i * Math.PI / 32), 0), new Cartesian3())), m, 2, 0.8));
    }
    drawn.set(m.key, { spot, lines: mine, walls: [], at: p });
  };
  const drop = (k: string) => { const d = drawn.get(k)!; if (d.spot) spots.remove(d.spot); for (const l of d.lines) lines.remove(l); for (const w of d.walls) walls.remove(w); drawn.delete(k); };
  const dress = () => {
    // The page's own colour behind the globe and under the ground, whichever theme it is in.
    const has = getComputedStyle(stage.el).backgroundColor, back = /^rgba\(.*, 0\)$|^transparent$/.test(has) ? css(EDGE.light.plain) : Color.fromCssColorString(has), g = scene!.globe;
    scene!.backgroundColor = back; g.baseColor = back; g.undergroundColor = back;
    if (tiles) scene!.imageryLayers.remove(tiles);
    tiles = stage.basemap && scene!.imageryLayers.addImageryProvider(imagery(stage.basemap, theme, stage.onProblem));
    scene!.requestRender();
  };
  /** The block of ground. Made here and now, not in a worker: it is a few flat shapes. None of it can be clicked, so a click reaches the marks. */
  const dig = () => {
    earth.removeAll(); if (!block) return;
    const [w, s, e, n] = block.box, look = EARTH[theme], deep = -block.depth_m, colour = (hex: string, alpha: number) => ColorGeometryInstanceAttribute.fromColor(css(hex, alpha));
    // Cut into short pieces, so a long line follows the curve of the earth instead of passing under it.
    const along = (a: [number, number], b: [number, number], h: number) => Array.from({ length: 13 }, (_, i) => Cartesian3.fromDegrees(a[0] + (b[0] - a[0]) * i / 12, a[1] + (b[1] - a[1]) * i / 12, h));
    const ring: Array<[number, number]> = [[w, s], [e, s], [e, n], [w, n], [w, s]], round = (h: number) => ring.slice(1).flatMap((c, i) => along(ring[i], c, h).slice(i ? 1 : 0));
    const line = (positions: Point[], width: number, hex: string, alpha: number) => new GeometryInstance({ geometry: new PolylineGeometry({ positions, width, arcType: ArcType.NONE, vertexFormat: PolylineColorAppearance.VERTEX_FORMAT }), attributes: { color: colour(hex, alpha) } });
    // Not marked translucent, though they are blended: Cesium then draws them before the see-through ground and the marks. Sorted
    // among those, the ground faded one part of a wall and not the next, and the near walls lay over the earthquakes.
    const first = (cull: object) => ({ flat: true, translucent: false, renderState: { depthTest: { enabled: false }, depthMask: false, blending: BlendingState.ALPHA_BLEND, cull } });
    const put = (geometryInstances: InstanceType<typeof GeometryInstance> | InstanceType<typeof GeometryInstance>[], appearance: unknown) => earth.add(new Primitive({ geometryInstances, appearance: appearance as never, asynchronous: false, allowPicking: false }));
    // The far sides, seen from inside, are the backdrop. The near ones are fainter, being in front.
    for (const [face, alpha] of [[CullFace.FRONT, 0.55], [CullFace.BACK, 0.22]] as const) {
      const top = round(0), foot = round(deep), n = top.length, values = new Float64Array([...top, ...foot].flatMap((p) => [p.x, p.y, p.z]));
      const indices = new Uint16Array(top.slice(1).flatMap((_, i) => [i, i + n, i + 1, i + 1, i + n, i + n + 1]));
      const geometry = new Geometry({ attributes: { position: new GeometryAttribute({ componentDatatype: ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values }) } as never, indices, primitiveType: PrimitiveType.TRIANGLES, boundingSphere: BoundingSphere.fromPoints([...top, ...foot]) });
      put(new GeometryInstance({ geometry, attributes: { color: colour(look.side, alpha) } }), new PerInstanceColorAppearance(first({ enabled: true, face })));
    }
    put(new GeometryInstance({ geometry: new RectangleGeometry({ rectangle: Rectangle.fromDegrees(w, s, e, n), height: 1, vertexFormat: PerInstanceColorAppearance.FLAT_VERTEX_FORMAT }), attributes: { color: colour(look.top, 0.3) } }), new PerInstanceColorAppearance(first({ enabled: false })));
    put([
      ...block.levels.map((m) => line(round(-m), 1, look.side, 0.6)), ...ring.slice(1).map((c) => line([Cartesian3.fromDegrees(...c, 0), Cartesian3.fromDegrees(...c, deep)], 1.5, look.side, 0.9)),
      ...block.grid.lons.map((x) => line(along([x, s], [x, n], 5), 1, look.line, 0.65)), ...block.grid.lats.map((y) => line(along([w, y], [e, y], 5), 1, look.line, 0.65)), line(round(5), 3, look.line, 1),
    ], new PolylineColorAppearance(first({ enabled: false })));
    // The edge once more, over the ground, where nothing fades it. See-through things are drawn furthest first, going by the ball
    // round each, so a ball wide enough to hold the camera makes this the nearest. Otherwise some map tiles come after it.
    const edge = PolylineGeometry.createGeometry(new PolylineGeometry({ positions: round(5), width: 3, arcType: ArcType.NONE, vertexFormat: PolylineColorAppearance.VERTEX_FORMAT }))!;
    edge.boundingSphere = new BoundingSphere(edge.boundingSphere!.center, 2e6);
    put(new GeometryInstance({ geometry: edge, attributes: { color: colour(look.line, 1) } }), new PolylineColorAppearance({ translucent: true }));
  };
  /** Looks north, or the way the block says, and down at the box, as near as keeps it all in view with everything drawn below it. */
  const aim = (b: Box4, padding: number) => {
    if (!stage.el.clientWidth || !stage.el.clientHeight) return; // a host may show the frame late, and no size makes the camera NaN for good
    const deepest = block ? -block.depth_m : Math.min(0, ...[...before.values()].flatMap((m) => [m.at, ...(m.path ?? [])]).map((p) => p.z));
    const corners = [0, deepest].flatMap((h) => [[b[0], b[1]], [b[0], b[3]], [b[2], b[1]], [b[2], b[3]]].map(([x, y]) => Cartesian3.fromDegrees(x, y, h)));
    const c = scene!.camera, h = stage.el.clientHeight, middle = Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, deepest / 2));
    let ahead = 0, far = 2e7; const turn = CMath.toRadians(block?.facing ?? 0);
    const from = (range: number) => { c.lookAtTransform(Matrix4.multiplyByTranslation(middle, new Cartesian3(ahead * Math.sin(turn), ahead * Math.cos(turn), 0), new Matrix4()), new HeadingPitchRange(turn, PITCH, range)); c.lookAtTransform(Matrix4.IDENTITY); };
    for (let go = 0; go < 4; go++) {
      let near = 1500; far = 2e7;
      for (let i = 0; i < 24; i++) { const mid = Math.sqrt(near * far); from(mid); if (corners.every((p) => inside(project(p), padding))) far = mid; else near = mid; }
      from(far);
      // The near edge of a tilted box takes more of the view than the far one, so look a little off its middle.
      const ys = corners.map((p) => project(p)!.y), low = (Math.max(...ys) + Math.min(...ys)) / 2 - h / 2;
      if (go < 3) ahead -= low * 2 * far * Math.tan(frustum().fovy! / 2) / h / Math.sin(-PITCH);
    }
    from(far); scene!.requestRender(); moved();
  };

  return {
    engine: 'cesium', symbols: SYMBOLS, deep: true,
    async mount(s) {
      stage = s; theme = s.theme;
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) throw new Error('no WebGL 2');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      await ready(4000);
      canvas = document.createElement('canvas'); canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;touch-action:none';
      const credits = document.createElement('div'); credits.style.cssText = 'position:absolute;right:4px;bottom:2px;font-size:10px;opacity:.8;pointer-events:none';
      s.el.append(canvas, credits);
      CreditDisplay.cesiumCredit = new Credit('CesiumJS', true); // its default is the logo of a service we don't use
      scene = new Scene({ canvas, creditContainer: credits, creditViewport: credits, requestRenderMode: true, maximumRenderTimeChange: Infinity, scene3DOnly: true, orderIndependentTranslucency: false }) as View;
      scene.rethrowRenderErrors = true; scene.pixelRatio = Math.min(2, window.devicePixelRatio || 1);
      const g = scene.globe = new Globe(Ellipsoid.WGS84); g.showGroundAtmosphere = false; g.enableLighting = false; g.depthTestAgainstTerrain = false;
      g.translucency.enabled = true; g.translucency.frontFaceAlpha = GROUND; g.translucency.backFaceAlpha = GROUND;
      scene.fog.enabled = false;
      // Tilting goes down to nearly side on, which shows depth best. Past that Cesium loses its pivot and the marks leave the view.
      // Zooming in can still take the camera below ground.
      const hand = scene.screenSpaceCameraController; hand.enableCollisionDetection = false; hand.maximumTiltAngle = LOWEST;
      hand.inertiaSpin = hand.inertiaTranslate = hand.inertiaZoom = 0; // a quick flick threw everything out of view
      // Right-drag tilts, as in other 3D maps. Cesium's own default for it is zoom, which the wheel and pinch already do.
      hand.tiltEventTypes = [CameraEventType.RIGHT_DRAG, CameraEventType.MIDDLE_DRAG, CameraEventType.PINCH, { eventType: CameraEventType.LEFT_DRAG, modifier: KeyboardEventModifier.CTRL }];
      hand.zoomEventTypes = [CameraEventType.WHEEL, CameraEventType.PINCH];
      canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      earth = scene.primitives.add(new PrimitiveCollection()); walls = scene.primitives.add(new PrimitiveCollection()); lines = scene.primitives.add(new PolylineCollection()); spots = scene.primitives.add(new BillboardCollection({ blendOption: BlendOption.TRANSLUCENT }));
      let down: { x: number; y: number } | null = null;
      const spot = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }; // offsetX is wrong under some page zooms
      const press = (e: PointerEvent) => { down = e.isPrimary && e.button === 0 ? spot(e) : null; };
      const lift = (e: PointerEvent) => {
        const p = spot(e), was = down; down = null; if (!was || Math.hypot(p.x - was.x, p.y - was.y) > 4) return;
        const hit = scene!.pick(p as never, 7, 7); const g = scene!.camera.pickEllipsoid(p as never), q = g && Cartographic.fromCartesian(g);
        const key = typeof hit?.id === 'string' ? hit.id : null, skin = key && drawn.get(key)?.skin, on = skin && meets(skin, p);
        s.onPick(key, on ? on : q ? { lon: CMath.toDegrees(q.longitude), lat: CMath.toDegrees(q.latitude), z: 0 } : undefined);
      };
      const lost = () => { cancelAnimationFrame(frame); s.onProblem('the browser took its WebGL context away'); };
      canvas.addEventListener('pointerdown', press); canvas.addEventListener('pointerup', lift); canvas.addEventListener('webglcontextlost', lost);
      off.push(() => { canvas.removeEventListener('pointerdown', press); canvas.removeEventListener('pointerup', lift); canvas.removeEventListener('webglcontextlost', lost); });
      this.resize(); dress(); aim([-107, 29, -100, 34], 0); paint();
    },
    draw(marks) {
      const c = changes(before, marks), old = before; before = c.next;
      for (const k of c.remove) drop(k);
      for (const m of c.change) { const was = old.get(m.key)!, { spot } = drawn.get(m.key)!; if (spot && was.at === m.at && was.path === m.path) look(m, spot); else { drop(m.key); add(m); } }
      for (const m of c.add) add(m);
      // fit() comes before the first draw and isn't told how deep things go, so it is done again once that is known.
      if (refit && marks.length) { aim(refit.box, refit.padding); refit = null; }
      scene!.requestRender();
    },
    block(b) { block = b; dig(); scene!.requestRender(); },
    locate: (p) => project(Cartesian3.fromDegrees(p.lon, p.lat, p.z)),
    theme(t) { theme = t; dress(); dig(); for (const [k, m] of before) { drop(k); add(m); } },
    fit(box, padding) { refit = before.size ? null : { box, padding }; aim(box, padding); },
    /** The ground seen at points across the view: some of a tilted view is sky. Ground near the horizon is left out, being far from what is looked at. */
    bounds() {
      const c = scene!.camera, w = stage.el.clientWidth, h = stage.el.clientHeight, lon0 = c.positionCartographic.longitude, hits: Array<{ p: Point; far: number }> = [];
      for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) { const p = c.pickEllipsoid({ x: w * i / 8, y: h * j / 8 } as never); if (p) hits.push({ p, far: Cartesian3.distance(p, c.positionWC) }); }
      if (!hits.length) return null;
      const near = Math.min(...hits.map((x) => x.far)), seen = hits.filter((x) => x.far <= near * 8).map((x) => Cartographic.fromCartesian(x.p));
      const lons = seen.map((q) => lon0 + CMath.negativePiToPi(q.longitude - lon0)), lats = seen.map((q) => q.latitude);
      return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)].map(CMath.toDegrees) as Box4;
    },
    screen(k) {
      const d = drawn.get(k); if (!d) return null;
      // The ground is see-through, so a mark past the horizon still shows. Only the far half of the world is out of view.
      if (Cartesian3.dot(d.at, scene!.camera.positionWC) < 0) return null;
      const p = project(d.at); return inside(p) ? p : null;
    },
    resize() {
      const w = stage.el.clientWidth, h = stage.el.clientHeight; if (!w || !h || !scene) return;
      canvas.width = w * scene.pixelRatio; canvas.height = h * scene.pixelRatio; frustum().aspectRatio = w / h; scene.requestRender();
    },
    destroy() { cancelAnimationFrame(frame); for (const f of off) f(); scene?.destroy(); scene = null; stage?.el.replaceChildren(); drawn.clear(); before.clear(); },
  };
};
export default cesium;
