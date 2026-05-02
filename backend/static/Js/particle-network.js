/**
 * particle-network.js — Kore_data-ex  MINORITY REPORT  v10.0
 * ─────────────────────────────────────────────────────────────
 * Holographic cyan/blue particle network.
 * Ultra-subtle — exists as a texture, not a distraction.
 *
 * DARK MODE  → cyan/blue holo dots, soft glow, thin lines
 * LIGHT MODE → same palette, slightly reduced intensity
 */

(function () {
  'use strict';

  const THEMES = {
    dark: {
      colors: [
        '#00d4ff', '#00aacc', '#0088bb', '#00ffcc',
        '#00ff88', '#00ccff', '#0066aa', '#00eeff',
        '#33ddff', '#00bbee', '#0077cc', '#44eeff',
      ],
      count:        70,
      dotRadius:    0.9,
      dotOpacity:   0.55,
      glowRadius:   3.0,
      glowAlpha:    0.45,
      linkDist:     130,
      linkOpacity:  0.12,
      linkWidth:    0.6,
      pulseAlpha:   0.08,
      pulseMaxR:    4.0,
      speedMult:    0.45,
    },
    light: {
      colors: [
        '#0099cc', '#007aaa', '#005588', '#00cc99',
        '#00aa66', '#0099bb', '#004488', '#00ccee',
        '#22aadd', '#0088bb', '#0055aa', '#33ccee',
      ],
      count:        55,
      dotRadius:    0.85,
      dotOpacity:   0.45,
      glowRadius:   2.0,
      glowAlpha:    0.30,
      linkDist:     115,
      linkOpacity:  0.06,
      linkWidth:    0.4,
      pulseAlpha:   0.00,
      pulseMaxR:    3.0,
      speedMult:    0.35,
    },
  };

  const BASE = {
    wobbleAmp:      0.10,
    lerpSpeed:      0.045,
    colorCycleBase: 0.0009,
  };

  const D = THEMES.dark;
  const lv = {
    dotRadius:   D.dotRadius,
    dotOpacity:  D.dotOpacity,
    glowRadius:  D.glowRadius,
    glowAlpha:   D.glowAlpha,
    linkDist:    D.linkDist,
    linkOpacity: D.linkOpacity,
    linkWidth:   D.linkWidth,
    pulseAlpha:  D.pulseAlpha,
    pulseMaxR:   D.pulseMaxR,
    speedMult:   D.speedMult,
  };

  function init() {
    const canvas = document.createElement('canvas');
    canvas.id = 'particle-bg-canvas';
    Object.assign(canvas.style, {
      position:      'fixed',
      top:           '0', left: '0',
      width:         '100%', height: '100%',
      zIndex:        '0',
      pointerEvents: 'none',
      display:       'block',
    });
    document.body.insertBefore(canvas, document.body.firstChild);
    const ctx = canvas.getContext('2d');

    let W = 0, H = 0;
    function resize() {
      W = canvas.width  = window.innerWidth;
      H = canvas.height = window.innerHeight;
    }
    window.addEventListener('resize', resize, { passive: true });
    resize();

    let themeKey = 'dark';
    function detectTheme() {
      const attr = document.documentElement.getAttribute('data-theme');
      if (attr === 'light') return 'light';
      if (attr === 'dark')  return 'dark';
      return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    }
    themeKey = detectTheme();

    new MutationObserver(() => {
      const next = detectTheme();
      if (next !== themeKey) { themeKey = next; pivotColors(); }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    let particles = [];

    function makeParticle() {
      const theme = THEMES[themeKey];
      const angle = Math.random() * Math.PI * 2;
      const spd   = (0.18 + Math.random() * 0.70) * 0.35;
      const ci    = ~~(Math.random() * theme.colors.length);
      return {
        x:  Math.random() * W,
        y:  Math.random() * H,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd,
        ci,
        ni: (ci + 1 + ~~(Math.random() * (theme.colors.length - 2))) % theme.colors.length,
        ct: Math.random(),
        cs: BASE.colorCycleBase * (0.5 + Math.random() * 1.2),
        wo: Math.random() * Math.PI * 2,
        ws: 0.004 + Math.random() * 0.008,
        pp: Math.random() * Math.PI * 2,
        ps: 0.010 + Math.random() * 0.018,
      };
    }

    function buildParticles() {
      particles = Array.from({ length: THEMES[themeKey].count }, makeParticle);
    }

    function pivotColors() {
      const theme = THEMES[themeKey];
      for (const p of particles) {
        p.ci = ~~(Math.random() * theme.colors.length);
        p.ni = (p.ci + 1 + ~~(Math.random() * (theme.colors.length - 2))) % theme.colors.length;
        p.ct = 0;
      }
    }

    buildParticles();

    function h2rgb(h) {
      return [parseInt(h.slice(1,3),16), parseInt(h.slice(3,5),16), parseInt(h.slice(5,7),16)];
    }
    function rgba(h, a) {
      const [r,g,b] = h2rgb(h);
      return `rgba(${r},${g},${b},${a})`;
    }
    function mix(hA, hB, t, a) {
      const [r1,g1,b1] = h2rgb(hA), [r2,g2,b2] = h2rgb(hB);
      return `rgba(${~~(r1+(r2-r1)*t)},${~~(g1+(g2-g1)*t)},${~~(b1+(b2-b1)*t)},${a})`;
    }
    function lerp(a, b, t) { return a + (b - a) * t; }

    function drawPulse(p, color) {
      if (lv.pulseAlpha < 0.003) return;
      const phase = (Math.sin(p.pp) + 1) * 0.5;
      const ringR = lv.dotRadius * (2.0 + phase * lv.pulseMaxR);
      const a     = lv.pulseAlpha * (1 - phase) * 0.75;
      if (a < 0.003) return;
      ctx.beginPath();
      ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(color, a);
      ctx.lineWidth   = 0.4;
      ctx.stroke();
    }

    function draw() {
      requestAnimationFrame(draw);

      const theme = THEMES[themeKey];
      const sp    = BASE.lerpSpeed;

      lv.dotRadius   = lerp(lv.dotRadius,   theme.dotRadius,   sp);
      lv.dotOpacity  = lerp(lv.dotOpacity,  theme.dotOpacity,  sp);
      lv.glowRadius  = lerp(lv.glowRadius,  theme.glowRadius,  sp);
      lv.glowAlpha   = lerp(lv.glowAlpha,   theme.glowAlpha,   sp);
      lv.linkDist    = lerp(lv.linkDist,    theme.linkDist,    sp);
      lv.linkOpacity = lerp(lv.linkOpacity, theme.linkOpacity, sp);
      lv.linkWidth   = lerp(lv.linkWidth,   theme.linkWidth,   sp);
      lv.pulseAlpha  = lerp(lv.pulseAlpha,  theme.pulseAlpha,  sp);
      lv.pulseMaxR   = lerp(lv.pulseMaxR,   theme.pulseMaxR,   sp);
      lv.speedMult   = lerp(lv.speedMult,   theme.speedMult,   sp);

      ctx.clearRect(0, 0, W, H);

      const nc = theme.colors.length;
      for (const p of particles) {
        p.ct += p.cs;
        if (p.ct >= 1) {
          p.ct = 0; p.ci = p.ni;
          p.ni = (p.ci + 1 + ~~(Math.random() * (nc - 2))) % nc;
        }
        p.pp += p.ps;
        p.wo += p.ws;
        const sx = lv.speedMult;
        p.x += p.vx * sx + Math.sin(p.wo)        * BASE.wobbleAmp;
        p.y += p.vy * sx + Math.cos(p.wo * 0.71) * BASE.wobbleAmp;
        if (p.x < -10) p.x = W + 10; else if (p.x > W + 10) p.x = -10;
        if (p.y < -10) p.y = H + 10; else if (p.y > H + 10) p.y = -10;
      }

      /* Lines */
      if (lv.linkOpacity > 0.003) {
        const LD2 = lv.linkDist * lv.linkDist;
        ctx.save();
        ctx.lineWidth = lv.linkWidth;
        for (let i = 0; i < particles.length; i++) {
          const a = particles[i];
          for (let j = i + 1; j < particles.length; j++) {
            const b  = particles[j];
            const dx = a.x - b.x, dy = a.y - b.y;
            if (dx * dx + dy * dy > LD2) continue;
            const dist  = Math.sqrt(dx*dx + dy*dy);
            const alpha = lv.linkOpacity * (1 - dist / lv.linkDist);
            if (alpha < 0.003) continue;
            const cA = theme.colors[a.ci];
            const cB = theme.colors[b.ci];
            const g  = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
            g.addColorStop(0,   rgba(cA, alpha));
            g.addColorStop(0.5, mix(cA, cB, 0.5, Math.min(alpha * 1.3, 1)));
            g.addColorStop(1,   rgba(cB, alpha));
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = g;
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      /* Dots */
      for (const p of particles) {
        const cCur  = theme.colors[p.ci];
        const cNext = theme.colors[p.ni];

        drawPulse(p, cCur);

        if (lv.glowAlpha > 0.005) {
          const gr   = lv.dotRadius * lv.glowRadius;
          const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, gr);
          glow.addColorStop(0,   rgba(cCur, lv.glowAlpha));
          glow.addColorStop(0.5, rgba(cCur, lv.glowAlpha * 0.3));
          glow.addColorStop(1,   rgba(cCur, 0));
          ctx.beginPath();
          ctx.arc(p.x, p.y, gr, 0, Math.PI * 2);
          ctx.fillStyle = glow;
          ctx.fill();
        }

        const dotRgba = mix(cCur, cNext, p.ct, 1);
        ctx.beginPath();
        ctx.arc(p.x, p.y, lv.dotRadius, 0, Math.PI * 2);
        ctx.fillStyle   = dotRgba;
        ctx.globalAlpha = lv.dotOpacity;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    draw();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
