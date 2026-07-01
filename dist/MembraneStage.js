import { jsx as _jsx } from "react/jsx-runtime";
import * as React from 'react';
import { useHeroAnimationFrame } from '@crazygl/core';
/* ─────────────────────────────────────────────────────────────────────────
   Iridescent Membrane — stage (WebGL2 full-screen fragment shader).

   What it renders
     The entire background is a thin soap-bubble FILM. The film thickness is a
     slow domain-warped FBM field; thin-film interference turns (thickness ×
     view-angle term) into a restrained pastel rainbow that drifts across the
     surface. The pointer presses on the membrane — (a) a smooth UV stretch
     around the cursor, and (b) a WAKE of expanding TENSION WAVES emitted as
     the cursor travels. Each wave is one single-wavefront Gaussian ring that
     expands and fades independently; concurrent rings SUM. A dragged cursor
     leaves a trail of expanding rings whose strength tracks pointer speed.

   Physics
     Thin-film interference: light reflects off the top and bottom surfaces of
     a film of thickness t and index n. The two reflections interfere with an
     optical path difference 2·n·t·cosθ. Per wavelength λ the phase is
     φ(λ) = 2π·(2·n·t·cosθ)/λ; cos(φ) is the reflectance lobe for that colour.
     We evaluate the interference for R/G/B "wavelengths" (cosine palette,
     iq-style) so the colour cycles through the spectral order as t·cosθ grows.
     cosθ is approximated from a pointer-warped view-angle term so the rings and
     the cursor visibly tilt the apparent film angle → local colour shift.

   Ripple wake (single-wavefront, NOT bullseye, NOT reset-on-move)
     A small RING BUFFER of concurrent ripples. A NEW ripple is emitted only
     once the pointer has TRAVELLED a minimum distance since the last emission,
     with amplitude PROPORTIONAL TO POINTER SPEED (fast → strong, slow → faint,
     stationary → none). Existing ripples are NEVER reset — each one expands at
     constant speed and fades with age, and they SUM. The wavefront of ripple i
     sits at radius (age_i·speed); its profile is a Gaussian shell
     exp(-((d - age_i·speed)/w)^2), so it is ONE expanding ring per emission,
     not a concentric sin train.

   Ring buffer sizing
     Emission spacing (pointer travel) ≈ 0.05 fragUV. Visible lifetime ≈ 2.6 s,
     during which a wavefront travels ≈ 2.6·speed·0.55 ≈ 0.9 fragUV at the
     default ripple speed. The number of CONCURRENT live rings on a steady drag
     is bounded by lifetime / (emit-cooldown) — at ~0.06 s cooldown and 2.6 s
     life that is ~43 only if the user drags continuously at high speed for the
     whole window; in practice a hand-drag emits far fewer. 12 slots holds a
     comfortable trail for a normal sweep while keeping the uniform array small;
     when full, the oldest (lowest-amplitude / most-faded) slot is overwritten.

   References
     - Thin-film interference (Wikipedia); soap-film optics.
     - iq, "Palettes" (iquilezles.org/articles/palettes) — cosine spectral RGB.
     - CrazyGL hero skill: water-ripple single-wavefront Gaussian note,
       distance-based wake emission; multi-step non-linear hash.

   Coordinate spaces in this shader:
     fragCoord  — pixel coords, [0..res.x] x [0..res.y]
     fragUV     — aspect-corrected centred, x in [-aspect/2..aspect/2], y in [-0.5..0.5]
     u_input    — pointer already converted to fragUV space CPU-side (y flipped)
     u_ripples  — per-ripple (centre.xy in fragUV, age in seconds, amplitude 0..1)
   ───────────────────────────────────────────────────────────────────────── */
const MAX_RIPPLES = 12; // ring buffer of concurrent, independently-fading wake rings
const VERT = `#version 300 es
in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }`;
const FRAG = `#version 300 es
precision highp float;
out vec4 outColor;

uniform vec2  u_resolution;
uniform float u_time;
uniform vec2  u_input;          // pointer in fragUV space (y flipped CPU-side)
uniform float u_inputActive;    // 1 while the pointer presses

uniform float u_filmThickness;
uniform float u_iridescence;
uniform vec3  u_baseTint;
uniform float u_flowSpeed;
uniform float u_scale;

uniform float u_rippleStrength;
uniform float u_rippleSpeed;
uniform float u_rippleWidth;

uniform float u_textShade;
uniform float u_transparent;

uniform vec4  u_ripples[${MAX_RIPPLES}]; // xy = centre (fragUV), z = age (s), w = amplitude 0..1

// ── Multi-step non-linear hash (NOT fract(sin(x*BIG))) ───────────────────────
float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

// Smooth value noise from the hash above.
float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i + vec2(0.0, 0.0));
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Fractal Brownian motion — 5 octaves of value noise.
float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8); // de-correlate octaves so no axis-aligned grid shows
    for (int i = 0; i < 5; i++) {
        v += amp * vnoise(p);
        p = rot * p * 2.0;
        amp *= 0.5;
    }
    return v;
}

// Domain-warped FBM — the slow flowing soap-film thickness field.
float warpedField(vec2 p, float t) {
    // First warp layer drifts slowly; second warp uses the first → flowing marble.
    vec2 q = vec2(fbm(p + vec2(0.0, t * 0.15)),
                  fbm(p + vec2(5.2, 1.3) - vec2(t * 0.11, 0.0)));
    vec2 r = vec2(fbm(p + 3.0 * q + vec2(1.7, 9.2) + vec2(t * 0.08, 0.0)),
                  fbm(p + 3.0 * q + vec2(8.3, 2.8) - vec2(0.0, t * 0.09)));
    return fbm(p + 2.5 * r);
}

// iq cosine palette → spectral RGB. Soft, high-key coefficients: the base level
// A is lifted high (0.62) and the amplitude B kept small (0.30) so every hue is
// a PASTEL tint riding on a bright pearl base, never a saturated primary.
vec3 spectral(float phase) {
    const vec3 A = vec3(0.64, 0.62, 0.66);   // bright neutral pearl base
    const vec3 B = vec3(0.34, 0.30, 0.34);   // small swing → low saturation
    const vec3 C = vec3(1.0);
    const vec3 D = vec3(0.0, 0.36, 0.72);    // R/G/B offset → full hue wheel (pink, gold, teal, blue)
    return A + B * cos(6.28318530718 * (C * phase + D));
}

// Thin-film interference colour for a given optical thickness term.
// 'tcos' already bakes in (thickness × cosθ). The phase is mapped GENTLY so the
// default film stays inside roughly one hue cycle — restrained, not rainbow
// chaos. Two slightly-shifted orders are averaged for a creamier pearl blend.
vec3 thinFilm(float tcos, float irid) {
    float phase = tcos * 0.34;               // gentle, soft slow hue drift across ~1 cycle
    vec3 c = spectral(phase);
    c = mix(c, spectral(phase + 0.12), 0.45); // creamier pearlescent blend
    // Saturation control. Even at irid=2 we cap below full saturation so the
    // film never goes garish; default irid=2 lands in soft pastel territory.
    float lum = dot(c, vec3(0.299, 0.587, 0.114));
    float sat = clamp(0.36 * irid, 0.0, 0.85);
    return mix(vec3(lum), c, sat);
}

void main() {
    vec2 res = u_resolution;
    vec2 fragUV = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);

    float t = u_time * u_flowSpeed;

    // ── Pointer press: smooth UV stretch around the cursor ───────────────────
    // The membrane is pushed/stretched near the cursor; a Gaussian bump warps
    // the sampling UV outward so the film visibly distends under the pointer.
    vec2 toC = fragUV - u_input;
    float dC = length(toC);
    float pressR = 0.32;
    float press = exp(-(dC * dC) / (pressR * pressR)) * u_inputActive * u_rippleStrength;
    vec2 sampleUV = fragUV;
    if (dC > 1e-4) {
        sampleUV += (toC / dC) * press * 0.12;   // push texture outward → stretch
    }

    // ── Tension-wave wake: SUM of single-wavefront Gaussian rings ────────────
    // Each live ripple is ONE expanding shell at radius age·speed. We sum all
    // concurrent rings (a dragged cursor leaves a trail). Each fades with age
    // and with spread, independently — no ring is ever reset.
    float ringHeight = 0.0;
    float crest = 0.0;
    float w = max(u_rippleWidth, 1e-3);
    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
        vec4 rp = u_ripples[i];
        if (rp.w < 0.001) continue;
        float age = rp.z;
        float radius = age * u_rippleSpeed * 0.55;          // fragUV travelled
        float d = length(fragUV - rp.xy);
        float shell = (d - radius) / w;
        float g = exp(-shell * shell);                       // single wavefront (Gaussian shell)
        // A ripple loses energy as it spreads (1/sqrt(r)) and ages out smoothly.
        float decay = exp(-age * 0.85) / sqrt(1.0 + radius * 5.0);
        // One gentle crest+trough across the shell (NOT a sin train → no bullseye).
        float profile = sin(shell * 1.6);
        float amp = rp.w * decay;
        ringHeight += g * profile * amp;
        crest += max(g * profile, 0.0) * amp;                // bright shockwave crest
    }
    ringHeight *= u_rippleStrength;
    crest *= u_rippleStrength;

    // ── Film thickness field ─────────────────────────────────────────────────
    float field = warpedField(sampleUV * (1.6 * u_scale) + vec2(11.3, 4.1), t);
    // Centre the field around 0 and scale to a thickness in "interference orders".
    float thickness = u_filmThickness * (0.6 + 1.4 * field);
    // Ripples and the press add local thickness → colour shift along the wave.
    thickness += ringHeight * 3.4;
    thickness += press * 0.7;

    // ── View-angle (cosθ) term ───────────────────────────────────────────────
    // Fake a view direction: a gentle radial tilt across the frame plus the
    // ripple/press perturbation. cosθ near 1 at centre, falls toward the edges,
    // and the rings briefly tilt it where they pass — exactly what makes the
    // colour ride along the wavefront on a real bubble.
    float baseCos = 0.82 + 0.18 * (1.0 - clamp(dot(fragUV, fragUV) * 0.9, 0.0, 1.0));
    float cosTheta = clamp(baseCos - ringHeight * 0.6 - press * 0.25, 0.45, 1.0);

    // Optical path term that drives the interference colour.
    float tcos = thickness * cosTheta * 2.0;

    vec3 film = thinFilm(tcos, u_iridescence);

    // ── Compose: translucent film over the deep base tint ────────────────────
    // A soft Fresnel-ish rim brightens the film toward the frame edges (a bubble
    // is brightest where you see it edge-on).
    float rim = pow(1.0 - cosTheta, 1.6);
    float filmAlpha = 0.62 + 0.30 * field + 0.20 * rim;
    filmAlpha = clamp(filmAlpha, 0.0, 1.0);

    vec3 col = mix(u_baseTint, film, filmAlpha);

    // Specular sheen highlight where the wavefronts crest — sells the wet film
    // as a bright pearlescent shockwave riding through the colour field.
    col += vec3(0.92, 0.96, 1.0) * crest * 0.85;
    // A faint bright bloom directly under the pressing cursor.
    col += film * press * 0.3;

    // Gentle global vignette so the frame edges settle into the dark base.
    float vig = smoothstep(1.15, 0.25, length(fragUV));
    col *= mix(0.78, 1.0, vig);

    // ── Readability vignette behind the heading (centre band) ────────────────
    // A soft dark oval centred where <crazygl-content> sits (vertical middle),
    // so the copy stays legible over the bright film.
    vec2 tp = fragUV;
    tp.x *= 0.62;                       // wider than tall → heading band shape
    float shadeMask = smoothstep(0.62, 0.0, length(tp));
    col *= mix(1.0, mix(1.0, 0.34, shadeMask), u_textShade);

    // ── Dither so the pastel gradients never band on 8-bit displays ──────────
    float dither = (hash21(gl_FragCoord.xy + vec2(u_time * 71.41, -u_time * 53.17)) - 0.5) / 255.0;
    col += dither;

    col = clamp(col, 0.0, 1.5);

    if (u_transparent > 0.5) {
        // Alpha = how much film sits above the (dropped) base tint.
        float a = clamp(filmAlpha + max(crest, 0.0) * 0.5, 0.0, 1.0);
        outColor = vec4(col, a);
    } else {
        outColor = vec4(col, 1.0);
    }
}`;
function parseHex(hex) {
    const h = (hex || '').replace('#', '');
    const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
    const num = parseInt(f, 16);
    if (Number.isNaN(num))
        return [0, 0, 0];
    return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}
function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error('[iridescent-membrane]', gl.getShaderInfoLog(sh));
        throw new Error('compile');
    }
    return sh;
}
// Wake-emission tuning (fragUV space / seconds).
const EMIT_TRAVEL = 0.05; // min pointer travel between emissions → evenly-spaced wake
const EMIT_COOLDOWN = 0.045; // min time between emissions → cap density on a fast sweep
const RIPPLE_LIFETIME = 2.6; // seconds a ripple stays visible before its slot frees
// Pointer speed (fragUV / s) that maps to a full-amplitude ripple. Slower → fainter.
const SPEED_FOR_FULL_AMP = 1.6;
const MIN_EMIT_SPEED = 0.12; // below this the cursor is "stationary" → no emission
export default function MembraneStage(props) {
    const canvasRef = React.useRef(null);
    const glRef = React.useRef(null);
    const programRef = React.useRef(null);
    const uRef = React.useRef({});
    // Smoothed pointer in fragUV space.
    const smoothedRef = React.useRef({ x: 0, y: 0 });
    // Ring buffer of concurrent wake ripples (allocated once, mutated in place).
    const ripplesRef = React.useRef(Array.from({ length: MAX_RIPPLES }, () => ({ x: 0, y: 0, age: 99, amp: 0 })));
    const writeSlotRef = React.useRef(0);
    // Last position we EMITTED a ripple at, and time since the last emission.
    const lastEmitPosRef = React.useRef(null);
    const emitCooldownRef = React.useRef(0);
    // Previous smoothed pointer position, to measure travel/speed each frame.
    const prevPosRef = React.useRef(null);
    // Whether the pointer wake was "live" on the PREVIOUS frame. Used to detect the
    // rising edge of active input (active false→true) so we can snap the trackers
    // to the real pointer on the ONE real discontinuity — mount→first-ever-move,
    // where the smoothed pointer jumps from its default parked spot to the real
    // cursor. Without the snap that jump would emit a giant fly-in ripple. The
    // pointer position itself is continuous across the hero boundary (it's the
    // UNCLAMPED window pointer), so crossing in/out is NOT a discontinuity and does
    // not need any edge handling. Starts false so the first real pointer counts as
    // a rising edge.
    const wakeLiveRef = React.useRef(false);
    // Autonomous wake driver for the static/showcase pose.
    const autoTimerRef = React.useRef(0);
    const autoPhaseRef = React.useRef(0);
    const flat = React.useRef(new Float32Array(MAX_RIPPLES * 4));
    React.useEffect(() => {
        const c = canvasRef.current;
        if (!c)
            return;
        const gl = c.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: false });
        if (!gl) {
            console.error('[iridescent-membrane] WebGL2 unavailable');
            return;
        }
        glRef.current = gl;
        try {
            const p = gl.createProgram();
            gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERT));
            gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FRAG));
            gl.linkProgram(p);
            if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
                console.error('[iridescent-membrane] link', gl.getProgramInfoLog(p));
                throw new Error('link');
            }
            programRef.current = p;
            const buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
            const loc = gl.getAttribLocation(p, 'a_position');
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
            const names = [
                'u_resolution', 'u_time', 'u_input', 'u_inputActive',
                'u_filmThickness', 'u_iridescence', 'u_baseTint', 'u_flowSpeed', 'u_scale',
                'u_rippleStrength', 'u_rippleSpeed', 'u_rippleWidth',
                'u_textShade', 'u_transparent', 'u_ripples',
            ];
            for (const nm of names)
                uRef.current[nm] = gl.getUniformLocation(p, nm);
            gl.useProgram(p);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        }
        catch (err) {
            console.error('[iridescent-membrane] init failed', err);
        }
    }, []);
    React.useEffect(() => {
        const c = canvasRef.current;
        const gl = glRef.current;
        if (!c || !gl)
            return;
        const dpr = Math.min(props.size.dpr || 1, 2);
        const w = Math.max(1, Math.floor(props.size.width * dpr));
        const h = Math.max(1, Math.floor(props.size.height * dpr));
        if (c.width !== w)
            c.width = w;
        if (c.height !== h)
            c.height = h;
        gl.viewport(0, 0, w, h);
    }, [props.size.width, props.size.height, props.size.dpr]);
    useHeroAnimationFrame(props.rootRef, ({ elapsed, delta }) => {
        const gl = glRef.current;
        const p = programRef.current;
        const c = canvasRef.current;
        if (!gl || !p || !c)
            return;
        const u = uRef.current;
        const dt = Math.min(Math.max(delta, 0), 0.05);
        const aspect = c.width / Math.max(1, c.height);
        // The pointer wake is "live" only when this is the interactive case AND the
        // real pointer is genuinely active. In the ambient/static case (reduced
        // motion, input mode `none`, or the pointer simply hasn't arrived yet) the
        // wake is NOT live, so no pointer ripple is emitted.
        const wakeLive = !props.isStatic && props.inputActive;
        // Rising edge of the live wake: the frame the real pointer first becomes
        // active after being inactive — i.e. mount→first-ever-move. This is the ONLY
        // real discontinuity (the parked default snapping to the true cursor); the
        // unclamped pointer is continuous everywhere after that, even across the edge.
        const wakeRisingEdge = wakeLive && !wakeLiveRef.current;
        // Static / reduced-motion rest pose: target a gentle off-centre anchor so
        // the showcase frame is a flattering iridescent moment.
        const targetX = props.isStatic ? 0.62 : props.pointerX;
        const targetY = props.isStatic ? 0.44 : props.pointerY;
        const sm = smoothedRef.current;
        const k = props.reducedMotion ? 1 : 0.16;
        // First frame: snap so we don't sweep from (0,0).
        if (prevPosRef.current === null && sm.x === 0 && sm.y === 0) {
            sm.x = targetX;
            sm.y = targetY;
        }
        // FLY-IN FIX: on the rising edge of the live wake, SNAP the smoothed pointer
        // straight to the real pointer instead of smoothing toward it from wherever
        // it was parked (the anchor / a previous exit point). Without this the
        // smoothed position sweeps across the frame and the travel-gated emitter
        // fires a streak of ripples "flying" from the phantom spot to the cursor.
        if (wakeRisingEdge) {
            sm.x = targetX;
            sm.y = targetY;
        }
        else {
            sm.x += (targetX - sm.x) * k;
            sm.y += (targetY - sm.y) * k;
        }
        // Convert smoothed pointer (0..1, top-left) → fragUV (centred, y up).
        const inFragX = (sm.x - 0.5) * aspect;
        const inFragY = 0.5 - sm.y;
        // FLY-IN FIX (cont.): also reset the travel/speed trackers to the CURRENT
        // pointer position on the rising edge, so the first travel delta and speed
        // are ~0 → no giant ripple is emitted as input begins.
        if (wakeRisingEdge) {
            prevPosRef.current = { x: inFragX, y: inFragY };
            lastEmitPosRef.current = { x: inFragX, y: inFragY };
            emitCooldownRef.current = EMIT_COOLDOWN;
        }
        const ripples = ripplesRef.current;
        // ── Helper: write a fresh ripple into the ring buffer (mutate in place) ──
        const emitRipple = (x, y, amp) => {
            // Prefer a free/faded slot; otherwise overwrite the oldest (most-faded).
            let slot = -1;
            let oldestAge = -1;
            for (let i = 0; i < MAX_RIPPLES; i++) {
                if (ripples[i].amp < 0.001) {
                    slot = i;
                    break;
                }
                if (ripples[i].age > oldestAge) {
                    oldestAge = ripples[i].age;
                    slot = i;
                }
            }
            if (slot < 0)
                slot = writeSlotRef.current;
            const r = ripples[slot];
            r.x = x;
            r.y = y;
            r.age = 0;
            r.amp = amp;
            writeSlotRef.current = (slot + 1) % MAX_RIPPLES;
            lastEmitPosRef.current = { x, y };
            emitCooldownRef.current = EMIT_COOLDOWN;
        };
        if (emitCooldownRef.current > 0)
            emitCooldownRef.current -= dt;
        if (!wakeLive) {
            // Non-interactive frame. Two sub-cases:
            //   • ambient (reduced motion / input mode `none`): run the autonomous
            //     showcase wake near the anchor so the frozen capture catches mid-
            //     expansion rings — by design, not a stray pointer event.
            //   • interactive but the pointer hasn't arrived yet: stay CALM. No
            //     phantom ripple at a default spot — the membrane shows its resting
            //     flow until the real pointer becomes active.
            // reducedMotion fully freezes emission either way.
            if (props.ambient && !props.reducedMotion) {
                autoTimerRef.current -= dt;
                if (autoTimerRef.current <= 0) {
                    autoTimerRef.current = 1.5;
                    autoPhaseRef.current += 1.0;
                    // Drift the emission point a little so successive rings aren't co-centred.
                    const ox = inFragX + Math.cos(autoPhaseRef.current * 2.39996) * 0.12;
                    const oy = inFragY + Math.sin(autoPhaseRef.current * 2.39996) * 0.10;
                    emitRipple(ox, oy, 0.85);
                }
            }
            prevPosRef.current = { x: inFragX, y: inFragY };
        }
        else if (wakeRisingEdge) {
            // First live frame: trackers were just snapped above; do NOT emit. The
            // next frame measures travel from here, so the wake starts AT the cursor.
            prevPosRef.current = { x: inFragX, y: inFragY };
        }
        else {
            // ── Active pointer: speed-based, travel-gated wake emission ───────────
            const prev = prevPosRef.current;
            let speed = 0;
            if (prev) {
                const moved = Math.hypot(inFragX - prev.x, inFragY - prev.y);
                speed = dt > 1e-4 ? moved / dt : 0; // fragUV / s
            }
            const lastEmit = lastEmitPosRef.current;
            const travel = lastEmit ? Math.hypot(inFragX - lastEmit.x, inFragY - lastEmit.y) : Infinity;
            // Emit only when the pointer has TRAVELLED far enough AND isn't stationary.
            // Amplitude scales with speed (fast → strong, slow → faint, still → none).
            if (travel >= EMIT_TRAVEL && emitCooldownRef.current <= 0 && speed > MIN_EMIT_SPEED) {
                const amp = Math.min(1, speed / SPEED_FOR_FULL_AMP);
                if (amp > 0.04)
                    emitRipple(inFragX, inFragY, amp);
            }
            else if (lastEmit === null) {
                lastEmitPosRef.current = { x: inFragX, y: inFragY };
            }
            prevPosRef.current = { x: inFragX, y: inFragY };
        }
        // Remember this frame's live state for next frame's rising-edge detection.
        wakeLiveRef.current = wakeLive;
        // Age out every ripple independently; never reset a live one.
        for (let i = 0; i < MAX_RIPPLES; i++) {
            const r = ripples[i];
            if (r.amp > 0.001) {
                r.age += dt;
                if (r.age > RIPPLE_LIFETIME)
                    r.amp = 0;
            }
        }
        // Pack ripples into the flat uniform array (allocated once).
        const f = flat.current;
        for (let i = 0; i < MAX_RIPPLES; i++) {
            const r = ripples[i];
            f[i * 4 + 0] = r.x;
            f[i * 4 + 1] = r.y;
            f[i * 4 + 2] = r.age;
            f[i * 4 + 3] = r.amp;
        }
        const [bR, bG, bB] = parseHex(props.baseTint);
        // Press effect (UV stretch + bloom under the cursor) is on for the live
        // interactive pointer and for the ambient showcase pose, but NOT while an
        // interactive hero waits for its first real pointer — that stays calm.
        const inputActive = (wakeLive || props.ambient) ? 1 : 0;
        gl.useProgram(p);
        gl.uniform2f(u.u_resolution, c.width, c.height);
        gl.uniform1f(u.u_time, props.reducedMotion ? 8.0 : elapsed);
        gl.uniform2f(u.u_input, inFragX, inFragY);
        gl.uniform1f(u.u_inputActive, inputActive);
        gl.uniform1f(u.u_filmThickness, props.filmThickness);
        gl.uniform1f(u.u_iridescence, props.iridescence);
        gl.uniform3f(u.u_baseTint, bR, bG, bB);
        gl.uniform1f(u.u_flowSpeed, props.reducedMotion ? 0 : props.flowSpeed);
        gl.uniform1f(u.u_scale, props.scale);
        gl.uniform1f(u.u_rippleStrength, props.rippleStrength);
        gl.uniform1f(u.u_rippleSpeed, props.rippleSpeed);
        gl.uniform1f(u.u_rippleWidth, props.rippleWidth);
        gl.uniform1f(u.u_textShade, props.textShade);
        gl.uniform1f(u.u_transparent, props.transparent ? 1 : 0);
        gl.uniform4fv(u.u_ripples, f);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
    return _jsx("canvas", { ref: canvasRef, className: "crazygl-membrane-canvas", "aria-hidden": "true" });
}
