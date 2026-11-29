// Geometry convention: every x/y/w/h is a percentage of its parent
// (blocks -> screen, layers -> block). That is what makes a layout render
// identically at 1280x720, 1920x1080 or 3840x2160, and what makes layers
// follow their block when it is resized.
//
// Fixed-thickness values (border width, corner radius) are in "reference px":
// pixels as they would be on a 1920-wide render of the screen, scaled to the
// actual output width at render time.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Operator =
  | '=='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | 'contains'
  | '!contains'
  | 'empty'
  | '!empty';

export interface Condition {
  left: string; // text with $(conn:var) references
  op: Operator;
  right: string; // literal or $(conn:var)
}

// Everything a feedback rule can change. Each target only uses the keys it understands.
export interface StyleOverride {
  fill?: string;
  textColor?: string;
  borderColor?: string;
  background?: string; // layer background color
  opacity?: number; // 0-100
  visible?: boolean;
  flash?: boolean | FlashSpec; // true (older projects) = blink the whole item
  text?: string;
  // a layer's header (see LayerHeader)
  headerVisible?: boolean;
  headerFill?: string;
  headerTextColor?: string;
  headerText?: string;
}

// What a Flash rule flashes, and how. Each part alternates between its own
// color and `color`; with no color it blinks (disappears). 'all' blinks the
// whole item.
export type FlashPart = 'all' | 'fill' | 'border' | 'text' | 'background' | 'header';

export interface FlashSpec {
  parts: FlashPart[];
  color: string; // '' = blink
  speed: number; // seconds per on/off cycle
}

export interface FeedbackRule {
  id: string;
  match: 'all' | 'any';
  conditions: Condition[];
  set: StyleOverride;
}

interface LayerBase extends Rect {
  id: string;
  name: string;
  opacity: number; // 0-100
  hidden: boolean; // hidden unless a rule sets visible
  rules: FeedbackRule[];
  // Background drawn behind the layer's content, clipped to the corner radius.
  bgColor: string; // '' = none
  bgImage: string; // '' = none; url, /uploads/..., may contain variables
  bgFit: 'contain' | 'cover' | 'fill';
  radius: number; // reference px
  // Border around the layer, drawn inside its edge. Shapes and groups always
  // have these; other layers may not (older projects) and then have none.
  borderWidth?: number; // reference px
  borderColor?: string;
  // 'relative' (default): resizes with its block or group. 'fixed': keeps its
  // size when the parent is resized, held in place by its anchor.
  sizing?: 'relative' | 'fixed';
  anchorX?: Anchor; // 0 left, 0.5 center, 1 right
  anchorY?: Anchor; // 0 top, 0.5 middle, 1 bottom
  fixed?: FixedState; // bookkeeping for fixed layers (see lib/fixed.ts)
  header?: LayerHeader;
}

export type Anchor = 0 | 0.5 | 1;

export interface FixedState {
  w: number; // layer size in screen %
  h: number;
  cw: number; // parent size in screen % when last synced
  ch: number;
  c: string; // parent id (block or group)
}

// Text and how it's set: shared by text layers and layer headers.
export interface TextStyle {
  text: string;
  font: string; // '' = project default
  sizeMode: 'fit' | 'fixed';
  fontSize: number; // fixed: % of layer height; fit: maximum % of layer height
  weight: number;
  italic: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
  valign: 'top' | 'middle' | 'bottom';
  wrap: boolean;
  padding: number; // % of layer height
  lineHeight: number; // multiple of the font size
  paraSpacing: number; // extra space between paragraphs (blank line in the text), in em
}

export interface TextLayer extends LayerBase, TextStyle {
  type: 'text';
}

// An optional strip along one side of a layer, with its own fill and text.
// The layer's own content fills the rest.
export interface LayerHeader extends TextStyle {
  enabled: boolean; // off keeps the settings for later
  side: 'top' | 'bottom' | 'left' | 'right';
  size: number; // % of the layer's height (top/bottom) or width (left/right)
  fill: string;
}

export type ShapeKind = 'rect' | 'ellipse' | 'triangle' | 'diamond' | 'pentagon' | 'hexagon' | 'octagon' | 'star' | 'arrow';

export interface ShapeLayer extends LayerBase {
  type: 'shape';
  kind?: ShapeKind; // missing = 'rect' (older projects)
  pointing?: 'up' | 'right' | 'down' | 'left'; // triangle and arrow; missing = 'up' / 'right'
  fill: string;
  borderWidth: number; // reference px
  borderColor: string;
}

export interface ImageLayer extends LayerBase {
  type: 'image';
  src: string; // url, /uploads/..., may contain variables
  fit: 'contain' | 'cover' | 'fill';
  /** Add the layer's on-screen size in device pixels to the address (?w=…&h=…), updated when it changes:
   *  for live pictures that lay themselves out for any shape (e.g. VizionCUE's countdown). */
  sizeToLayer?: boolean;
}

export interface BarThreshold {
  at: string; // number, % or time (e.g. "0:30"), depending on the bar
  color: string;
}

export interface BarLayer extends LayerBase {
  type: 'bar';
  // 'value': a number between min and max. 'remaining' / 'elapsed': a time,
  // shown as progress through `duration` (a countdown fills as it runs down).
  source: 'value' | 'remaining' | 'elapsed';
  value: string; // usually a variable
  min: number;
  max: number;
  duration: string; // time or variable, for time sources
  timeUnit: 's' | 'ms'; // what plain numbers mean for time sources
  smooth: boolean; // animate between once-a-second time updates
  reverse: boolean; // empty instead of fill
  direction: 'right' | 'left' | 'up' | 'down';
  fill: string;
  track: string;
  // Fill color changes as the bar reaches each point; the furthest one reached wins.
  thresholdMode: 'absolute' | 'percent';
  thresholds: BarThreshold[];
  // 'meter': an audio-style meter of lit segments, each colored by the
  // threshold zone it sits in. Missing = 'solid' (older projects).
  look?: 'solid' | 'meter';
  segments?: number; // meter: how many segments
  segmentGap?: number; // meter: gap between segments, % of each step
  // Scale marks beside the bar, comma separated, in the same units as the
  // thresholds (e.g. "-60, -40, -20, -6, 0"). Shown as typed.
  markers?: string;
  markerColor?: string;
}

// A layer that holds other layers: a "block within a block". Children are
// positioned in % of the group, so they follow it when it's moved or resized.
export interface GroupLayer extends LayerBase {
  type: 'group';
  layers: Layer[]; // paint order: last is on top
  clip: boolean;
  borderWidth: number; // reference px
  borderColor: string;
}

export type Layer = TextLayer | ShapeLayer | ImageLayer | BarLayer | GroupLayer;
export type LayerType = Layer['type'];

export interface PressAction {
  connection: number;
  location: string; // "page/row/column"
}

export interface Block extends Rect {
  id: string;
  name: string;
  fill: string;
  borderColor: string;
  borderWidth: number;
  radius: number;
  opacity: number;
  hidden: boolean;
  clip: boolean;
  rules: FeedbackRule[];
  layers: Layer[]; // paint order: last is on top
  press?: PressAction;
  // Clicking the block on a display switches that display to another screen:
  // a screen id, GO_BACK (the screen it came from) or GO_HOME (the screen the
  // display started on). Can be combined with a Companion button press.
  goTo?: string;
}

export const GO_BACK = '@back';
export const GO_HOME = '@home';

export interface Screen {
  id: string;
  name: string;
  aspectW: number;
  aspectH: number;
  background: string;
  backgroundImage: string;
  backgroundFit: 'contain' | 'cover' | 'fill';
  rules: FeedbackRule[];
  blocks: Block[]; // paint order: last is on top
  outputPort?: number; // serve this screen alone at http://host:<port>/ (0/unset = off)
  pxWidth?: number; // design width in px (height follows the aspect); unset = 1920
}

// A saved group of one or more blocks. Geometry is kept exactly as it was on
// the source screen together with that screen's aspect, so inserting into a
// screen with a different ratio can keep the blocks' real proportions.
export interface Template {
  id: string;
  name: string;
  sourceAspect: number;
  sourcePxWidth?: number; // unset = 1920
  blocks: Block[];
  createdAt: string;
}

export interface Connection {
  id: string;
  label: string;
  url: string;
}

export interface Settings {
  refreshMs: number;
  font: string;
  transitionMs: number;
  snap: boolean;
  grid: number; // % step, 0 = off
  units: '%' | 'px'; // how positions and sizes are shown and typed in the editor
  gridPx: number; // grid step in px mode, 0 = whole pixels only
}

export interface Project {
  version: 1;
  connections: Connection[]; // index 0 is the default; [n]$(...) picks another
  screens: Screen[];
  templates: Template[];
  settings: Settings;
}

export type Values = Record<string, string | null>;
