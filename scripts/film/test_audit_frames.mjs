import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditPlan,
  sampleTimesFromTiming,
  parseCaptionBand,
  auditBoxes,
  formatFinding,
  filterOpacity,
  isSvgPaintVisible,
  validCaptionRect,
} from './audit_frames.mjs';

const frame = { width: 1920, height: 1080 }, captionBand = { x: 120, y: 870, width: 1680, height: 120 };
const box = (label, x, y, width, height, extra = {}) => ({ label, rect: { x, y, width, height }, allowOverlap: false, inCaptions: false, ...extra });
const kinds = boxes => auditBoxes({ boxes, frame, captionBand }).map(finding => finding.detail ? `${finding.kind}:${finding.detail}` : finding.kind);

test('timing samples sit 0.1 s before each sentence end, clamped to the film', () => {
  const timing = { sentences: [{ id: 's01-01', end: 0.05 }, { id: 's01-02', end: 2.5 }, { id: 's02-01', end: 9.4 }] };
  assert.deepEqual(sampleTimesFromTiming(timing, 9), [
    { time: 0, sentence: 's01-01' }, { time: 2.4, sentence: 's01-02' }, { time: 9, sentence: 's02-01' }]);
  for (const bad of [
    {},
    { sentences: [] },
    { sentences: [{ id: 's01-01', end: 'soon' }] },
    { sentences: [{ id: 's01-01', end: null }] },
    { sentences: [{ id: 's01-01', end: '' }] },
    { sentences: [{ id: 's01-01', end: false }] },
    { sentences: [{ id: 's01-01', end: -1 }] },
  ]) assert.throws(() => sampleTimesFromTiming(bad, 9));
});

test('caption band parses four non-empty finite values', () => {
  assert.deepEqual(parseCaptionBand('120,870,1680,120'), captionBand);
  for (const bad of ['', ',,100,100', '120,870,1680', '120,870,1680,0', '-1,870,1680,120', 'a,b,c,d', '1,2,3,4,5']) {
    assert.throws(() => parseCaptionBand(bad), bad);
  }
});

test('filterOpacity folds CSS filter opacity() functions including percentages', () => {
  assert.equal(filterOpacity('none'), 1);
  assert.equal(filterOpacity(''), 1);
  assert.equal(filterOpacity('opacity(0)'), 0);
  assert.equal(filterOpacity('opacity(0.25)'), 0.25);
  assert.equal(filterOpacity('blur(2px) opacity(50%) brightness(1.1)'), 0.5);
  assert.equal(filterOpacity('opacity(0.5) opacity(50%)'), 0.25);
});

test('isSvgPaintVisible skips unpainted fill=none tspans without stroke', () => {
  assert.equal(isSvgPaintVisible({ fill: 'rgb(20, 20, 20)', fillOpacity: '1', stroke: 'none', strokeOpacity: '1', strokeWidth: '0px' }), true);
  assert.equal(isSvgPaintVisible({ fill: 'none', fillOpacity: '1', stroke: 'none', strokeOpacity: '1', strokeWidth: '0px' }), false);
  assert.equal(isSvgPaintVisible({ fill: 'rgb(20, 20, 20)', fillOpacity: '0', stroke: 'none', strokeOpacity: '1', strokeWidth: '0px' }), false);
  assert.equal(isSvgPaintVisible({ fill: 'none', fillOpacity: '1', stroke: 'rgb(20, 20, 20)', strokeOpacity: '1', strokeWidth: '2px' }), true);
  assert.equal(isSvgPaintVisible({ fill: 'none', fillOpacity: '1', stroke: 'rgb(20, 20, 20)', strokeOpacity: '1', strokeWidth: '0px' }), false);
});

test('validCaptionRect rejects missing, display:none, or zero-sized #captions', () => {
  assert.deepEqual(validCaptionRect(captionBand, 'flex'), captionBand);
  assert.equal(validCaptionRect(captionBand, 'none'), null);
  assert.equal(validCaptionRect({ x: 0, y: 0, width: 0, height: 100 }, 'block'), null);
  assert.equal(validCaptionRect({ x: 0, y: 0, width: 100, height: 0 }, 'block'), null);
  assert.equal(validCaptionRect(null, 'block'), null);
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

test('text entering the caption band is flagged beyond 0.5 px in both directions', () => {
  assert.deepEqual(kinds([box('low', 400, 860, 200, 20)]), ['caption']);
  assert.deepEqual(kinds([box('touch-y', 400, 840, 200, 30.5)]), []);
  assert.deepEqual(kinds([box('touch-x', 0, 900, 120.5, 20)]), []);
  assert.deepEqual(kinds([box('enter-x', 0, 900, 120.6, 20)]), ['caption']);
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

test('caption text is excluded from clip, caption and overlap checks', () => {
  assert.deepEqual(kinds([
    box('clipped-cap', -20, 900, 2000, 60, { inCaptions: true }),
    box('over-stage', 100, 100, 200, 40, { inCaptions: true }),
    box('stage', 100, 100, 200, 40),
  ]), []);
});

test('findings name the time, sentence, kind and boxes for clip, caption and overlap', () => {
  const [clip] = auditBoxes({ boxes: [box('#s01-total "3 minutes"', 1900, 10, 40, 20)], frame, captionBand });
  assert.equal(formatFinding({ time: 2.4, sentence: 's01-02' }, clip), 't=2.400 s01-02 clip(right) #s01-total "3 minutes" [1900.0,10.0,40.0,20.0]');
  assert.equal(formatFinding({ time: 1 }, clip).startsWith('t=1.000 clip(right)'), true);

  const [cap] = auditBoxes({ boxes: [box('"Low label"', 400, 860, 200, 20)], frame, captionBand });
  assert.equal(formatFinding({ time: 3.5 }, cap), 't=3.500 caption "Low label" [400.0,860.0,200.0,20.0]');

  const [ov] = auditBoxes({ boxes: [box('"A"', 100, 100, 200, 40), box('"B"', 150, 110, 200, 40)], frame, captionBand });
  assert.equal(formatFinding({ time: 4, sentence: 's02-01' }, ov), 't=4.000 s02-01 overlap "A" [100.0,100.0,200.0,40.0] x "B" [150.0,110.0,200.0,40.0]');
});

test('the command takes exactly one time source and rejects empty flags', () => {
  const plan = auditPlan(['--project', '/tmp/film', '--timing', 'timing.json', '--caption-band', '0,900,1920,100']);
  assert.equal(plan.page, process.env.PAGE || 'index.html');
  assert.equal(plan.times, null);
  assert.equal(plan.everyTo, null);
  assert.deepEqual(plan.captionBand, { x: 0, y: 900, width: 1920, height: 100 });
  const every = auditPlan(['--project', '/tmp/film', '--every', '1', '0', '2']);
  assert.deepEqual(every.times, [0, 1, 2]);
  assert.equal(every.everyTo, 2);
  assert.deepEqual(auditPlan(['--project', '/tmp/film', '--page', 'b.html', '0.5']).times, [0.5]);
  assert.throws(() => auditPlan(['--project', '/tmp/film', '--timing', 't.json', '1']), /choose/);
  assert.throws(() => auditPlan(['--project', '/tmp/film', '--timing', 't.json', '--every', '1', '0', '2']), /choose/);
  assert.throws(() => auditPlan(['--project', '/tmp/film', '--every', '1', '0', '2', '1']), /choose/);
  assert.throws(() => auditPlan(['--project', '/tmp/film', '--timing', '', '1']), /--timing/);
  assert.throws(() => auditPlan(['--project', '/tmp/film', '--caption-band', '', '1']), /caption-band/);
  assert.throws(() => auditPlan(['--project', '/tmp/film']), /--timing/);
  assert.throws(() => auditPlan(['--project', '/tmp/film', '--sheets', '1']), /unexpected/);
  assert.throws(() => auditPlan(['--project', '/tmp/film', '--caption-band', '1,2,3', '1']), /caption-band/);
  assert.throws(() => auditPlan(['1']), /--project/);
});
