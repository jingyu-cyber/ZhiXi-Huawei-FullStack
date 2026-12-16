import assert from "node:assert/strict";
import test from "node:test";
import { playBubblePopSound, playRocketWarpSound, type BubbleSoundVariant } from "./bubbleAudio.ts";

test("bubbleAudio: returns false safely when window/AudioContext is unavailable", () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  delete (globalThis as { window?: unknown }).window;
  try {
    assert.equal(playBubblePopSound("pop"), false);
    assert.equal(playBubblePopSound("chime"), false);
    assert.equal(playRocketWarpSound(), false);
  } finally {
    if (prevWindow !== undefined) {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

test("bubbleAudio: schedules oscillators for all 4 sound variants with AudioContext stub", () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const starts: number[] = [];
  const stops: number[] = [];
  let resumeCalls = 0;

  class StubAudioContext {
    state = "suspended";
    currentTime = 1.0;
    destination = {};
    resume() {
      resumeCalls += 1;
      this.state = "running";
      return Promise.resolve();
    }
    createOscillator() {
      return {
        type: "sine",
        frequency: {
          setValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {},
        start(t: number) {
          starts.push(t);
        },
        stop(t: number) {
          stops.push(t);
        },
      };
    }
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {},
      };
    }
  }

  (globalThis as { window?: unknown }).window = { AudioContext: StubAudioContext };
  try {
    const variants: BubbleSoundVariant[] = ["pop", "chime", "toggleOn", "toggleOff"];
    for (const v of variants) {
      assert.equal(playBubblePopSound(v), true);
    }
    assert.ok(resumeCalls >= 1);
    assert.equal(starts.length, 6);
    assert.equal(stops.length, 6);
  } finally {
    if (prevWindow !== undefined) {
      (globalThis as { window?: unknown }).window = prevWindow;
    } else {
      delete (globalThis as { window?: unknown }).window;
    }
  }
});
