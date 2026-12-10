import test from 'node:test';
import assert from 'node:assert/strict';
import { auditPlan, sampleTimesFromTiming, parseCaptionBand, auditBoxes, formatFinding } from './audit_frames.mjs';

const frame = { width: 1920, height: 1080 }, captionBand = { x: 120, y: 870, width: 1680, height: 120 };
const box = (label, x, y, width, height, extra = {}) => ({ label, rect: { x, y, width, height }, allowOverlap: false, inCaptions: false, ...extra });
const kinds = boxes => auditBoxes({ boxes, frame, captionBand }).map(finding => finding.detail ? `${finding.kind}:${finding.detail}` : finding.kind);

test('timing samples sit 0.1 s before each sentence end, clamped to the film', () => {
  const timing = { sentences: [{ id: 's01-01', end: 0.05 }, { id: 's01-02', end: 2.5 }, { id: 's02-01', end: 9.4 }] };
  assert.deepEqual(sampleTimesFromTiming(timing, 9), [
    { time: 0, sentence: 's01-01' }, { time: 2.4, sentence: 's01-02' }, { time: 9, sentence: 's02-01' }]);
  for (const bad of [{}, { sentences: [] }, { sentences: [{ id: 's01-01', end: 'soon' }] }]) assert.throws(() => sampleTimesFromTiming(bad, 9));
});

test('caption band parses four finite values', () => {
  assert.deepEqual(parseCaptionBand('120,870,1680,120'), captionBand);
  for (const bad of ['120,870,1680', '120,870,1680,0', '-1,870,1680,120', 'a,b,c,d', '1,2,3,4,5']) assert.throws(() => parseCaptionBand(bad));
});

test('a clean frame has no findings', () => {
  assert.deepEqual(kinds([box('a', 100, 100, 300, 50), box('b', 500, 100, 300, 50), box('c', 1500, 700, 420, 170)]), []);
});

test('clipping is flagged on every frame edge beyond 0.5 px', () => {
  assert.deepEqual(kinds([box('left', -1, 100, 50, 20)]), ['clip:left']);
  assert.deepEqual(kinds([box('top', 100, -1, 50, 20)]), ['clip:top']);
  assert.deepEqual(kinds([box('right', 1871, 100, 50, 20)]), ['clip:right']);
  assert.deepEqual(kinds([box('bottom', 10, 1061, 50, 20)]), ['clip:bottom']);
  assert.deepEqual(kinds([box('corner', -5, -5, 2000, 30)]), ['clip:left+top+right']);
  assert.deepEqual(kinds([box('edge', -0.5, -0.4, 1920.9, 50)]), []);
});

test('text entering the caption band is flagged beyond 0.5 px', () => {
  assert.deepEqual(kinds([box('low', 400, 860, 200, 20)]), ['caption']);
  assert.deepEqual(kinds([box('touch', 400, 840, 200, 30.5)]), []);
  assert.deepEqual(kinds([box('beside', 0, 900, 119.5, 20)]), []);
});

test('text overlap needs more than 1 px in both directions', () => {
  assert.deepEqual(kinds([box('a', 100, 100, 200, 40), box('b', 250, 120, 200, 40)]), ['overlap']);
  assert.deepEqual(kinds([box('a', 100, 100, 200, 40), box('b', 299, 100, 200, 40)]), []);
  assert.deepEqual(kinds([box('a', 100, 100, 200, 40), box('b', 100, 139, 200, 40)]), []);
  assert.deepEqual(kinds([box('a', 100, 100, 200, 40), box('b', 298, 138, 200, 40)]), ['overlap']);
});

test('data-layout-allow-overlap exempts a pair but keeps the other checks', () => {
  assert.deepEqual(kinds([box('a', 100, 100, 200, 40), box('b', 150, 110, 200, 40, { allowOverlap: true })]), []);
  assert.deepEqual(kinds([box('a', -10, 100, 200, 40, { allowOverlap: true }), box('b', 150, 110, 200, 40)]), ['clip:left']);
});

test('caption text is excluded from every check', () => {
  assert.deepEqual(kinds([box('line', 600, 900, 700, 60, { inCaptions: true }), box('twin', 600, 900, 700, 60, { inCaptions: true })]), []);
});

test('findings name the time, sentence, kind and boxes', () => {
  const [finding] = auditBoxes({ boxes: [box('#s01-total "3 minutes"', 1900, 10, 40, 20)], frame, captionBand });
  assert.equal(formatFinding({ time: 2.4, sentence: 's01-02' }, finding), 't=2.400 s01-02 clip(right) #s01-total "3 minutes" [1900.0,10.0,40.0,20.0]');
  assert.equal(formatFinding({ time: 1 }, finding).startsWith('t=1.000 clip(right)'), true);
});

test('the command takes exactly one time source', () => {
  const plan = auditPlan(['--project', '/tmp/film', '--timing', 'timing.json', '--caption-band', '0,900,1920,100']);
  assert.equal(plan.page, process.env.PAGE || 'index.html');
  assert.equal(plan.times, null);
  assert.deepEqual(plan.captionBand, { x: 0, y: 900, width: 1920, height: 100 });
  assert.deepEqual(auditPlan(['--project', '/tmp/film', '--every', '1', '0', '2']).times, [0, 1, 2]);
  assert.deepEqual(auditPlan(['--project', '/tmp/film', '--page', 'b.html', '0.5']).times, [0.5]);
  assert.throws(() => auditPlan(['--project', '/tmp/film', '--timing', 't.json', '1']), /choose/);
  assert.throws(() => auditPlan(['--project', '/tmp/film', '--timing', 't.json', '--every', '1', '0', '2']), /choose/);
  assert.throws(() => auditPlan(['--project', '/tmp/film']), /--timing/);
  assert.throws(() => auditPlan(['--project', '/tmp/film', '--sheets', '1']), /unexpected/);
  assert.throws(() => auditPlan(['--project', '/tmp/film', '--caption-band', '1,2,3', '1']), /caption-band/);
  assert.throws(() => auditPlan(['1']), /--project/);
});
