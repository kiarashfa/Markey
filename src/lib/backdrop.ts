/**
 * The page backdrop: one fixed, full-viewport canvas behind the whole site.
 *
 * A row of tall mirror slats, each turning about its own vertical axis. The
 * whole row turns as the page scrolls, with a phase offset from one slat to
 * the next, so a glint sweeps across the row as each slat comes square on to
 * the light. Bar lights stand behind the slats and show through the gaps when
 * a slat turns edge-on.
 *
 * Everything runs in a single requestAnimationFrame loop that stops while the
 * tab is hidden. Under `prefers-reduced-motion` nothing moves: one still frame
 * is drawn, and redrawn only when the size or the theme changes. The slat
 * tones are kept inside the range the page's own surfaces and text colours
 * were checked against, so copy stays readable on top of them.
 */

type RGB = readonly [number, number, number];

/** Smoothed scroll position and the drive values the louvers read. */
interface Scroll {
  /** Smoothed scrollTop in px. */
  y: number;
  /** Signed velocity in px/s, smoothed. */
  v: number;
  /** Scroll energy, 0..1: speed normalised, fast attack and slow decay. */
  e: number;
}

/**
 * Colours and gains for one theme. The slat tones are the site's own slate
 * surfaces (hue 260); the lights and glints are an ice blue with a little
 * warm white. Dark adds light to the page, so it blends additively; light
 * lays translucent colour onto the paper instead, because adding light to a
 * near-white page shows nothing.
 */
interface Palette {
  blend: GlobalCompositeOperation;
  cool: RGB;
  warm: RGB;
  glintCool: RGB;
  glintWarm: RGB;
  barGain: number;
  /** A slat facing the viewer, left to right; and one turned away. */
  front: [RGB, RGB, RGB];
  back: [RGB, RGB];
  glintGain: number;
  glintBack: number;
  edge: RGB;
  edgeBase: number;
  edgeFacing: number;
  /** The page surface, laid over the top and bottom edges and as the vignette. */
  surface: RGB;
  fade: number;
  veilEdge: number;
}

const DARK: Palette = {
  blend: 'lighter',
  cool: [150, 214, 255],
  warm: [255, 196, 140],
  glintCool: [214, 238, 255],
  glintWarm: [255, 196, 140],
  barGain: 0.7,
  front: [
    [24, 27, 32],
    [16, 19, 23],
    [10, 12, 16],
  ],
  back: [
    [10, 12, 16],
    [7, 9, 12],
  ],
  glintGain: 0.14,
  glintBack: 0.35,
  edge: [200, 230, 255],
  edgeBase: 0.04,
  edgeFacing: 0.14,
  surface: [7, 9, 12],
  fade: 0.85,
  veilEdge: 0.4,
};

const LIGHT: Palette = {
  blend: 'source-over',
  cool: [70, 150, 215],
  warm: [225, 150, 80],
  glintCool: [255, 255, 255],
  glintWarm: [255, 244, 230],
  barGain: 0.6,
  front: [
    [247, 249, 251],
    [241, 244, 247],
    [236, 239, 243],
  ],
  back: [
    [236, 239, 243],
    [232, 235, 239],
  ],
  glintGain: 0.85,
  glintBack: 0.4,
  edge: [90, 110, 130],
  edgeBase: 0.05,
  edgeFacing: 0.12,
  surface: [251, 252, 253],
  fade: 0.85,
  veilEdge: 0.4,
};

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const rgba = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

const sprites = new Map<string, HTMLCanvasElement>();

/** A pre-rendered light bar: a gaussian across its width, fading in from the top. */
function barSprite(rgb: RGB): HTMLCanvasElement {
  const key = rgb.join(',');
  const cached = sprites.get(key);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const x = c.getContext('2d');
  if (x) {
    let g = x.createLinearGradient(0, 0, 64, 0);
    for (let t = 0; t <= 1.001; t += 0.05) {
      g.addColorStop(Math.min(1, t), rgba(rgb, Math.exp(-Math.pow((t - 0.5) * 6.5, 2))));
    }
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 256);
    x.globalCompositeOperation = 'destination-in';
    g = x.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.3, 'rgba(0,0,0,1)');
    g.addColorStop(1, 'rgba(0,0,0,1)');
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 256);
  }
  sprites.set(key, c);
  return c;
}

export function mountBackdrop(canvas: HTMLCanvasElement): void {
  const context = canvas.getContext('2d');
  if (!context) return;
  const ctx: CanvasRenderingContext2D = context;

  const root = document.documentElement;
  const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');

  const s: Scroll = { y: window.scrollY, v: 0, e: 0 };
  let rawLast = window.scrollY;
  let warmup = 0;

  let w = 0;
  let h = 0;
  let dpr = 1;
  let slats = 20;
  let bars = 11;
  let palette = pick();

  let raf = 0;
  let running = false;
  let lastFrame = 0;
  let lastDraw = 0;

  /* An explicit choice sets `data-theme`; "system" leaves it off and the OS decides. */
  function pick(): Palette {
    const t = root.dataset.theme;
    if (t === 'light') return LIGHT;
    if (t === 'dark') return DARK;
    return darkQuery.matches ? DARK : LIGHT;
  }

  function fit(): boolean {
    const nw = canvas.clientWidth;
    const nh = canvas.clientHeight;
    const nd = Math.min(window.devicePixelRatio || 1, 1.5);
    if (nw < 1 || nh < 1) return false;
    if (nw === w && nh === h && nd === dpr) return false;
    w = nw;
    h = nh;
    dpr = nd;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const small = w < 640;
    slats = clamp(Math.round(w / (small ? 52 : 62)), 8, 30);
    bars = small ? 6 : 11;
    return true;
  }

  /** Eases the raw scroll position into the smoothed state the louvers read. */
  function readScroll(dt: number): void {
    const raw = window.scrollY;
    const inst = dt > 0 ? (raw - rawLast) / dt : 0;
    rawLast = raw;
    s.v += (inst - s.v) * clamp(dt * 9, 0, 1);
    s.y += (raw - s.y) * clamp(dt * 10, 0, 1);
    const target = clamp(Math.abs(s.v) / 2600, 0, 1);
    s.e += (target - s.e) * clamp(dt * (target > s.e ? 14 : 2.2), 0, 1);
    /* A scroll position restored on load is not a burst. */
    if (warmup < 0.5) {
      warmup += dt;
      s.v = 0;
      s.e = 0;
    }
  }

  function paint(t: number): void {
    if (!w) return;
    const P = palette;
    const cw = w / slats;
    const cool = barSprite(P.cool);
    const warm = barSprite(P.warm);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    /* Bar lights behind the louvers; they only show through the gaps. */
    ctx.globalCompositeOperation = P.blend;
    const glowW = Math.min(38, cw * 0.55);
    for (let i = 0; i < bars; i++) {
      const x = ((i + 0.5) * w) / bars;
      const br = (0.55 + 0.25 * Math.sin(t * 0.8 + i * 1.9) + s.e * 0.5) * P.barGain;
      const spr = i % 5 === 2 ? warm : cool;
      ctx.globalAlpha = clamp(br * 0.3, 0, 1);
      ctx.drawImage(spr, x - glowW, 0, glowW * 2, h);
      ctx.globalAlpha = clamp(br, 0, 1);
      ctx.drawImage(spr, x - 2.2, 0, 4.4, h);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    const base = s.y * 0.0032 + Math.sin(t * 0.3) * 0.05;
    for (let i = 0; i < slats; i++) {
      const th = base + i * 0.2 + Math.sin(t * 0.35 + i * 0.45) * 0.12;
      const c = Math.cos(th);
      const vw = Math.max(0.8, cw * Math.abs(c) * 0.95);
      const x0 = (i + 0.5) * cw - vw / 2;

      /* The slat body: lighter on the side that faces the viewer. */
      const g = ctx.createLinearGradient(x0, 0, x0 + vw, 0);
      if (c > 0) {
        g.addColorStop(0, rgba(P.front[0], 1));
        g.addColorStop(0.5, rgba(P.front[1], 1));
        g.addColorStop(1, rgba(P.front[2], 1));
      } else {
        g.addColorStop(0, rgba(P.back[0], 1));
        g.addColorStop(1, rgba(P.back[1], 1));
      }
      ctx.fillStyle = g;
      ctx.fillRect(x0, 0, vw, h);

      /* The glint: each slat meets the light at its own angle, so a flash sweeps across the row. */
      const alpha = (i / slats - 0.5) * 1.7;
      const sn = Math.sin(th - alpha);
      const gl = Math.exp(-Math.pow(sn / (0.13 + s.e * 0.1), 2)) * (c > 0 ? 1 : P.glintBack);
      if (gl > 0.01) {
        const tint = i % 6 === 3 ? P.glintWarm : P.glintCool;
        const r = ctx.createLinearGradient(x0, 0, x0 + vw, 0);
        r.addColorStop(0, rgba(tint, 0));
        r.addColorStop(0.5, rgba(tint, clamp(gl * P.glintGain, 0, 1)));
        r.addColorStop(1, rgba(tint, 0));
        ctx.globalCompositeOperation = P.blend;
        ctx.fillStyle = r;
        ctx.fillRect(x0, 0, vw, h);
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.fillStyle = rgba(P.edge, P.edgeBase + P.edgeFacing * Math.abs(c));
      ctx.fillRect(x0, 0, 1, h);
    }

    /* The top and bottom fade, so the slats feel hung in space. */
    const fade = ctx.createLinearGradient(0, 0, 0, h);
    fade.addColorStop(0, rgba(P.surface, P.fade));
    fade.addColorStop(0.28, rgba(P.surface, 0));
    fade.addColorStop(0.72, rgba(P.surface, 0));
    fade.addColorStop(1, rgba(P.surface, P.fade));
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, w, h);

    /* The vignette. */
    const rg = ctx.createRadialGradient(
      w / 2,
      h / 2,
      Math.min(w, h) * 0.25,
      w / 2,
      h / 2,
      Math.max(w, h) * 0.78,
    );
    rg.addColorStop(0, rgba(P.surface, 0));
    rg.addColorStop(1, rgba(P.surface, P.veilEdge));
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, w, h);
  }

  function frame(now: number): void {
    raf = requestAnimationFrame(frame);
    const dt = clamp((now - lastFrame) / 1000, 0.001, 0.05);
    lastFrame = now;
    readScroll(dt);
    /* While the page is still the slow idle sway can be drawn at half rate. */
    if (s.e < 0.03 && now - lastDraw < 32) return;
    lastDraw = now;
    paint(now / 1000);
  }

  function start(): void {
    if (running || document.hidden || reducedQuery.matches) return;
    running = true;
    /* Resume from where the page is now, so time away is not read as a burst. */
    rawLast = window.scrollY;
    s.y = rawLast;
    s.v = 0;
    s.e = 0;
    lastFrame = lastDraw = performance.now();
    raf = requestAnimationFrame(frame);
  }

  function stop(): void {
    running = false;
    cancelAnimationFrame(raf);
  }

  /** One motionless frame, for reduced motion and for redraws while stopped. */
  function still(): void {
    paint(0);
  }

  function settle(): void {
    if (reducedQuery.matches || document.hidden) {
      stop();
      if (reducedQuery.matches) still();
    } else {
      start();
    }
  }

  new ResizeObserver(() => {
    /* A resized canvas is blank until painted; paint now rather than next frame. */
    if (fit()) paint(lastFrame / 1000);
  }).observe(canvas);

  new MutationObserver(() => {
    palette = pick();
    if (!running) still();
  }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  darkQuery.addEventListener('change', () => {
    palette = pick();
    if (!running) still();
  });

  document.addEventListener('visibilitychange', settle);
  reducedQuery.addEventListener('change', settle);

  fit();
  settle();
  if (!running) still();
}
