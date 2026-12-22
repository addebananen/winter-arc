// Every sound in src/sfx.js builds without errors and with finite, gentle levels, on a stand-in audio context.
import test from 'node:test';
import assert from 'node:assert/strict';
import {voices} from '../src/sfx.js';

function fakeContext() {
  const peaks = [];
  const param = () => { const p = {value: 0, setValueAtTime(v) { assert.ok(Number.isFinite(v)); }, linearRampToValueAtTime(v) { assert.ok(Number.isFinite(v)); peaks.push(v); }, exponentialRampToValueAtTime(v) { assert.ok(Number.isFinite(v) && v > 0, 'exponential ramps need a value above 0'); }}; return p; };
  const node = extra => ({connect() {}, ...extra});
  const ac = {
    sampleRate: 8000, currentTime: 0, peaks,
    createGain: () => node({gain: param()}),
    createOscillator: () => node({type: 'sine', frequency: param(), detune: param(), start() {}, stop() {}}),
    createBiquadFilter: () => node({type: 'lowpass', frequency: param(), Q: param()}),
    createBufferSource: () => node({buffer: null, start() {}, stop() {}}),
    createBuffer: (ch, len, sr) => ({sampleRate: sr, getChannelData: () => new Float32Array(len)}),
    createConvolver: () => node({buffer: null}),
  };
  return ac;
}

test('every sound plays on a stand-in context and stays below clipping', () => {
  for (const [name, voice] of Object.entries(voices)) {
    const ac = fakeContext();
    voice({ac, dry: {}, wet: {}}, 0, {});
    assert.ok(ac.peaks.length > 0, name + ' makes a sound');
    assert.ok(Math.max(...ac.peaks) <= .8, name + ' is not too loud');
  }
});

test('interface sounds are quieter than rewards', () => {
  const loudest = name => { const ac = fakeContext(); voices[name]({ac, dry: {}, wet: {}}, 0, {}); return Math.max(...ac.peaks); };
  for (const quiet of ['tap', 'toggle', 'notify']) assert.ok(loudest(quiet) < loudest('pop'), quiet + ' sits under a check-in');
});
