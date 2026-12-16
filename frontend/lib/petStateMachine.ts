export type PetState =
  | "idle"
  | "blink"
  | "thinking"
  | "thinking_insight"
  | "belly"
  | "headpat"
  | "happy"
  | "run_left"
  | "run_right"
  | "run_brake_left"
  | "run_brake_right"
  | "jump"
  | "sleep_enter"
  | "sleep_hold"
  | "wake";

export type PetHitZone = "head" | "belly" | "legs";

export interface PetFrame {
  src: string;
  durationMs: number;
  offsetY?: number;
}

export const PET_PRIORITY: Record<PetState, number> = {
  run_left: 100,
  run_right: 100,
  run_brake_left: 95,
  run_brake_right: 95,
  jump: 80,
  headpat: 70,
  belly: 70,
  happy: 55,
  thinking_insight: 50,
  thinking: 40,
  wake: 35,
  sleep_enter: 20,
  sleep_hold: 20,
  blink: 15,
  idle: 10,
};

export const PET_SEQUENCES: Record<PetState, PetFrame[]> = {
  idle: [{ src: "/pet/idle/open.webp", durationMs: 2400 }],
  blink: [
    { src: "/pet/idle/open.webp", durationMs: 90 },
    { src: "/pet/idle/blink_half.webp", durationMs: 65 },
    { src: "/pet/idle/blink_closed.webp", durationMs: 100 },
    { src: "/pet/idle/blink_half.webp", durationMs: 65 },
    { src: "/pet/idle/open.webp", durationMs: 100 },
  ],
  thinking: [
    { src: "/pet/thinking/enter.webp", durationMs: 200 },
    { src: "/pet/thinking/loop.webp", durationMs: 900 },
  ],
  thinking_insight: [
    { src: "/pet/thinking/insight.webp", durationMs: 280 },
    { src: "/pet/idle/open.webp", durationMs: 180 },
  ],
  belly: [
    { src: "/pet/belly/01.webp", durationMs: 140 },
    { src: "/pet/belly/02.webp", durationMs: 250 },
    { src: "/pet/belly/03.webp", durationMs: 500 },
    { src: "/pet/belly/02.webp", durationMs: 180 },
    { src: "/pet/idle/open.webp", durationMs: 180 },
  ],
  headpat: [
    { src: "/pet/headpat/01.webp", durationMs: 150 },
    { src: "/pet/headpat/02.webp", durationMs: 450 },
    { src: "/pet/headpat/03.webp", durationMs: 500 },
    { src: "/pet/idle/open.webp", durationMs: 200 },
  ],
  happy: [
    { src: "/pet/happy/01.webp", durationMs: 180 },
    { src: "/pet/happy/02.webp", durationMs: 250 },
    { src: "/pet/happy/03.webp", durationMs: 300 },
    { src: "/pet/happy/04.webp", durationMs: 350 },
    { src: "/pet/idle/open.webp", durationMs: 180 },
  ],
  run_left: [
    { src: "/pet/run/left/01.webp", durationMs: 120 },
    { src: "/pet/run/left/02.webp", durationMs: 100 },
    { src: "/pet/run/left/03.webp", durationMs: 100 },
    { src: "/pet/run/left/04.webp", durationMs: 100 },
    { src: "/pet/run/left/05.webp", durationMs: 100 },
  ],
  run_right: [
    { src: "/pet/run/right/01.webp", durationMs: 120 },
    { src: "/pet/run/right/02.webp", durationMs: 100 },
    { src: "/pet/run/right/03.webp", durationMs: 100 },
    { src: "/pet/run/right/04.webp", durationMs: 100 },
    { src: "/pet/run/right/05.webp", durationMs: 100 },
  ],
  run_brake_left: [
    { src: "/pet/run/left/06.webp", durationMs: 180 },
    { src: "/pet/idle/open.webp", durationMs: 120 },
  ],
  run_brake_right: [
    { src: "/pet/run/right/06.webp", durationMs: 180 },
    { src: "/pet/idle/open.webp", durationMs: 120 },
  ],
  jump: [
    { src: "/pet/jump/01.webp", durationMs: 120, offsetY: 0 },
    { src: "/pet/jump/02.webp", durationMs: 80, offsetY: -4 },
    { src: "/pet/jump/03.webp", durationMs: 100, offsetY: -18 },
    { src: "/pet/jump/04.webp", durationMs: 110, offsetY: -26 },
    { src: "/pet/jump/05.webp", durationMs: 100, offsetY: -16 },
    { src: "/pet/jump/06.webp", durationMs: 90, offsetY: 0 },
    { src: "/pet/jump/07.webp", durationMs: 120, offsetY: -3 },
    { src: "/pet/jump/08.webp", durationMs: 160, offsetY: 0 },
  ],
  sleep_enter: [
    { src: "/pet/sleep/01.webp", durationMs: 300 },
    { src: "/pet/sleep/02.webp", durationMs: 700 },
    { src: "/pet/sleep/03.webp", durationMs: 650 },
    { src: "/pet/sleep/04.webp", durationMs: 600 },
    { src: "/pet/sleep/05.webp", durationMs: 850 },
  ],
  sleep_hold: [{ src: "/pet/sleep/06.webp", durationMs: 2400 }],
  wake: [
    { src: "/pet/sleep/05.webp", durationMs: 120 },
    { src: "/pet/sleep/02.webp", durationMs: 130 },
    { src: "/pet/sleep/01.webp", durationMs: 150 },
  ],
};

export const ALL_PET_SPRITES: string[] = Array.from(
  new Set(Object.values(PET_SEQUENCES).flatMap((seq) => seq.map((f) => f.src)))
);

export function resolvePetHitZone(relY: number): PetHitZone {
  if (relY < 0.4) return "head";
  if (relY < 0.7) return "belly";
  return "legs";
}

export function computeRunFrameDurationMs(speedPxPerSec: number): number {
  const abs = Math.abs(speedPxPerSec);
  if (abs <= 150) return 160;
  if (abs < 450) return 105;
  return 78;
}

export function canInterruptPetState(current: PetState, next: PetState): boolean {
  if (current === next) return true;
  return PET_PRIORITY[next] >= PET_PRIORITY[current];
}
