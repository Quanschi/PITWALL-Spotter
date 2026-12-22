'use strict';
// Wetter und Tageszeit für die 3D-Ansicht: Licht, Himmel, nasse Fahrbahn, Regen und Gischt.
// Die Stimmung kommt aus der aufgezeichneten Runde (Uhrzeit im Spiel, Regen, Nässe, Wolken).
const Sky3D = (() => {
  const mix = (a, b, f) => a + (b - a) * f, mix3 = (a, b, f) => a.map((v, i) => mix(v, b[i], f)), clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const step = (a, b, x) => { const f = clamp((x - a) / (b - a), 0, 1); return f * f * (3 - 2 * f); };
  // beam: wie stark Scheinwerfer die Straße sichtbar aufhellen (am Tag kaum)
  // top/low: Himmel oben und am Horizont, gain: Licht auf der Umgebung, car: Licht auf den Autos
  const NIGHT = { top: [0.012, 0.017, 0.034], low: [0.035, 0.045, 0.066], gain: [0.42, 0.46, 0.58], car: [0.6, 0.62, 0.7] };
  const DUSK = { top: [0.12, 0.14, 0.26], low: [0.52, 0.32, 0.2], gain: [1.32, 1.1, 0.96], car: [0.95, 0.82, 0.74] };
  const DAY = { top: [0.13, 0.27, 0.45], low: [0.39, 0.5, 0.59], gain: [1.8, 1.85, 1.8], car: [1, 1, 1] };
  const PLAIN = { top: null, low: [0.066, 0.075, 0.092], gain: [1, 1, 1], car: [1, 1, 1], beam: 0.4, wet: 0, rain: 0, far: 1 };

  // w: { tod: Sekunden seit Mitternacht im Spiel (null = unbekannt, dann Tag), rain, wet, cloud: 0–1 }. null = neutrale Ansicht.
  function mood(w) {
    if (!w) return PLAIN;
    // Alle Werte gehen unverändert ein: 40 % Nässe sind 40 % der vollen Wirkung, Nieselregen bleibt Nieselregen.
    const rain = clamp(w.rain || 0, 0, 1), wet = clamp(w.wet || 0, 0, 1), cloud = clamp(w.cloud ?? rain, 0, 1);
    // Sonnenhöhe grob: Aufgang gegen 6, Untergang gegen 21 Uhr. LMU liefert nur die Uhrzeit, nicht den Sonnenstand.
    const sun = w.tod == null ? 1 : Math.cos((w.tod / 3600 - 13.5) / 12 * Math.PI) + 0.38;
    const f = step(-0.2, 0.02, sun), g = step(0.02, 0.35, sun), out = {};
    for (const k of ['top', 'low', 'gain', 'car']) {
      let c = mix3(mix3(NIGHT[k], DUSK[k], f), DAY[k], g);
      const lum = c[0] * 0.3 + c[1] * 0.6 + c[2] * 0.1;
      c = mix3(c, [lum * 0.98, lum, lum * 1.05], cloud * 0.8); // Wolken nehmen die Farbe
      out[k] = c.map(v => v * (1 - (k === 'car' ? 0.1 : 0.24) * cloud) * (1 - (k === 'car' ? 0.1 : 0.22) * rain));
    }
    return { ...out, rain, wet, beam: Math.max(0.05, 1 - step(-0.1, 0.18, sun), 0.3 * step(0, 0.15, rain)), far: (1 - 0.4 * rain) * mix(0.8, 1, f) };
  }

  const MAX = 3200;
  const VS = 'attribute vec3 p;attribute vec4 c;uniform mat4 vp,m;varying vec4 k;varying float d;varying vec3 w;void main(){vec4 o=m*vec4(p,1.);vec4 q=vp*o;k=c;d=q.w;w=o.xyz;gl_Position=q;}';
  // kind: 0 Umgebung, 1 Fahrbahn, 2 Auto, 3 Hilfen (Linien und Markierungen, ohne Licht)
  const FS = `precision highp float;varying vec4 k;varying float d;varying vec3 w;
uniform vec3 bg,gain,sky,eye,lp[2],ld[2];uniform float far,al,wet,kind,glow,lamp[2];
float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1.,0.)),f.x),mix(h(i+vec2(0.,1.)),h(i+vec2(1.,1.)),f.x),f.y);}
void main(){vec3 c=k.rgb;float f=clamp(d/far,0.,1.);
if(kind<2.5){vec3 l=gain;
if(kind<1.5)for(int i=0;i<2;i++){vec3 v=w-lp[i];float r=length(v)+.001,a=dot(v/r,ld[i]);l+=vec3(1.5,1.4,1.18)*lamp[i]*smoothstep(.8,.99,a)*smoothstep(0.,4.,r)/(1.+r*r*.0011);}
if(kind>1.5){float e=max(step(.97,c.r)*step(c.g,.13),step(.94,c.r)*step(.94,c.b))*glow;l=mix(l,vec3(1.5),e);}
else c*=1.-(kind>.5?.42:.22)*wet;
c*=l;
if(kind>.5&&kind<1.5&&wet>0.){float g=pow(1.-clamp(normalize(eye-w).y,0.,1.),3.),q=smoothstep(.25,.8,.65*n(w.xz*.22)+.35*n(w.xz*.9));c=mix(c,sky,wet*g*(.18+.5*q));}}
gl_FragColor=vec4(mix(c,bg,f*f),k.a*al);}`;
  // Regen: Striche in einem Würfel um die Kamera, der sich endlos wiederholt. c.x: 0 Anfang, 1 Ende des Strichs
  const RV = 'attribute vec3 p;attribute vec4 c;uniform mat4 vp;uniform vec3 eye,box,fall,cam;uniform float t,len;varying float a;void main(){vec3 q=mod(p*box+fall*t-eye,box)-box*.5+eye;q+=(fall-cam)*.02*len*c.x;vec4 o=vp*vec4(q,1.);a=c.x;gl_Position=o;}';
  const RF = 'precision mediump float;varying float a;uniform vec4 col;void main(){gl_FragColor=vec4(col.rgb,col.a*(.25+.75*a));}';
  // Gischt: weiche Punkte. c.x: Größe in Metern, c.w: Deckkraft
  const PV = 'attribute vec3 p;attribute vec4 c;uniform mat4 vp;uniform float px;varying float a;void main(){vec4 o=vp*vec4(p,1.);a=c.w;gl_PointSize=min(256.,c.x*px/max(o.w,.5));gl_Position=o;}';
  const PF = 'precision mediump float;varying float a;uniform vec4 col;void main(){float r=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(col.rgb,col.a*a*smoothstep(1.,0.,r));}';

  // Regen am Wert von LMU: Zahl, Länge, Tempo und Sichtbarkeit der Tropfen wachsen mit der Stärke
  const drizzle = rain => ({ n: rain > 0 ? Math.max(30, Math.round(MAX * rain)) : 0, len: 0.35 + 0.8 * rain, speed: 4.5 + 6 * rain, alpha: 0.24 + 0.28 * rain });
  // Wetter einer Runde zum Zeitpunkt t: aus dem Verlauf, bei älteren Runden der eine Wert der Runde
  function at(run, t) {
    const e = run.env || {}, w = run.weather;
    if (!w) return { tod: e.tod ?? null, rain: e.rain, wet: e.wetness, cloud: e.cloud };
    let i = 0; while (i < w.t.length - 1 && w.t[i + 1] <= t) i++;
    const j = Math.min(i + 1, w.t.length - 1), f = j > i ? clamp((t - w.t[i]) / (w.t[j] - w.t[i]), 0, 1) : 0;
    const val = k => w[k][i] == null || w[k][j] == null ? w[k][i] : k === 'tod' && w[k][j] < w[k][i] ? w[k][i] : mix(w[k][i], w[k][j], f);
    return { tod: val('tod'), rain: val('rain'), wet: val('wet'), cloud: val('cloud') };
  }

  // Scheinwerfer einer Runde zum Zeitpunkt t: 1 an, 0 aus, null nicht aufgezeichnet
  function lights(run, t) {
    const { t: T, lights: L } = run.slow || {};
    if (!T?.length || L?.length !== T.length) return null;
    let i = 0; while (i < T.length - 1 && T[i + 1] <= t) i++;
    return L[i] == null ? null : L[i] ? 1 : 0;
  }

  function create(gl) {
    const make = (vs, fs, names) => {
      const pr = gl.createProgram();
      for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(pr, x); }
      gl.bindAttribLocation(pr, 0, 'p'); gl.bindAttribLocation(pr, 1, 'c'); gl.linkProgram(pr);
      return { pr, u: Object.fromEntries(names.map(n => [n, gl.getUniformLocation(pr, n)])) };
    };
    const main = make(VS, FS, ['vp', 'm', 'bg', 'gain', 'sky', 'eye', 'lp', 'ld', 'far', 'al', 'wet', 'kind', 'glow', 'lamp']);
    const drops = make(RV, RF, ['vp', 'eye', 'box', 'fall', 'cam', 't', 'len', 'col']), mist = make(PV, PF, ['vp', 'px', 'col']);
    const bind = b => { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12); };
    const rainBuf = gl.createBuffer(), mistBuf = gl.createBuffer(), v = [];
    for (let i = 0; i < MAX; i++) { const p = [Math.random(), Math.random(), Math.random()]; v.push(...p, 0, 0, 0, 0, ...p, 1, 0, 0, 0); }
    gl.bindBuffer(gl.ARRAY_BUFFER, rainBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.useProgram(main.pr); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1);
    let M = PLAIN, S = null;
    const U = main.u;
    // cars: [[x, y, z], [Richtung]] je Auto. S.speed: Geschwindigkeit der Kamera als Vektor
    function begin(m, s) {
      M = m; S = s;
      gl.useProgram(main.pr);
      gl.uniformMatrix4fv(U.vp, false, s.vp); gl.uniform3fv(U.bg, m.low); gl.uniform3fv(U.sky, m.top ? mix3(m.low, m.top, 0.25).map(q => q * 1.15) : m.low); gl.uniform3fv(U.eye, s.eye);
      gl.uniform1f(U.far, s.far * m.far); gl.uniform1f(U.wet, m.wet);
      const both = [s.cars[0], s.cars[1] || s.cars[0]];
      gl.uniform1fv(U.lamp, [0, 1].map(i => (s.cars[i] ? lit(i) * m.beam : 0)));
      gl.uniform3fv(U.lp, both.flatMap(([p, d]) => [p[0] + d[0] * 2.2, p[1] + 0.65, p[2] + d[2] * 2.2]));
      gl.uniform3fv(U.ld, both.flatMap(([, d]) => { const l = Math.hypot(d[0], d[1] - 0.07, d[2]); return [d[0] / l, (d[1] - 0.07) / l, d[2] / l]; }));
      kind(0);
    }
    // Licht an (1) oder aus (0); nicht aufgezeichnet: an, sobald es dunkel ist
    const lit = i => S.lights[i] ?? +(M.beam > 0.25);
    function kind(k, car = 0) { gl.uniform1f(U.kind, k); gl.uniform1f(U.glow, k === 2 ? lit(car) : 0); gl.uniform3fv(U.gain, k === 2 ? M.car : M.gain); }
    // Spiegelung der Autos auf der nassen Fahrbahn: nur dort, wo die Fahrbahn sichtbar ist
    function mirror(road, cars, ground) {
      if (M.wet < 0.02) return;
      gl.enable(gl.STENCIL_TEST); gl.clear(gl.STENCIL_BUFFER_BIT); gl.stencilFunc(gl.ALWAYS, 1, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      gl.colorMask(false, false, false, false); road();
      gl.stencilFunc(gl.EQUAL, 1, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP); gl.clear(gl.DEPTH_BUFFER_BIT);
      kind(2); cars(1);
      gl.colorMask(true, true, true, true); cars(0.34 * M.wet);
      gl.disable(gl.STENCIL_TEST); gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.colorMask(false, false, false, false); kind(0); ground(); gl.colorMask(true, true, true, true);
    }
    // wheels(i, Alter in s) → [x, y, z] der Hinterräder zu dem Zeitpunkt, v km/h
    function weather(t, cars) {
      const light = mix3(M.low, [1, 1, 1], 0.35).map(q => q * (0.55 + 0.45 * M.car[1]));
      gl.depthMask(false);
      if (M.wet > 0.05) {
        const P = [];
        for (const { v, wheels } of cars) {
          const strong = step(40, 220, v) * M.wet, n = 44;
          if (strong > 0.02) for (let i = 0; i < n; i++) {
            const a = ((t * 1.4 + i / n) % 1 + 1) % 1, side = i % 2, r = Math.sin(i * 91.7) * 0.5, q = wheels(side, a * 0.75);
            P.push(q[0] + r * a * 1.6, q[1] + 0.25 + a * (0.9 + 0.7 * Math.abs(r)), q[2] + Math.sin(i * 37.3) * 0.5 * a * 1.6, 0.7 + a * 2.6, 0, 0, strong * (1 - a) * Math.min(1, a * 6));
          }
        }
        if (P.length) {
          gl.useProgram(mist.pr); gl.uniformMatrix4fv(mist.u.vp, false, S.vp); gl.uniform1f(mist.u.px, S.px); gl.uniform4f(mist.u.col, ...light, 0.2);
          bind(mistBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(P), gl.DYNAMIC_DRAW); gl.drawArrays(gl.POINTS, 0, P.length / 7);
        }
      }
      const R = drizzle(M.rain);
      if (R.n) {
        const u = drops.u, b = Math.max(1, S.dist / 14);
        gl.useProgram(drops.pr); gl.uniformMatrix4fv(u.vp, false, S.vp); gl.uniform3fv(u.eye, S.eye); gl.uniform3f(u.box, 26 * b, 14 * b, 26 * b); gl.uniform3f(u.fall, 0.8 * M.rain, -R.speed, 0.4 * M.rain); gl.uniform1f(u.len, R.len);
        gl.uniform3fv(u.cam, S.speed.map(q => q * 0.35)); gl.uniform1f(u.t, t); gl.uniform4f(u.col, ...light.map(q => Math.min(1, q * 1.25)), R.alpha);
        bind(rainBuf); gl.drawArrays(gl.LINES, 0, 2 * R.n);
      }
      gl.depthMask(true); gl.useProgram(main.pr);
    }
    // Himmel hinter der Zeichenfläche; horizon: Höhe des Horizonts in Bildpunkten. '' = neutraler Hintergrund aus dem Stylesheet
    const css = horizon => { const c = a => `rgb(${a.map(q => Math.round(q * 255)).join()})`, y = Math.round(horizon); return M.top ? `linear-gradient(${c(M.top)} ${y - 260}px,${c(M.low)} ${y}px)` : ''; };
    return { U, begin, kind, mirror, weather, css };
  }
  return { mood, at, lights, drizzle, create };
})();
if (typeof module !== 'undefined') module.exports = Sky3D; else window.Sky3D = Sky3D;
