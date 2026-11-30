'use strict';

const $ = (selector) => document.querySelector(selector);
const mediaURL = (path) => 'assets/' + path;
const playIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7z"/></svg>';
const pauseIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';
const expandIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5"/></svg>';
const benchmarkViews = [];
const within = (root) => (selector) => root.querySelector(selector.startsWith('#') ? '[data-ui="' + selector.slice(1) + '"]' : selector);

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function showImage(src, alt, title, reference = false) {
  const dialog = $('#image-dialog');
  dialog.classList.toggle('reference-dialog', reference);
  $('#dialog-image').src = src;
  $('#dialog-image').alt = alt;
  $('#dialog-title').textContent = title;
  dialog.showModal();
}
$('#close-dialog').addEventListener('click', () => $('#image-dialog').close());
$('#image-dialog').addEventListener('click', (event) => {
  if (event.target === event.currentTarget) event.currentTarget.close();
});
document.querySelectorAll('[data-open-figure]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const img = btn.querySelector('img');
    showImage(img.getAttribute('src'), img.getAttribute('alt'), btn.dataset.openFigure || 'Figure');
  });
});

class SynchronizedPlayer {
  constructor(videos, duration, root) {
    this.$ = within(root);
    this.videos = videos;
    this.duration = duration;
    this.time = 0;
    this.running = false;
    this.loading = false;
    this.operation = 0;
    this.raf = 0;
    this.lastCorrection = 0;
    this.controller = new AbortController();
    this.master = videos.reduce((a, b) => Number(a.dataset.duration) > Number(b.dataset.duration) ? a : b);
    this.videos.forEach((video) => {
      video.addEventListener('waiting', () => {
        if (this.running && !video.seeking && !video.ended && video.readyState < 3) {
          const time = this.master.currentTime;
          this.pause();
          this.play(time);
        }
      }, {signal: this.controller.signal});
      video.addEventListener('error', () => {
        if (!this.controller.signal.aborted) {
          this.pause();
          this.status('A video could not load. Press Play in sync to retry.');
        }
      }, {signal: this.controller.signal});
      video.addEventListener('click', () => this.toggle(), {signal: this.controller.signal});
    });
    this.$('#timeline').max = String(duration);
    this.$('#timeline').disabled = false;
    this.updateUI();
    this.status('Ready to play');
  }
  status(text) { this.$('#player-status').textContent = text; }
  updateUI() {
    this.$('#timeline').value = String(this.time);
    this.$('#timeline').setAttribute('aria-valuetext', this.time.toFixed(2) + ' of ' + this.duration.toFixed(2) + ' seconds');
    this.$('#time-display').textContent = this.time.toFixed(2) + ' / ' + this.duration.toFixed(2) + ' s';
    const label = this.loading ? 'Loading…' : this.running ? 'Pause all' : this.time >= this.duration - .025 ? 'Replay in sync' : 'Play in sync';
    if (this.lastLabel !== label) {
      this.$('#play-all').innerHTML = (this.running ? pauseIcon : playIcon) + '<span>' + label + '</span>';
      this.$('#play-all').setAttribute('aria-label', label === 'Play in sync' ? 'Play all videos in sync' : label);
      this.lastLabel = label;
    }
    this.$('#play-all').disabled = this.loading;
    this.videos.forEach((video) => {
      const ended = this.time >= Number(video.dataset.duration) - .015;
      video.closest('.video-card').dataset.ended = String(ended);
    });
  }
  async ready(video) {
    if (video.readyState >= 3 && !video.seeking) return;
    video.preload = 'auto';
    if (video.error) { video.load(); }
    await new Promise((resolve, reject) => {
      const signal = this.controller.signal;
      const clean = () => {
        clearTimeout(timer);
        video.removeEventListener('canplay', success);
        video.removeEventListener('error', failure);
        signal.removeEventListener('abort', failure);
      };
      const success = () => { clean(); resolve(); };
      const failure = () => { clean(); reject(new Error('Video unavailable')); };
      const timer = setTimeout(failure, 25000);
      video.addEventListener('canplay', success, {once: true});
      video.addEventListener('error', failure, {once: true});
      signal.addEventListener('abort', failure, {once: true});
      if (video.readyState >= 3 && !video.seeking) success();
      else if (video.readyState === 0) video.load();
    });
  }
  async seekVideo(video, time) {
    const duration = Number.isFinite(video.duration) ? video.duration : Number(video.dataset.duration);
    const target = Math.max(0, Math.min(time, duration - .001));
    if (Math.abs(video.currentTime - target) < .009 && !video.seeking) return;
    await new Promise((resolve, reject) => {
      const signal = this.controller.signal;
      const clean = () => { clearTimeout(timer); video.removeEventListener('seeked', done); signal.removeEventListener('abort', fail); };
      const done = () => { clean(); resolve(); };
      const fail = () => { clean(); reject(new Error('Seek interrupted')); };
      const timer = setTimeout(fail, 15000);
      video.addEventListener('seeked', done, {once:true});
      signal.addEventListener('abort', fail, {once:true});
      video.currentTime = target;
    });
  }
  halt() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.videos.forEach((v) => v.pause());
  }
  pause() {
    if (this.running) this.time = Math.min(this.master.currentTime, this.duration);
    this.operation++;
    this.loading = false;
    this.halt();
    this.updateUI();
    this.status('Paused · All videos synchronized');
  }
  async move(time, playAfter) {
    const operation = ++this.operation;
    this.halt();
    this.time = Math.max(0, Math.min(time, this.duration));
    this.loading = true;
    this.updateUI();
    this.status('Loading videos…');
    try {
      await Promise.all(this.videos.map((video) => this.ready(video)));
      if (operation !== this.operation) return;
      await Promise.all(this.videos.map((video) => this.seekVideo(video, this.time)));
      if (operation !== this.operation) return;
      if (playAfter) {
        const active = this.videos.filter((v) => this.time < Number(v.dataset.duration) - .015);
        await Promise.all(active.map((video) => video.play()));
        if (operation !== this.operation) { this.videos.forEach((v) => v.pause()); return; }
        this.running = true;
        this.status('Playing in sync');
        this.raf = requestAnimationFrame((stamp) => this.tick(stamp));
      } else this.status('Paused · All videos synchronized');
      this.loading = false;
      this.updateUI();
    } catch (error) {
      if (operation !== this.operation || this.controller.signal.aborted) return;
      this.halt();
      this.loading = false;
      this.updateUI();
      this.status('Playback could not start. Press Play in sync to retry.');
    }
  }
  play(time = this.time) { return this.move(time >= this.duration - .025 ? 0 : time, true); }
  toggle() { if (this.running) this.pause(); else if (!this.loading) this.play(); }
  tick(stamp) {
    if (!this.running) return;
    this.time = Math.min(this.master.currentTime, this.duration);
    if (this.master.ended || this.time >= this.duration - .012) {
      this.time = this.duration;
      this.halt();
      this.updateUI();
      this.status('Playback complete');
      if (this.$('#loop').checked) this.play(0);
      return;
    }
    if (stamp - this.lastCorrection > 100) {
      this.lastCorrection = stamp;
      this.videos.forEach((video) => {
        if (video === this.master || video.seeking || this.time >= Number(video.dataset.duration) - .035) return;
        if (Math.abs(video.currentTime - this.time) > .10) video.currentTime = this.time;
      });
    }
    this.updateUI();
    this.raf = requestAnimationFrame((next) => this.tick(next));
  }
  destroy() {
    this.operation++;
    this.halt();
    this.controller.abort();
    this.videos.forEach((video) => { video.removeAttribute('src'); video.load(); });
  }
}

// Reference indices follow the palette baked into the GroupRefBench track overlays.
const referenceColors = ['#1676e8', '#956db0', '#cf4469', '#26a28e', '#c88919',
  '#4b93cb', '#aa54bc', '#a67645', '#d86c21', '#4f8065'];

function renderCase(view) {
  const {group, root, caseIndex} = view;
  const $ = within(root);
  clearTimeout(view.seekTimer);
  view.resumeAfterSeek = false;
  if (view.player) view.player.destroy();
  const item = group.cases[caseIndex];
  const refs = $('#references'); refs.replaceChildren();
  item.refs.forEach((ref, index) => {
    const figure = node('figure','reference-card');
    figure.style.setProperty('--person-color', referenceColors[index]);
    const button = node('button'); button.type = 'button'; button.setAttribute('aria-label','Enlarge ' + ref.label);
    const img = node('img'); img.src = mediaURL(ref.src); img.alt = ref.alt; img.width = ref.width; img.height = ref.height;
    button.append(img); button.addEventListener('click', () => showImage(img.src, img.alt, ref.label, true));
    const caption = group.id === 'grouprefbench' ? ref.label + ' · R' + (index + 1) : ref.label;
    figure.append(button,node('figcaption','',caption)); refs.append(figure);
  });
  const prompt = $('#case-prompt'); prompt.replaceChildren();
  const parts = item.prompt.split(/(@Image\s+\d+)/g);
  for (const part of parts) {
    const match = /^@Image\s+(\d+)$/.exec(part);
    if (match && item.refs[Number(match[1]) - 1]) {
      const mark = node('mark', '', part);
      mark.style.setProperty('--person-color', referenceColors[Number(match[1]) - 1]);
      prompt.append(mark);
    } else {
      prompt.append(document.createTextNode(part));
    }
  }
  const grid = $('#video-grid'); grid.replaceChildren(); grid.classList.toggle('five-models',item.videos.length === 5);
  const videos = [];
  item.videos.forEach((entry) => {
    const card = node('article','video-card' + (entry.ours ? ' ours' : '')); card.dataset.model = entry.model;
    const label = node('div','video-label'); label.append(node('span','',entry.label));
    if (entry.ours) label.append(node('span','ours-badge','Ours'));
    const stage = node('div','video-stage');
    const video = node('video'); video.src = mediaURL(entry.src); video.poster = mediaURL(entry.poster); video.muted = true; video.defaultMuted = true; video.playsInline = true; video.preload = 'none'; video.dataset.duration = String(entry.duration); video.setAttribute('aria-label',entry.label + ' generated video'); video.setAttribute('playsinline',''); video.setAttribute('muted',''); video.width = entry.width; video.height = entry.height;
    const expand = node('button','fullscreen-button'); expand.type = 'button'; expand.innerHTML = expandIcon; expand.setAttribute('aria-label','Full screen: ' + entry.label);
    expand.addEventListener('click', async () => { try { if (video.requestFullscreen) await video.requestFullscreen(); else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen(); } catch {} });
    stage.append(video,node('span','ended-badge','Ended'),expand); card.append(label,stage); grid.append(card); videos.push(video);
  });
  const pages = $('#video-pages');
  pages.replaceChildren();
  const cards = Array.from(grid.children);
  const pageSize = 6;
  if (cards.length > pageSize) {
    // Keep the base model and our result together on the opening comparison.
    const featured = cards.filter(card => card.dataset.model === 'h3_base' || card.classList.contains('ours'));
    const others = cards.filter(card => !featured.includes(card));
    const split = pageSize - featured.length;
    const ordered = [...others.slice(0, split), ...featured, ...others.slice(split)];
    grid.append(...ordered);
    const showPage = (page) => {
      ordered.forEach((card, i) => { card.hidden = Math.floor(i / pageSize) !== page; });
      Array.from(pages.children).forEach((button, i) => button.setAttribute('aria-pressed', String(i === page)));
    };
    for (let start = 0; start < ordered.length; start += pageSize) {
      const page = start / pageSize;
      const end = Math.min(start + pageSize, ordered.length);
      const button = node('button', '', 'Models ' + (start + 1) + (end > start + 1 ? '–' + end : ''));
      button.type = 'button';
      button.addEventListener('click', () => showPage(page));
      pages.append(button);
    }
    showPage(0);
  }
  const missing = $('#missing-note'); missing.hidden = !item.missingModels.length;
  missing.textContent = item.missingModels.length ? 'Results unavailable for this case: ' + item.missingModels.join(', ') + '.' : '';
  view.player = new SynchronizedPlayer(videos,item.duration,root);
  root.querySelectorAll('.case-option').forEach((button,i) => button.setAttribute('aria-pressed',String(i === caseIndex)));
  $('#comparison-panel').dataset.case = item.id;
}

function mountBenchmark(group, index, container = $('#benchmarks')) {
  const isMetric = group.id === 'metric-examples';
  const root = node('section','benchmark-section');
  root.id = group.id;
  root.setAttribute('aria-labelledby',group.id + '-title');
  const heading = node('div','benchmark-heading');
  const title = node('h3','',index === 0 ? 'GroupRefBench' : 'OpenS2V-Eval');
  title.id = group.id + '-title';
  if (isMetric) {
    root.setAttribute('aria-labelledby', 'metrics-title');
  } else {
    heading.append(title);
    root.append(heading);
  }
  root.append($('#benchmark-template').content.cloneNode(true));
  container.append(root);
  const view = {root,group,caseIndex:0,player:null,seekTimer:null,resumeAfterSeek:false};
  benchmarkViews.push(view);
  const query = within(root);
  const timeline = query('#timeline');
  timeline.id = group.id + '-timeline';
  root.querySelector('label[for="timeline"]').htmlFor = timeline.id;
  const selector = query('#case-selector');
  selector.style.setProperty('--case-count',group.cases.length);
  group.cases.forEach((item,i) => {
    const button = node('button','case-option'); button.type = 'button'; button.setAttribute('aria-pressed',String(i === 0));
    const image = node('img'); image.src = mediaURL((item.videos.find((v) => v.ours) || item.videos[0]).poster); image.alt = ''; image.loading = 'lazy';
    const text = node('strong','',item.title);
    button.append(image,text); button.addEventListener('click', () => { view.caseIndex = i; renderCase(view); }); selector.append(button);
  });
  query('#play-all').addEventListener('click', () => view.player && view.player.toggle());
  query('#restart').addEventListener('click', () => view.player && view.player.play(0));
  timeline.addEventListener('pointerdown', () => { if (view.player) { view.resumeAfterSeek = view.player.running; view.player.pause(); } });
  timeline.addEventListener('input', (event) => {
    if (!view.player) return;
    const target = Number(event.target.value);
    if (view.player.running) { view.resumeAfterSeek = true; view.player.pause(); }
    clearTimeout(view.seekTimer);
    query('#time-display').textContent = target.toFixed(2) + ' / ' + view.player.duration.toFixed(2) + ' s';
    view.seekTimer = setTimeout(() => view.player.move(target,false),90);
  });
  timeline.addEventListener('change', (event) => {
    clearTimeout(view.seekTimer);
    if (view.player) view.player.move(Number(event.target.value),view.resumeAfterSeek);
    view.resumeAfterSeek = false;
  });
  renderCase(view);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) benchmarkViews.forEach((view) => { if (view.player && view.player.running) view.player.pause(); });
});
if ($('#benchmarks') && window.supplementaryVideos) {
  window.supplementaryVideos.groups.forEach((group, index) => mountBenchmark(group, index));
  mountBenchmark(window.supplementaryVideos.metricExamples, 0, $('#metric-panels'));
}
