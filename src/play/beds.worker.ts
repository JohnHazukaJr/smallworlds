import { makeBed, type Bed } from './beds';

/** Making a sound takes a few tenths of a second, which the page would stand still for. */
self.onmessage = (e: MessageEvent<Bed>) => {
  const sound = makeBed(e.data);
  self.postMessage(sound, { transfer: sound.ears.map((ear) => ear.buffer) });
};
