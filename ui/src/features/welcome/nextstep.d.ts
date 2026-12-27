// nextstepjs names only its whole in "exports", and that also loads its Next.js half. vite.config.ts points nextstep/ at the two files we use.
declare module 'nextstep/NextStepReact.js' {
  import type { ComponentType, CSSProperties, ReactNode } from 'react';
  export interface Stop { icon: ReactNode; title: string; content: ReactNode; selector: string; side?: string; pointerPadding?: number; pointerRadius?: number; disableInteraction?: boolean; selectorRetryAttempts?: number; cardOffset?: number }
  export interface CardProps { step: Stop; currentStep: number; totalSteps: number; nextStep: () => void; prevStep: () => void; skipTour?: () => void; arrow: ReactNode }
  const NextStepReact: ComponentType<{
    children?: ReactNode; steps: { tour: string; steps: Stop[] }[]; cardComponent?: ComponentType<CardProps>; cardTransition?: object; arrowStyle?: CSSProperties; shadowRgb?: string; shadowOpacity?: string;
    overlayZIndex?: number; navigationAdapter?: () => { push: (path: string) => void; getCurrentPath: () => string }; clickThroughOverlay?: boolean; disableConsoleLogs?: boolean; noInViewScroll?: boolean; scrollToTop?: boolean; onStepChange?: (step: number, tour: string | null) => void; onComplete?: (tour: string | null) => void; onSkip?: (step: number, tour: string | null) => void;
  }>;
  export default NextStepReact;
}
declare module 'nextstep/NextStepContext.js' {
  import type { ComponentType, ReactNode } from 'react';
  export const NextStepProvider: ComponentType<{ children?: ReactNode }>;
  export function useNextStep(): { currentStep: number; currentTour: string | null; isNextStepVisible: boolean; startNextStep: (tour: string) => void; closeNextStep: () => void; setCurrentStep: (step: number, delay?: number) => void };
}
declare module 'canvas-confetti' {
  const confetti: (options?: { particleCount?: number; spread?: number; startVelocity?: number; origin?: { x?: number; y?: number }; colors?: string[]; zIndex?: number; disableForReducedMotion?: boolean }) => Promise<undefined> | null;
  export default confetti;
}
