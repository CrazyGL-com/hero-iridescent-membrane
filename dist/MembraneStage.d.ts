import * as React from 'react';
export type MembraneStageProps = {
    rootRef: React.RefObject<HTMLElement | null>;
    size: {
        width: number;
        height: number;
        dpr: number;
    };
    pointerX: number;
    pointerY: number;
    inputActive: boolean;
    isStatic: boolean;
    ambient: boolean;
    reducedMotion: boolean;
    filmThickness: number;
    iridescence: number;
    baseTint: string;
    flowSpeed: number;
    scale: number;
    rippleStrength: number;
    rippleSpeed: number;
    rippleWidth: number;
    textShade: number;
    transparent: boolean;
};
export default function MembraneStage(props: MembraneStageProps): import("react/jsx-runtime").JSX.Element;
