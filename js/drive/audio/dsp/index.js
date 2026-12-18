// Assembles the modular DSP suite for both direct Node execution and AudioWorklet Blob loading.
// No build step required: each DSP module exports a self-contained `defineX(K)` factory.

import { defineKernel } from './kernel.js';
import { defineSchema } from './schema.js';
import { definePowerUnit } from './powerunit.js';
import { defineChassis } from './chassis.js';
import { defineOpponents } from './opponents.js';
import { defineWeather } from './weather.js';
import { definePlace } from './place.js';
import { defineSynth } from './synth.js';

const BASE_MODULES = [
  defineKernel,
  defineSchema,
  definePowerUnit,
  defineChassis,
  defineOpponents,
  defineWeather,
  definePlace,
  defineSynth,
];

/** Build a live DSP namespace object `K` (usable in Node or main thread tests). */
export function createDsp(extraModules = []) {
  const K = {};
  for (const def of BASE_MODULES) def(K);
  for (const def of extraModules) if (typeof def === 'function') def(K);
  return K;
}

/** Generate the self-contained AudioWorkletProcessor script string for Blob URL registration. */
export function workletSource(extraModules = [], processorName = 'f1-drive-synth') {
  const defs = [...BASE_MODULES, ...extraModules].filter((f) => typeof f === 'function');
  const body = defs.map((fn) => `(${fn.toString()})(K);`).join('\n');
  return `'use strict';
const K = {};
${body}

class F1DriveWorkletProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const seed = (options && options.processorOptions && options.processorOptions.seed) || 2026;
    this.synth = new K.DriveSynth(sampleRate, seed);
    this.framesSinceMeter = 0;
    this.cpuSumMs = 0;
    this.cpuQuanta = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (!d) return;
      if (d.t === 'state' && d.v) {
        this.synth.setState(d.v);
      } else if (d.t === 'ev') {
        this.synth.handleEvent(d.c, d.a, d.b, d.x, d.y);
      } else if (d.t === 'evs' && d.list) {
        const list = d.list;
        for (let i = 0; i < list.length; i += 5) {
          this.synth.handleEvent(list[i], list[i + 1], list[i + 2], list[i + 3], list[i + 4]);
        }
      } else if (d.t === 'reset') {
        this.synth.reset();
      } else if (d.t === 'sync') {
        this.port.postMessage({ t: 'sync', id: d.id });
      } else if (d.t === 'ping') {
        this.port.postMessage({ t: 'stats', v: this.synth.stats(), cpuUs: this.cpuQuanta ? (this.cpuSumMs * 1000) / this.cpuQuanta : 0 });
      }
    };
  }

  process(inputs, outputs) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const outL = out[0];
    const outR = out.length > 1 ? out[1] : out[0];
    const n = outL.length;
    const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : 0;
    this.synth.render(outL, outR, n);
    if (t0 > 0) {
      this.cpuSumMs += performance.now() - t0;
      this.cpuQuanta++;
    }
    this.framesSinceMeter += n;
    if (this.framesSinceMeter >= 12000) {
      this.framesSinceMeter = 0;
      this.port.postMessage({
        t: 'meter',
        v: this.synth.stats(),
        cpuUs: this.cpuQuanta ? (this.cpuSumMs * 1000) / this.cpuQuanta : 0,
      });
      this.cpuSumMs = 0;
      this.cpuQuanta = 0;
    }
    return true;
  }
}

registerProcessor(${JSON.stringify(processorName)}, F1DriveWorkletProcessor);
`;
}
