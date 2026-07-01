import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import * as React from 'react';
import CrazyGLWrapper, { useContent, useHeroReady, } from '@crazygl/core';
import metadata from './metadata.json';
import './style.css';
/* ─────────────────────────────────────────────────────────────────────────
   Iridescent Membrane

   The whole background is a thin soap-bubble FILM — a translucent holographic
   membrane rendered with physically-based thin-film interference. A slow
   domain-warped FBM drives the film thickness, so restrained pastel rainbows
   drift across the surface. The pointer presses on the membrane: the film
   stretches under the cursor and sends out concentric TENSION WAVES — single-
   wavefront Gaussian rings that perturb the thickness and shift the colour as
   they expand.

   `input` mode is `pointer`. In `none` / reducedMotion the stage parks a slow
   autonomous ripple off-centre so the gallery capture is poster-quality.
   ───────────────────────────────────────────────────────────────────────── */
const MembraneStage = React.lazy(() => import('./MembraneStage'));
function IridescentMembraneHero(props) {
    const { rootRef, size, input, pointer, reducedMotion, filmThickness = 1.2, iridescence = 2, baseTint = '#0c0e16', flowSpeed = 0.09, scale = 2.8, rippleStrength = 1.0, rippleSpeed = 0.62, rippleWidth = 0.1, textShade = 0.35, transparent = false, } = props;
    const content = useContent(props);
    useHeroReady(props);
    const inputMode = input?.mode ?? 'pointer';
    const inputActive = !!input?.active;
    // UNCLAMPED normalized pointer. `input.x/y` are CLAMPED to the hero bounds, so
    // they freeze at 0/1 the moment the cursor leaves the hero — the wake would
    // stop tracking at the edge. The core exposes the raw window-level pointer on
    // `props.pointer` as pixel offsets from the hero's top-left (`pointer.px/py`),
    // which stay valid and CONTINUOUS even when the cursor is outside the hero
    // (they go <0 or >size). Normalising by `size` gives a 0..1(-ish) coordinate
    // that crosses the hero boundary smoothly, so the wake keeps following the
    // true cursor past the edge. Fall back to the clamped input only when the raw
    // pointer/size aren't available yet (e.g. before first layout).
    const w = size?.width || 0;
    const h = size?.height || 0;
    const havePx = typeof pointer?.px === 'number' && typeof pointer?.py === 'number' && w > 0 && h > 0;
    const rawX = havePx ? pointer.px / w : (typeof input?.x === 'number' ? input.x : 0.5);
    const rawY = havePx ? pointer.py / h : (typeof input?.y === 'number' ? input.y : 0.5);
    // "ambient" = static BY DESIGN (reduced motion or a non-interactive mode): the
    // stage runs its autonomous showcase wake near the anchor. This is distinct
    // from "the interactive pointer simply hasn't arrived yet" — in that case the
    // membrane must rest calm with NO phantom ripple and NO wake until the real
    // pointer becomes active (see the fly-in fix in MembraneStage).
    //
    // We gate the live wake on `active` ONLY (not `active && over`). Because the
    // unclamped pointer is CONTINUOUS across the hero boundary, crossing in/out no
    // longer produces a position jump, so the `over` gate is no longer needed to
    // prevent a re-entry fly-in — and dropping it lets the wake keep tracking the
    // cursor when it's outside the hero bounds, which is what the user wants.
    const inputLive = inputActive;
    const ambient = !!reducedMotion || inputMode === 'none';
    const isStatic = ambient || !inputLive;
    const stageProps = {
        rootRef,
        size,
        pointerX: rawX,
        pointerY: rawY,
        inputActive: inputLive,
        isStatic,
        ambient,
        reducedMotion: !!reducedMotion,
        filmThickness: Number(filmThickness),
        iridescence: Number(iridescence),
        baseTint: typeof baseTint === 'string' ? baseTint : '#0c0e16',
        flowSpeed: Number(flowSpeed),
        scale: Number(scale),
        rippleStrength: Number(rippleStrength),
        rippleSpeed: Number(rippleSpeed),
        rippleWidth: Number(rippleWidth),
        textShade: Number(textShade),
        transparent: !!transparent,
    };
    return (_jsxs(_Fragment, { children: [_jsx("crazygl-stage", { style: { background: transparent ? 'transparent' : baseTint }, children: _jsx(React.Suspense, { fallback: null, children: _jsx(MembraneStage, { ...stageProps }) }) }), _jsx("crazygl-content", { children: content.node })] }));
}
export default function IridescentMembrane(props) {
    return _jsx(CrazyGLWrapper, { hero: IridescentMembraneHero, metadata: metadata, ...props });
}
export { metadata };
