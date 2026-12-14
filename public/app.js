'use strict';

const $ = id => document.getElementById(id);
const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const number = value => Number.isFinite(value) ? format.format(value) : '—';
const historySize = 60;
let samples = [];
let mode;
let paused = false;
let timer;
let pending;

function plot(key) {
  const canvas = $(key + 'Chart');
  const { width, height } = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  const style = getComputedStyle(canvas);
  const ink = style.getPropertyValue('--ink').trim();
  ctx.strokeStyle = style.getPropertyValue('--line-bright').trim();
  ctx.lineWidth = 1;
  for (let i = 1; i < 5; i++) {
    const y = i * height / 5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  const data = samples.map(sample => sample[key]);
  const present = data.filter(Number.isFinite);
  const peak = Math.max(0, ...present);
  $(key + 'Peak').textContent = present.length ? 'PEAK ' + number(peak) : '';
  ctx.lineWidth = 2;
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  let previous;
  data.forEach((value, i) => {
    if (!Number.isFinite(value)) { previous = undefined; return; }
    const x = 4 + (historySize - data.length + i) * (width - 8) / (historySize - 1);
    const y = height - 5 - (height - 12) * value / Math.max(1, peak);
    if (previous) {
      ctx.beginPath();
      ctx.moveTo(...previous);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
    if (!previous || i === data.length - 1) {
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    previous = [x, y];
  });
}

function draw() {
  plot('decode');
  plot('prefill');
}

function render() {
  const current = samples.at(-1) ?? {};
  for (const key of ['active', 'queued', 'evaluated', 'generated', 'decode', 'prefill']) {
    $(key).textContent = number(current[key]);
  }
  $('cached').textContent = number(current.cached) + ' TOKENS';
  $('cache').textContent = Number.isFinite(current.cache) ? number(current.cache * 100) + '%' : '—';
  $('meter').value = current.cache ?? 0;
  $('meter').hidden = !Number.isFinite(current.cache);
  draw();
}

function banner(kind, title, detail) {
  $('banner').dataset.source = kind;
  $('source').textContent = title;
  $('detail').textContent = detail;
}

async function poll() {
  const controller = new AbortController();
  pending = controller;
  try {
    const response = await fetch('/api/snapshot', {
      signal: controller.signal, credentials: 'omit', redirect: 'error', cache: 'no-store',
    });
    const data = await response.json();
    if (controller.signal.aborted) return;
    if (!response.ok || !data.samples.length) throw new Error();
    if (mode !== data.mode) samples = [];
    mode = data.mode;
    if (mode === 'demo') {
      samples = data.samples;
      banner('demo', 'SIMULATED DEMO', 'Generated numbers only. No model server is connected.');
    } else {
      samples = [...samples, ...data.samples].slice(-historySize);
      banner('local', 'LOCAL METRICS', 'Aggregate values from the configured loopback server.');
    }
    $('updated').textContent = 'Updated ' + new Date().toLocaleTimeString();
    render();
  } catch {
    if (controller.signal.aborted) return;
    samples = [];
    render();
    banner('error', 'UNAVAILABLE', 'Check the dashboard and the configured metrics endpoint. Retrying…');
    $('updated').textContent = '';
  } finally {
    if (pending === controller && !paused) timer = setTimeout(poll, 2000);
  }
}

$('pause').addEventListener('click', () => {
  paused = !paused;
  $('pause').setAttribute('aria-pressed', String(paused));
  $('pause').textContent = paused ? 'Resume' : 'Pause';
  $('pause').classList.toggle('is-paused', paused);
  clearTimeout(timer);
  if (paused) pending?.abort();
  else poll();
});
window.addEventListener('resize', draw);
poll();
