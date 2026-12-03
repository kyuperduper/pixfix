/**
 * Right panel / mobile sheet controls: tab bar, slider groups, preset grid.
 * One instance per mount point (desktop panel + mobile sheet) kept in sync.
 */
import { SLIDER_GROUPS, PARAM_META, DEFAULT_PARAMS, ALL_SLIDERS } from '../core/adjustments.js';
import { PRESETS, presetsFor } from '../core/presets.js';

const TABS = [
  { id: 'face', label: 'AI 인물' },
  { id: 'grade', label: '색감·톤' },
  { id: 'presets', label: '프리셋' },
];

function fmt(key, value) {
  const meta = PARAM_META[key];
  const sign = meta.min < 0 && value > 0 ? '+' : '';
  return `${sign}${Math.round(value)}`;
}

export class Controls {
  constructor({ tabsEl, bodyEl, actions, compact = false }) {
    this.tabsEl = tabsEl;
    this.bodyEl = bodyEl;
    this.actions = actions;
    this.compact = compact;
    this.tab = 'face';
    this.photo = null;
    this.warpEnabled = false;
    this._tabButtons = new Map();
    this._rows = new Map();
    this._buildTabs();
    this.bodyEl.addEventListener('click', (e) => {
      const reset = e.target.closest('[data-reset-group]');
      if (reset) {
        this.actions.onResetGroup?.(reset.dataset.resetGroup);
        return;
      }
      const preset = e.target.closest('[data-preset]');
      if (preset) this.actions.onPreset?.(preset.dataset.preset);
    });
    this.bodyEl.addEventListener('input', (e) => {
      const input = e.target.closest('input[type="range"][data-key]');
      if (!input) return;
      const key = input.dataset.key;
      const value = Number(input.value);
      this.actions.onSliderInput?.(key, value);
      this._paintRow(key, value);
    });
    this.bodyEl.addEventListener('change', (e) => {
      const input = e.target.closest('input[type="range"][data-key]');
      if (!input) return;
      this.actions.onSliderCommit?.(input.dataset.key, Number(input.value));
    });
    this.bodyEl.addEventListener('dblclick', (e) => {
      const input = e.target.closest('input[type="range"][data-key]');
      if (input) this.actions.onSliderReset?.(input.dataset.key);
    });
  }

  _buildTabs() {
    this.tabsEl.innerHTML = '';
    for (const t of TABS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tab' + (t.id === this.tab ? ' active' : '');
      b.dataset.tab = t.id;
      b.innerHTML = `<span>${t.label}</span><span class="count" hidden></span>`;
      b.addEventListener('click', () => this.setTab(t.id));
      this.tabsEl.appendChild(b);
      this._tabButtons.set(t.id, b);
    }
  }

  setTab(id) {
    this.tab = id;
    for (const [key, btn] of this._tabButtons) btn.classList.toggle('active', key === id);
    this.render(this.photo);
  }

  setPhoto(photo, { warpEnabled = false } = {}) {
    this.photo = photo;
    this.warpEnabled = warpEnabled;
    this.render(photo);
  }

  /** Update tab change-count badges. */
  updateCounts(params) {
    const counts = { face: 0, grade: 0, presets: 0 };
    for (const s of ALL_SLIDERS) {
      const v = params?.[s.key] ?? DEFAULT_PARAMS[s.key];
      if (v === DEFAULT_PARAMS[s.key]) continue;
      counts[s.tab] += 1;
    }
    for (const [id, btn] of this._tabButtons) {
      const badge = btn.querySelector('.count');
      const n = counts[id] || 0;
      badge.hidden = n === 0;
      badge.textContent = id === 'presets' ? '' : String(n);
    }
  }

  render(photo) {
    this.bodyEl.innerHTML = '';
    this._rows.clear();
    if (!photo) {
      const p = document.createElement('p');
      p.className = 'noface-note';
      p.textContent = '사진을 불러오면 보정 항목이 나타납니다.';
      this.bodyEl.appendChild(p);
      return;
    }
    const hasFace = !!photo.hasFace;
    if (this.tab === 'presets') {
      this._renderPresets(photo, hasFace);
      return;
    }
    if (!hasFace && this.tab === 'face') {
      const note = document.createElement('p');
      note.className = 'noface-note';
      note.textContent = '얼굴을 찾지 못한 사진입니다. 인물 보정은 꺼지고 색감·톤 보정만 적용됩니다.';
      this.bodyEl.appendChild(note);
    }
    const groups = SLIDER_GROUPS.filter((g) => g.tab === this.tab);
    for (const group of groups) {
      const section = document.createElement('section');
      section.className = 'group';
      const head = document.createElement('div');
      head.className = 'group-head';
      head.innerHTML = `<h3>${group.title}</h3>`;
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'reset-group';
      reset.dataset.resetGroup = group.id;
      reset.textContent = '초기화';
      head.appendChild(reset);
      section.appendChild(head);
      if (group.hint) {
        const hint = document.createElement('p');
        hint.className = 'hint';
        hint.textContent = group.hint;
        section.appendChild(hint);
      }
      for (const slider of group.sliders) {
        const row = this._makeSlider(slider, photo, hasFace);
        section.appendChild(row);
      }
      this.bodyEl.appendChild(section);
    }
  }

  _makeSlider(slider, photo, hasFace) {
    const row = document.createElement('div');
    row.className = 'slider-row';
    row.dataset.row = slider.key;
    const top = document.createElement('div');
    top.className = 'slider-top';
    const label = document.createElement('label');
    label.textContent = slider.label;
    label.htmlFor = `s-${this.compact ? 'm' : 'd'}-${slider.key}`;
    const out = document.createElement('output');
    top.append(label, out);

    const input = document.createElement('input');
    input.type = 'range';
    input.id = label.htmlFor;
    input.min = String(slider.min);
    input.max = String(slider.max);
    input.step = '1';
    input.dataset.key = slider.key;
    input.setAttribute('aria-label', slider.label);

    const disabled = !hasFace && PARAM_META[slider.key].tab === 'face';
    input.disabled = disabled;

    row.append(top, input);
    this._rows.set(slider.key, { row, input, out });
    this._paintRow(slider.key, photo.params[slider.key] ?? DEFAULT_PARAMS[slider.key]);
    return row;
  }

  _paintRow(key, value) {
    const entry = this._rows.get(key);
    if (!entry) return;
    const meta = PARAM_META[key];
    entry.input.value = String(value);
    entry.out.textContent = fmt(key, value);
    entry.row.classList.toggle('changed', value !== DEFAULT_PARAMS[key]);
    const zero = ((0 - meta.min) / (meta.max - meta.min)) * 100;
    const pct = ((value - meta.min) / (meta.max - meta.min)) * 100;
    const a = Math.min(zero, pct);
    const b = Math.max(zero, pct);
    const color = value < 0 ? '#6ea8fe' : 'var(--accent)';
    entry.input.style.setProperty('--grad',
      `linear-gradient(90deg, #2a3141 0 ${a}%, ${color} ${a}% ${b}%, #2a3141 ${b}% 100%)`);
  }

  /** Push external param changes (preset, undo, paste) into the controls. */
  syncValues(params) {
    if (!params) return;
    for (const [key, entry] of this._rows) {
      const value = params[key] ?? DEFAULT_PARAMS[key];
      if (Number(entry.input.value) !== value) this._paintRow(key, value);
      else entry.row.classList.toggle('changed', value !== DEFAULT_PARAMS[key]);
    }
    this.updateCounts(params);
  }

  syncDisabled(hasFace) {
    for (const [key, entry] of this._rows) {
      const meta = PARAM_META[key];
      if (meta.tab !== 'face') continue;
      entry.input.disabled = !hasFace;
    }
    if (this.tab === 'face' && this.photo && this.photo.hasFace !== hasFace) {
      this.setPhoto({ ...this.photo, hasFace }, { warpEnabled: hasFace });
    }
  }

  _renderPresets(photo, hasFace) {
    const wrap = document.createElement('div');
    wrap.style.padding = '14px 16px 18px';
    const list = presetsFor(hasFace);
    const grid = document.createElement('div');
    grid.className = 'preset-grid';
    for (const preset of list) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'preset';
      card.dataset.preset = preset.id;
      card.style.setProperty('--s1', preset.swatch[0]);
      card.style.setProperty('--s2', preset.swatch[1]);
      card.innerHTML = `
        <div class="preset-swatch"></div>
        ${preset.auto ? '<span class="tag-auto">AUTO</span>' : ''}
        <div class="preset-body">
          <strong>${preset.name}</strong>
          <span>${preset.desc}</span>
        </div>`;
      grid.appendChild(card);
    }
    wrap.appendChild(grid);

    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.style.margin = '14px 2px 0';
    hint.style.fontSize = '10.5px';
    hint.style.color = 'var(--muted)';
    hint.textContent = hasFace
      ? '프리셋은 인물 보정 + 색감을 한 번에 적용합니다. 이후 슬라이더로 미세 조정하세요.'
      : '얼굴이 없는 사진에는 색감 프리셋만 표시됩니다.';
    wrap.appendChild(hint);
    this.bodyEl.appendChild(wrap);

    if (this.photo && this.photo.activePreset) {
      const card = grid.querySelector(`[data-preset="${this.photo.activePreset}"]`);
      if (card) card.classList.add('active');
    }
    this._presetGrid = grid;
  }

  markPreset(id) {
    if (!this._presetGrid) return;
    this._presetGrid.querySelectorAll('.preset').forEach((el) => {
      el.classList.toggle('active', el.dataset.preset === id);
    });
  }
}

export { PRESETS };
