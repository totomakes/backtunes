/** The audio code is large and browser-only, so it loads on demand, once. */
let loading: Promise<{ Tone: typeof import("tone"); Engine: typeof import("@/audio/engine").Engine }> | null = null;

export const loadSound = () =>
  (loading ??= Promise.all([import("tone"), import("@/audio/engine")]).then(([Tone, { Engine }]) => ({ Tone, Engine })));
