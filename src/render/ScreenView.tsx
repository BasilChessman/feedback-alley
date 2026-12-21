import type React from 'react';
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { BarLayer, Block, FlashSpec, GroupLayer, ImageLayer, Layer, Screen, Settings, ShapeLayer, TextLayer, TextStyle, Values } from '../types';
import { applyRules } from '../lib/rules';
import { flashAnim, liveFlash, flashSvg, flashTextCls, flashVars } from '../lib/flash';
import { shapePoints } from '../lib/shapes';
import { screenPx } from '../lib/pixels';
import { headerRects, supportsHeader } from '../lib/header';
import { barMarkers, readBar, thresholdColor, zoneColor, type BarReading } from '../lib/bar';
import { METER_DEFAULTS } from '../lib/defaults';
import { isMjpeg, playMjpeg } from '../lib/mjpeg';
import { renderMarkdown, resolveText, toCssColor } from '../lib/variables';


interface RenderCtx {
  scale: number; // output px per reference px
  values: Values;
  settings: Settings;
  editing: boolean;
  onPress?: (block: Block) => void;
}
const Ctx = createContext<RenderCtx | null>(null);
const useRender = () => useContext(Ctx)!;

const color = (raw: string, values: Values, fallback = 'transparent') => toCssColor(resolveText(raw, values), fallback);
const pct = (r: { x: number; y: number; w: number; h: number }): CSSProperties => ({
  position: 'absolute', left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%`,
});

// Fits an aspect-ratio box inside its parent and reports the resulting pixel width.
export function FitStage({ aspect, inset = 0, children }: { aspect: number; inset?: number; children: (width: number, height: number) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const availW = Math.max(0, box.w - inset * 2);
  const availH = Math.max(0, box.h - inset * 2);
  const width = Math.floor(Math.min(availW, availH * aspect));
  const height = Math.floor(width / aspect);
  return (
    <div ref={ref} className="fit-stage">
      {width > 0 && (
        <div style={{ position: 'relative', width, height }}>{children(width, height)}</div>
      )}
    </div>
  );
}

export function ScreenView({ screen, width, values, settings, editing = false, onPress }: {
  screen: Screen; width: number; values: Values; settings: Settings; editing?: boolean; onPress?: (b: Block) => void;
}) {
  const height = (width * screen.aspectH) / screen.aspectW;
  const o = applyRules(screen.rules, values);
  const bgImage = resolveText(screen.backgroundImage, values);
  const t = settings.transitionMs;
  return (
    <Ctx.Provider value={{ scale: width / screenPx(screen).w, values, settings, editing, onPress }}>
      <div
        className="screen"
        style={{
          width, height, background: color(o.fill ?? screen.background, values, '#000'),
          fontFamily: settings.font, transition: t ? `background-color ${t}ms` : undefined,
        }}
      >
        {bgImage && <img className="screen-bg" src={bgImage} alt="" style={{ objectFit: screen.backgroundFit }} />}
        {screen.blocks.map((b) => <BlockView key={b.id} block={b} />)}
      </div>
    </Ctx.Provider>
  );
}

function BlockView({ block }: { block: Block }) {
  const { scale, values, settings, editing, onPress } = useRender();
  const [pressed, setPressed] = useState(false);
  const o = applyRules(block.rules, values);
  // "hidden" means hidden unless a rule shows it; the editor still draws it faintly.
  const ruleHidden = !(o.visible ?? !block.hidden);
  if (ruleHidden && !editing) return null;
  const t = settings.transitionMs;
  const opacity = (o.opacity ?? block.opacity) / 100;
  const clickable = !editing && (!!block.press?.location || !!block.goTo) && !!onPress;
  const f = liveFlash(o.flash, values);
  return (
    <div
      className={`block${flashTextCls(f)}${clickable ? ' clickable' : ''}${pressed ? ' pressed' : ''}`}
      style={{
        ...pct(block),
        background: color(o.fill ?? block.fill, values),
        border: block.borderWidth > 0 ? `${block.borderWidth * scale}px solid ${color(o.borderColor ?? block.borderColor, values)}` : undefined,
        borderRadius: block.radius * scale,
        overflow: block.clip ? 'hidden' : 'visible',
        opacity: ruleHidden ? 0.2 : opacity,
        transition: t ? `background-color ${t}ms, border-color ${t}ms, opacity ${t}ms` : undefined,
        ...flashVars(f),
        ...flashAnim(f, ['all', 'fill', 'border']),
      }}
      onPointerDown={clickable ? (e) => { if (e.button === 0) { setPressed(true); onPress!(block); } } : undefined}
      onPointerUp={clickable ? () => setPressed(false) : undefined}
      onPointerLeave={clickable ? () => setPressed(false) : undefined}
    >
      {block.layers.map((l) => <LayerView key={l.id} layer={l} />)}
    </div>
  );
}

const BG_SIZE = { contain: 'contain', cover: 'cover', fill: '100% 100%' } as const;

// Every layer is a positioned wrapper (opacity, flash, background, rounded
// corners) holding its type-specific content, which fills the wrapper.
export function LayerView({ layer }: { layer: Layer }) {
  const { values, editing, scale, settings } = useRender();
  const o = applyRules(layer.rules, values);
  const hidden = !(o.visible ?? !layer.hidden);
  if (hidden && !editing) return null;
  const bgImage = resolveText(layer.bgImage, values).trim();
  const t = settings.transitionMs;
  const f = liveFlash(o.flash, values);
  const wrapper: CSSProperties = {
    ...pct(layer),
    opacity: hidden ? 0.15 : (o.opacity ?? layer.opacity) / 100,
    backgroundColor: color(o.background ?? layer.bgColor, values),
    backgroundImage: bgImage ? `url("${bgImage.replace(/"/g, '%22')}")` : undefined,
    backgroundSize: bgImage ? BG_SIZE[layer.bgFit] : undefined,
    backgroundPosition: 'center',
    backgroundRepeat: 'no-repeat',
    borderRadius: layer.radius * scale,
    overflow: layer.radius > 0 || (layer.type === 'group' && layer.clip) ? 'hidden' : undefined,
    transition: t ? `background-color ${t}ms` : undefined,
    ...flashVars(f),
    ...flashAnim(f, ['all', 'background']),
  };
  const props = { o, f, style: {}, cls: 'layer-content' };
  // shapes and groups draw their own border; every other layer gets one over its edge
  const bw = layer.type === 'shape' || layer.type === 'group' ? 0 : layer.borderWidth ?? 0;
  const border = bw > 0 && (
    <div
      className="layer-content layer-border"
      style={{
        border: `${bw * scale}px solid ${color(o.borderColor ?? layer.borderColor ?? '#ffffff', values)}`,
        borderRadius: layer.radius * scale,
        transition: t ? `border-color ${t}ms` : undefined,
        ...flashAnim(f, ['border']),
      }}
    />
  );
  const content = (
    <>
      {layer.type === 'text' && <TextLayerView layer={layer} {...props} />}
      {layer.type === 'shape' && <ShapeLayerView layer={layer} {...props} />}
      {layer.type === 'image' && <ImageLayerView layer={layer} {...props} />}
      {layer.type === 'bar' && <BarLayerView layer={layer} {...props} />}
      {layer.type === 'group' && <GroupLayerView layer={layer} {...props} />}
    </>
  );
  // a rule can show a header that's switched off, or hide one that's on
  const header = supportsHeader(layer) && layer.header && (o.headerVisible ?? layer.header.enabled) ? layer.header : null;
  if (!header) {
    return <div className="layer" style={wrapper}>{content}{border}</div>;
  }
  // header strip on one side; the layer's own content fills the rest
  const r = headerRects(header);
  return (
    <div className="layer" style={wrapper}>
      <div className="layer-part" style={{ ...pct(r.content), containerType: 'size' }}>{content}</div>
      <div
        className="layer-part layer-header"
        style={{ ...pct(r.header), backgroundColor: color(o.headerFill ?? header.fill, values), transition: t ? `background-color ${t}ms` : undefined, ...flashAnim(f, ['header']) }}
      >
        <TextView t={header} text={o.headerText} textColor={o.headerTextColor} cls="layer-content" />
      </div>
      {border}
    </div>
  );
}

type LayerProps<L> = { layer: L; o: ReturnType<typeof applyRules>; f: FlashSpec | null; style: CSSProperties; cls: string };

function TextLayerView({ layer, o, f, style, cls }: LayerProps<TextLayer>) {
  return <TextView t={layer} text={o.text} textColor={o.textColor} style={style} cls={cls + flashTextCls(f)} />;
}

// Text with its settings: a text layer's content, or a layer's header.
// `text` and `textColor` are feedback-rule overrides.
function TextView({ t: layer, text, textColor, style, cls }: { t: TextStyle; text?: string; textColor?: string; style?: CSSProperties; cls: string }) {
  const { values, settings } = useRender();
  const html = renderMarkdown(resolveText(text ?? layer.text, values, { forMarkdown: true }));
  const t = settings.transitionMs;
  const textStyle: CSSProperties = {
    color: color(textColor ?? layer.color, values, '#fff'),
    fontFamily: layer.font || undefined,
    fontWeight: layer.weight,
    fontStyle: layer.italic ? 'italic' : undefined,
    textAlign: layer.align,
    whiteSpace: layer.wrap ? 'normal' : 'nowrap',
    lineHeight: layer.lineHeight,
    ['--para' as string]: `${layer.paraSpacing}em`,
    transition: t ? `color ${t}ms` : undefined,
  };
  return (
    <div className={`${cls} text-layer valign-${layer.valign}`} style={{ ...style, containerType: 'size' }}>
      {layer.sizeMode === 'fit' ? (
        <FitText html={html} maxPct={layer.fontSize} padding={layer.padding} style={textStyle} deps={[layer.font, layer.weight, layer.wrap, layer.italic, layer.lineHeight, layer.paraSpacing, settings.font]} />
      ) : (
        <div
          className="text-inner"
          style={{ ...textStyle, fontSize: `${layer.fontSize}cqh`, padding: `${layer.padding}cqh` }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )}
    </div>
  );
}

// Largest font size (up to maxPct of the box height) at which the text fits the box.
function FitText({ html, maxPct, padding, style, deps }: { html: string; maxPct: number; padding: number; style: CSSProperties; deps: unknown[] }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = outer.current!;
    const el = inner.current!;
    const fit = () => {
      const H = box.clientHeight;
      const pad = (H * padding) / 100;
      const w = box.clientWidth - pad * 2;
      const h = H - pad * 2;
      if (w <= 0 || h <= 0) return;
      // Padding goes on the outer box, so the text is measured against the
      // space inside it. (Measured with its own padding, text that runs into
      // the right-hand padding doesn't count as overflowing.)
      box.style.padding = `${pad}px`;
      const fits = (size: number) => {
        el.style.fontSize = `${size}px`;
        return el.scrollWidth <= el.clientWidth + 0.5 && el.offsetHeight <= h + 0.5;
      };
      let lo = 1;
      let hi = Math.max(1, (H * maxPct) / 100);
      if (fits(hi)) return;
      for (let i = 0; i < 14 && hi - lo > 0.25; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) lo = mid;
        else hi = mid;
      }
      el.style.fontSize = `${lo}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    document.fonts?.ready.then(fit);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, maxPct, padding, ...deps]);
  return (
    <div ref={outer} className="fit-outer">
      <div ref={inner} className="text-inner" style={style} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}

// Children are laid out in % of the group, exactly like layers in a block.
function GroupLayerView({ layer, o, f, cls }: LayerProps<GroupLayer>) {
  const { values, scale, settings } = useRender();
  const t = settings.transitionMs;
  return (
    <div className={cls + flashTextCls(f)}>
      {layer.layers.map((l) => <LayerView key={l.id} layer={l} />)}
      {layer.borderWidth > 0 && (
        <div
          className="layer-content group-border"
          style={{
            border: `${layer.borderWidth * scale}px solid ${color(o.borderColor ?? layer.borderColor, values)}`,
            borderRadius: layer.radius * scale,
            transition: t ? `border-color ${t}ms` : undefined,
            ...flashAnim(f, ['border']),
          }}
        />
      )}
    </div>
  );
}

function ShapeLayerView({ layer, o, f, style, cls }: LayerProps<ShapeLayer>) {
  const { values, scale, settings } = useRender();
  const clipId = useId();
  const t = settings.transitionMs;
  const fill = color(o.fill ?? layer.fill, values);
  const stroke = color(o.borderColor ?? layer.borderColor, values);
  const points = shapePoints(layer);
  if (points) {
    // Stretched to the layer; the border is drawn at twice its width and
    // clipped to the shape, so it sits inside the edge like a CSS border.
    return (
      <svg className={cls} style={style} viewBox="0 0 100 100" preserveAspectRatio="none">
        <polygon
          points={points}
          style={{ fill, transition: t ? `fill ${t}ms` : undefined, ...flashSvg(f, 'fill') }}
        />
        {layer.borderWidth > 0 && (
          <>
            <clipPath id={clipId}><polygon points={points} /></clipPath>
            <polygon
              points={points}
              clipPath={`url(#${CSS.escape(clipId)})`}
              vectorEffect="non-scaling-stroke"
              style={{
                fill: 'none', stroke, strokeWidth: layer.borderWidth * scale * 2, strokeLinejoin: 'miter',
                transition: t ? `stroke ${t}ms` : undefined, ...flashSvg(f, 'border'),
              }}
            />
          </>
        )}
      </svg>
    );
  }
  return (
    <div
      className={cls}
      style={{
        ...style,
        background: fill,
        borderRadius: layer.kind === 'ellipse' ? '50%' : layer.radius * scale,
        border: layer.borderWidth > 0 ? `${layer.borderWidth * scale}px solid ${stroke}` : undefined,
        transition: t ? `background-color ${t}ms, border-color ${t}ms` : undefined,
        ...flashAnim(f, ['fill', 'border']),
      }}
    />
  );
}

function ImageLayerView({ layer, style, cls }: LayerProps<ImageLayer>) {
  const { values, scale, editing } = useRender();
  const raw = resolveText(layer.src, values).trim();
  const ref = useRef<HTMLElement>(null);
  const [, refresh] = useState(0);
  const stream = isMjpeg(raw) && !plainImg.has(raw);
  const size = useDevicePixelSize(ref, !!layer.sizeToLayer && !!raw, stream ? 'canvas' : 'img');
  if (!raw) return editing && !layer.bgColor && !layer.bgImage ? <div className={`${cls} image-empty`} style={style}>Image</div> : null;
  // Sized pictures wait for the first measurement, so the source isn't asked for a wrong size first.
  const src = layer.sizeToLayer ? (size ? withSize(raw, size) : undefined) : raw;
  // Decided from the address itself (not the sized one), so the element stays the same while it's measured.
  if (stream) {
    return (
      <MjpegCanvas
        src={src}
        canvasRef={ref as React.RefObject<HTMLCanvasElement | null>}
        onUnsupported={() => { plainImg.add(raw); refresh((n) => n + 1); }}
        className={cls}
        style={{ ...style, objectFit: layer.fit, borderRadius: layer.radius * scale }}
      />
    );
  }
  return (
    <img
      ref={ref as React.RefObject<HTMLImageElement | null>}
      className={cls}
      src={src}
      alt=""
      draggable={false}
      style={{ ...style, objectFit: layer.fit, borderRadius: layer.radius * scale }}
    />
  );
}

/** Streams that couldn't be read directly (shown with a plain <img> instead). */
const plainImg = new Set<string>();

/** A live motion-JPEG picture drawn on a canvas (flat memory in every browser; see lib/mjpeg). */
function MjpegCanvas({ src, canvasRef, onUnsupported, className, style }: {
  src: string | undefined; canvasRef: React.RefObject<HTMLCanvasElement | null>; onUnsupported: () => void;
  className: string; style: CSSProperties;
}) {
  const fallback = useRef(onUnsupported);
  fallback.current = onUnsupported;
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !src) return; // a sized picture waits for its first measurement
    return playMjpeg(src, canvas, () => fallback.current());
  }, [src, canvasRef]);
  return <canvas ref={canvasRef} className={className} style={style} />;
}

/** The element's size in device pixels (Retina-sharp, at most 2×), settled: it only changes once resizing has
 *  paused, so a live picture isn't re-requested on every frame of a drag or a window resize. */
function useDevicePixelSize(ref: React.RefObject<HTMLElement | null>, on: boolean, element: string) {
  const [size, setSize] = useState<{ w: number; h: number; scale: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = (first: boolean) => {
      const r = el.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      // Rounded to 4 px so sub-pixel jitter doesn't count as a new size.
      const w = Math.max(4, Math.round((r.width * dpr) / 4) * 4), h = Math.max(4, Math.round((r.height * dpr) / 4) * 4);
      const scale = Math.round(dpr * 100) / 100;
      const apply = () => setSize((s) => (s && s.w === w && s.h === h && s.scale === scale ? s : { w, h, scale }));
      clearTimeout(timer);
      if (first) apply(); else timer = setTimeout(apply, 400);
    };
    measure(true);
    const ro = new ResizeObserver(() => measure(false));
    ro.observe(el);
    return () => { ro.disconnect(); clearTimeout(timer); };
  }, [ref, on, element]); // `element`: re-attach when the layer switches between <canvas> and <img>
  return on ? size : null;
}

/** The address with w, h (device pixels) and scale (pixels per CSS pixel) set, replacing any already there. The
 *  source lays the picture out at w / scale × h / scale, so it matches a window of the layer's on-screen size. */
function withSize(src: string, { w, h, scale }: { w: number; h: number; scale: number }) {
  try {
    const u = new URL(src, window.location.href);
    u.searchParams.set('w', String(w));
    u.searchParams.set('h', String(h));
    u.searchParams.set('scale', String(scale));
    return u.toString();
  } catch {
    return src;
  }
}

function BarLayerView({ layer, o, f, style, cls }: LayerProps<BarLayer>) {
  const { values, scale, settings } = useRender();
  const timed = layer.source !== 'value';
  const live = readBar(layer, values);
  const smooth = timed && layer.smooth;
  const time = useSmoothTime(smooth ? live.time : undefined, layer.source === 'remaining' ? -1 : 1, settings.refreshMs);
  const reading = smooth && time !== undefined ? readBar(layer, values, time) : live;
  const frac = isNaN(reading.progress) ? 0 : reading.progress;
  const p = (layer.reverse ? 1 - frac : frac) * 100;
  const fillPos: CSSProperties =
    layer.direction === 'right' ? { left: 0, top: 0, bottom: 0, width: `${p}%` }
    : layer.direction === 'left' ? { right: 0, top: 0, bottom: 0, width: `${p}%` }
    : layer.direction === 'up' ? { left: 0, right: 0, bottom: 0, height: `${p}%` }
    : { left: 0, right: 0, top: 0, height: `${p}%` };
  const t = settings.transitionMs;
  // smooth bars move every frame, so only the color fades
  const anim = t && !smooth ? `${Math.min(t * 2, 400)}ms linear` : undefined;
  if (layer.look === 'meter' || layer.markers?.trim()) {
    return <MeterView layer={layer} reading={reading} frac={frac} o={o} f={f} style={style} cls={cls} anim={anim} />;
  }
  const fill = o.fill ?? thresholdColor(layer, reading) ?? layer.fill;
  return (
    <div className={cls} style={{ ...style, background: color(layer.track, values), borderRadius: layer.radius * scale, overflow: 'hidden' }}>
      <div
        style={{
          position: 'absolute', ...fillPos, background: color(fill, values),
          transition: [anim && `width ${anim}, height ${anim}`, t && `background-color ${t}ms`].filter(Boolean).join(', ') || undefined,
          ...flashAnim(f, ['fill']),
        }}
      />
    </div>
  );
}

// % of the layer given to the scale: below a horizontal bar, left of a vertical one
const MARKER_STRIP = { horizontal: 32, vertical: 45 };

// A bar with a scale beside it (markers), drawn either solid or as an audio
// meter of lit segments. The scale sits below a horizontal bar and to the left
// of a vertical one.
function MeterView({ layer, reading, frac, o, f, style, cls, anim }: {
  layer: BarLayer; reading: BarReading; frac: number; o: ReturnType<typeof applyRules>; f: FlashSpec | null;
  style: CSSProperties; cls: string; anim?: string;
}) {
  const { values, scale, settings } = useRender();
  const t = settings.transitionMs;
  const vertical = layer.direction === 'up' || layer.direction === 'down';
  const markers = barMarkers(layer, reading.duration);
  const strip = markers.length ? MARKER_STRIP[vertical ? 'vertical' : 'horizontal'] : 0;
  // where the bar itself goes, leaving room for the scale
  const barRect = vertical ? { x: strip, y: 0, w: 100 - strip, h: 100 } : { x: 0, y: 0, w: 100, h: 100 - strip };
  // 0..1 along the bar (before reversing) -> 0..1 from the left / top edge
  const edge = (p: number) => {
    const q = layer.reverse ? 1 - p : p;
    return layer.direction === 'right' || layer.direction === 'down' ? q : 1 - q;
  };
  const along = (c: number, size: number): CSSProperties =>
    vertical ? { left: 0, right: 0, top: `${c * 100}%`, height: `${size * 100}%` } : { top: 0, bottom: 0, left: `${c * 100}%`, width: `${size * 100}%` };
  const radius = layer.radius * scale;

  let bar: ReactNode;
  if (layer.look === 'meter') {
    const n = Math.max(1, Math.min(200, Math.round(layer.segments ?? METER_DEFAULTS.segments)));
    const gap = Math.max(0, Math.min(90, layer.segmentGap ?? METER_DEFAULTS.segmentGap)) / 100;
    const track = color(layer.track, values);
    bar = Array.from({ length: n }, (_, i) => {
      // segment i covers [i/n, (i+1)/n] of the bar; it lights once the level gets
      // into it, or in reverse goes out once the level has passed it
      const on = !isNaN(reading.progress) && (layer.reverse ? frac < (i + 1) / n - 1e-9 : frac > i / n + 1e-9);
      const zone = o.fill ?? zoneColor(layer, i / n, reading.duration) ?? layer.fill;
      const a = edge(i / n);
      const b = edge((i + 1) / n);
      const step = 1 / n;
      return (
        <div
          key={i}
          style={{
            position: 'absolute', ...along(Math.min(a, b) + (step * gap) / 2, step * (1 - gap)),
            background: on ? color(zone, values) : track, borderRadius: radius,
            transition: t ? `background-color ${Math.min(t, 80)}ms` : undefined,
          }}
        />
      );
    });
  } else {
    const p = (layer.reverse ? 1 - frac : frac) * 100;
    const fillPos: CSSProperties =
      layer.direction === 'right' ? { left: 0, top: 0, bottom: 0, width: `${p}%` }
      : layer.direction === 'left' ? { right: 0, top: 0, bottom: 0, width: `${p}%` }
      : layer.direction === 'up' ? { left: 0, right: 0, bottom: 0, height: `${p}%` }
      : { left: 0, right: 0, top: 0, height: `${p}%` };
    const fill = o.fill ?? thresholdColor(layer, reading) ?? layer.fill;
    bar = (
      <div style={{ position: 'absolute', inset: 0, background: color(layer.track, values), borderRadius: radius, overflow: 'hidden' }}>
        <div
          style={{
            position: 'absolute', ...fillPos, background: color(fill, values),
            transition: [anim && `width ${anim}, height ${anim}`, t && `background-color ${t}ms`].filter(Boolean).join(', ') || undefined,
          }}
        />
      </div>
    );
  }

  const markerColor = color(layer.markerColor ?? METER_DEFAULTS.markerColor, values, '#fff');
  // labels scale with the room the scale has, and stay inside it at the ends
  const font = vertical ? `min(${strip * 0.3}cqw, 6cqh)` : `min(${strip * 0.5}cqh, 3cqw)`;
  // labels center on their mark, except ones at the very ends, which stay inside
  const shift = (c: number) => (c < 0.02 ? 0 : c > 0.98 ? 100 : 50);
  return (
    <div className={cls} style={{ ...style, containerType: 'size' }}>
      <div style={{ position: 'absolute', ...pctRect(barRect), ...flashAnim(f, ['fill']) }}>{bar}</div>
      {markers.length > 0 && (
        <div style={{ position: 'absolute', ...pctRect(vertical ? { x: 0, y: 0, w: strip, h: 100 } : { x: 0, y: 100 - strip, w: 100, h: strip }), color: markerColor }}>
          {markers.map((m, i) => {
            const c = edge(m.at);
            return (
              <div key={i}>
                <div
                  style={vertical
                    ? { position: 'absolute', right: 0, width: '22%', top: `${c * 100}%`, height: Math.max(1, scale * 2), transform: `translateY(-${c * 100}%)`, background: markerColor }
                    : { position: 'absolute', top: 0, height: '25%', left: `${c * 100}%`, width: Math.max(1, scale * 2), transform: `translateX(-${c * 100}%)`, background: markerColor }}
                />
                <span
                  className="bar-marker"
                  style={vertical
                    ? { right: '30%', top: `${c * 100}%`, transform: `translateY(-${shift(c)}%)`, fontSize: font }
                    : { bottom: 0, left: `${c * 100}%`, transform: `translateX(-${shift(c)}%)`, fontSize: font }}
                >
                  {m.label}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const pctRect = (r: { x: number; y: number; w: number; h: number }): CSSProperties => ({
  left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%`,
});

// Time variables usually change once a second (or once per poll). Between
// updates, keep the time moving at real speed so the bar glides instead of
// stepping, but never more than one update interval ahead.
// - Updates arrive with uneven delays (app -> Companion -> poll), so each one
//   is a little early or late. Rather than jump to it, ease the difference
//   out over a moment, and never move the bar backwards while it's running.
//   A big difference (a seek, a new clip) still jumps.
// - Only glide once the time has been seen running in the expected direction,
//   so a cued or paused clip shows its real value. If updates stop for a while
//   (paused mid-clip), settle back to the last real value.
const EASE_S = 0.5; // how long a small timing error takes to fade (time constant)

interface SmoothState {
  time: number; // last value received
  at: number; // when it arrived (performance.now)
  running: boolean;
  offset: number; // shown minus real when it arrived, eased out to 0
  shown: number; // last time shown, so a running bar never steps back
}

function smoothAt(s: SmoothState, now: number, dir: 1 | -1, cap: number): number {
  const idle = (now - s.at) / 1000;
  if (!s.running || idle >= cap * 2) return s.time;
  return s.time + dir * Math.min(idle, cap) + s.offset * Math.exp(-idle / EASE_S);
}

function useSmoothTime(time: number | undefined, dir: 1 | -1, refreshMs: number) {
  const st = useRef<SmoothState>({ time: NaN, at: 0, running: false, offset: 0, shown: NaN });
  const [, tick] = useState(0);
  const now = performance.now();
  const cap = Math.max(1, refreshMs / 1000);
  const s = st.current;
  if (time !== undefined && time !== s.time) {
    const prev = s.time;
    const wasShowing = s.running && (now - s.at) / 1000 < cap * 2;
    const before = wasShowing ? smoothAt(s, now, dir, cap) : NaN;
    const running = !isNaN(prev) && (time - prev) * dir > 0;
    const offset = running && Math.abs(before - time) < cap ? before - time : 0;
    st.current = { time, at: now, running, offset, shown: offset ? s.shown : NaN };
  }
  const cur = st.current;
  let shown = smoothAt(cur, now, dir, cap);
  const gliding = cur.running && (now - cur.at) / 1000 < cap * 2;
  if (gliding && !isNaN(cur.shown)) shown = dir < 0 ? Math.min(shown, cur.shown) : Math.max(shown, cur.shown);
  cur.shown = gliding ? shown : NaN;

  useEffect(() => {
    if (time === undefined || isNaN(time) || !st.current.running) return;
    let raf = 0;
    const loop = () => {
      tick((n) => n + 1);
      if ((performance.now() - st.current.at) / 1000 < cap) raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    // no update for a while: re-render so the bar settles on the real value
    const settle = setTimeout(() => tick((n) => n + 1), cap * 2000 + 50);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(settle);
    };
  }, [time, cap]);

  return time === undefined || isNaN(time) ? time : shown;
}
