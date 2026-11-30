/**
 * When2meet-style availability grid: one column per date, one row per slot.
 *
 *   Mouse / pen  press and drag to mark a rectangle; starting on a marked
 *                cell clears instead.
 *   Touch        tap toggles one slot; press-and-hold, then drag, marks many.
 *                A normal swipe still scrolls the page.
 *   Keyboard     arrows move, Space toggles, Shift+arrow carries the current
 *                cell's state along. Day and time headers are buttons that
 *                toggle a whole column or row.
 *
 * With `editable: false` it renders a read-only heatmap: `cellInfo(key)`
 * returns { tone, text, booked } for each slot.
 */
import { formatDate, formatTime, slotKey, timesOfDay } from './shared/slots.js';
import { h } from './ui.js';

const HOLD_MS = 280;
const SLOP_PX = 10;

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const daysBetween = (a, b) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000;

export class AvailabilityGrid {
  constructor(host, { settings, selected = [], editable = true, label = 'Availability', cellInfo, onChange } = {}) {
    this.host = host;
    this.editable = editable;
    this.label = label;
    this.cellInfo = cellInfo;
    this.onChange = onChange;
    this.dates = settings.dates;
    this.times = timesOfDay(settings);
    this.keys = new Set(this.dates.flatMap((d) => this.times.map((t) => slotKey(d, t))));
    this.selected = new Set(selected.filter((k) => this.keys.has(k)));
    this.render();
  }

  value() {
    return [...this.selected].sort();
  }

  setValue(keys) {
    this.selected = new Set(keys.filter((k) => this.keys.has(k)));
    this.paintAll();
  }

  selectAll() {
    this.selected = new Set(this.keys);
    this.paintAll();
    this.emit();
  }

  clear() {
    this.selected.clear();
    this.paintAll();
    this.emit();
  }

  focus() {
    this.cells[this.focusR]?.[this.focusC]?.focus();
  }

  destroy() {
    this.events?.abort();
    this.host.replaceChildren();
  }

  emit() {
    this.onChange?.(this.value());
  }

  render() {
    this.events?.abort();
    this.events = new AbortController();
    const { dates, times, editable } = this;
    const gaps = new Set(dates.map((d, c) => (c > 0 && daysBetween(dates[c - 1], d) > 1 ? c : -1)));

    const grid = h('div', {
      class: `ag ${editable ? 'ag--edit' : 'ag--view'}`,
      role: 'grid',
      'aria-label': this.label,
      'aria-multiselectable': editable ? 'true' : null,
      'aria-readonly': editable ? null : 'true',
    });
    grid.style.setProperty('--ag-cols', dates.length);

    const head = h('div', { class: 'ag-row ag-head', role: 'row' },
      h('div', { class: 'ag-corner', role: 'columnheader' }, h('span', { class: 'sr-only' }, 'Time')));
    dates.forEach((date, c) => {
      const [weekday, monthDay] = formatDate(date).split(', ');
      const text = [h('span', { class: 'ag-wd' }, weekday), h('span', { class: 'ag-md' }, monthDay)];
      head.append(h('div', { class: `ag-day${gaps.has(c) ? ' ag-gap' : ''}`, role: 'columnheader' },
        editable
          ? h('button', { type: 'button', class: 'ag-day-btn', 'data-col': c, 'aria-label': `${formatDate(date)}: mark or clear the whole day` }, text)
          : h('span', { class: 'ag-day-label', 'aria-label': formatDate(date, { long: true }) }, text)));
    });
    grid.append(head);

    this.cells = times.map((time, r) => {
      const label = formatTime(time);
      const row = h('div', { class: `ag-row${time.endsWith(':00') ? ' ag-hour' : ''}`, role: 'row' });
      row.append(h('div', { class: 'ag-time', role: 'rowheader' },
        editable
          ? h('button', { type: 'button', class: 'ag-time-btn', 'data-row': r, 'aria-label': `${label}: mark or clear on every day` }, label)
          : h('span', {}, label)));
      const cells = dates.map((date, c) => {
        const cell = h('div', {
          class: `ag-cell${gaps.has(c) ? ' ag-gap' : ''}`,
          role: 'gridcell',
          tabindex: '-1',
          'data-r': r,
          'data-c': c,
          'data-key': slotKey(date, time),
          'data-label': `${formatDate(date, { long: true })}, ${label}`,
        });
        row.append(cell);
        return cell;
      });
      grid.append(row);
      return cells;
    });

    this.focusR = 0;
    this.focusC = 0;
    if (this.cells[0]?.[0]) this.cells[0][0].tabIndex = 0;
    this.grid = grid;
    this.host.replaceChildren(h('div', { class: 'ag-scroll' }, grid));
    this.paintAll();
    this.bind();
  }

  paintAll() {
    for (const row of this.cells) for (const cell of row) this.paint(cell);
  }

  paint(cell) {
    const { key, label } = cell.dataset;
    if (this.editable) {
      const on = this.selected.has(key);
      cell.classList.toggle('is-on', on);
      cell.setAttribute('aria-selected', String(on));
      cell.setAttribute('aria-label', label);
      return;
    }
    const info = this.cellInfo?.(key) ?? { tone: 'none', text: '' };
    for (const tone of ['both', 'student', 'advisor', 'none']) cell.classList.toggle(`ag-${tone}`, info.tone === tone);
    cell.classList.toggle('is-booked', Boolean(info.booked));
    const text = info.booked ? `${info.text}. Scheduled defense` : info.text;
    cell.title = text;
    cell.setAttribute('aria-label', text ? `${label}: ${text}` : label);
  }

  set(r, c, on) {
    const cell = this.cells[r][c];
    if (on) this.selected.add(cell.dataset.key);
    else this.selected.delete(cell.dataset.key);
    this.paint(cell);
  }

  isOn(r, c) {
    return this.selected.has(this.cells[r][c].dataset.key);
  }

  focusCell(r, c, moveFocus = true) {
    this.cells[this.focusR]?.[this.focusC]?.setAttribute('tabindex', '-1');
    this.focusR = r;
    this.focusC = c;
    const cell = this.cells[r][c];
    cell.tabIndex = 0;
    if (moveFocus) cell.focus();
  }

  cellAt(x, y) {
    const el = document.elementFromPoint(x, y)?.closest?.('.ag-cell');
    return el && this.grid.contains(el) ? el : null;
  }

  // ── Drag painting ────────────────────────────────────────────

  startDrag(r, c) {
    this.drag = { r0: r, c0: c, on: !this.isOn(r, c), before: new Set(this.selected), r1: -1, c1: -1 };
    this.grid.classList.add('is-dragging');
    this.dragTo(r, c);
  }

  /** Paint the rectangle from the anchor to (r, c); everything else reverts. */
  dragTo(r, c) {
    const d = this.drag;
    if (!d || (d.r1 === r && d.c1 === c)) return;
    d.r1 = r;
    d.c1 = c;
    const [rA, rB] = [Math.min(d.r0, r), Math.max(d.r0, r)];
    const [cA, cB] = [Math.min(d.c0, c), Math.max(d.c0, c)];
    this.cells.forEach((row, i) =>
      row.forEach((cell, j) => {
        const want = i >= rA && i <= rB && j >= cA && j <= cB ? d.on : d.before.has(cell.dataset.key);
        if (want !== this.selected.has(cell.dataset.key)) this.set(i, j, want);
      }),
    );
  }

  endDrag() {
    if (!this.drag) return;
    this.drag = null;
    this.grid.classList.remove('is-dragging');
    this.emit();
  }

  cancelPress() {
    if (this.press) clearTimeout(this.press.timer);
    this.press = null;
  }

  // ── Events ───────────────────────────────────────────────────

  bind() {
    const { signal } = this.events;
    const g = this.grid;
    const on = (target, type, fn, opts = {}) => target.addEventListener(type, fn, { ...opts, signal });

    on(g, 'keydown', (e) => this.onKey(e));
    on(g, 'focusin', (e) => {
      const cell = e.target.closest('.ag-cell');
      if (cell) this.focusCell(+cell.dataset.r, +cell.dataset.c, false);
    });
    if (!this.editable) return;

    on(g, 'click', (e) => this.onHeaderClick(e));

    on(g, 'pointerdown', (e) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      const cell = e.target.closest('.ag-cell');
      if (!cell) return;
      e.preventDefault();
      this.focusCell(+cell.dataset.r, +cell.dataset.c, false);
      this.startDrag(+cell.dataset.r, +cell.dataset.c);
    });
    on(window, 'pointermove', (e) => {
      if (!this.drag || e.pointerType === 'touch') return;
      const cell = this.cellAt(e.clientX, e.clientY);
      if (cell) this.dragTo(+cell.dataset.r, +cell.dataset.c);
    });
    on(window, 'pointerup', () => this.endDrag());
    on(window, 'pointercancel', () => this.endDrag());

    on(g, 'touchstart', (e) => {
      const cell = e.target.closest('.ag-cell');
      if (e.touches.length !== 1 || !cell) return this.cancelPress();
      const t = e.touches[0];
      const press = { x: t.clientX, y: t.clientY, r: +cell.dataset.r, c: +cell.dataset.c, active: false };
      press.timer = setTimeout(() => {
        press.active = true;
        navigator.vibrate?.(10);
        this.startDrag(press.r, press.c);
      }, HOLD_MS);
      this.press = press;
    }, { passive: true });
    on(g, 'touchmove', (e) => {
      const p = this.press;
      if (!p) return;
      const t = e.touches[0];
      if (p.active) {
        e.preventDefault(); // painting, not scrolling
        const cell = this.cellAt(t.clientX, t.clientY);
        if (cell) this.dragTo(+cell.dataset.r, +cell.dataset.c);
      } else if (Math.hypot(t.clientX - p.x, t.clientY - p.y) > SLOP_PX) {
        this.cancelPress(); // it's a scroll
      }
    }, { passive: false });
    on(g, 'touchend', (e) => {
      const p = this.press;
      if (!p) return;
      this.cancelPress();
      e.preventDefault(); // no emulated mouse events after a touch
      if (p.active) return this.endDrag();
      this.set(p.r, p.c, !this.isOn(p.r, p.c));
      this.focusCell(p.r, p.c, false);
      this.emit();
    });
    on(g, 'touchcancel', () => {
      this.cancelPress();
      this.endDrag();
    });
    on(g, 'contextmenu', (e) => {
      if (e.target.closest('.ag-cell')) e.preventDefault();
    });
  }

  onHeaderClick(e) {
    const day = e.target.closest('.ag-day-btn');
    const time = e.target.closest('.ag-time-btn');
    if (!day && !time) return;
    const cells = day ? this.cells.map((row) => row[+day.dataset.col]) : this.cells[+time.dataset.row];
    const on = !cells.every((cell) => this.selected.has(cell.dataset.key));
    for (const cell of cells) this.set(+cell.dataset.r, +cell.dataset.c, on);
    this.emit();
  }

  onKey(e) {
    const cell = e.target.closest?.('.ag-cell');
    if (!cell) return;
    const r = +cell.dataset.r;
    const c = +cell.dataset.c;
    const lastR = this.times.length - 1;
    const lastC = this.dates.length - 1;
    const moves = {
      ArrowUp: [r - 1, c],
      ArrowDown: [r + 1, c],
      ArrowLeft: [r, c - 1],
      ArrowRight: [r, c + 1],
      Home: e.ctrlKey ? [0, 0] : [r, 0],
      End: e.ctrlKey ? [lastR, lastC] : [r, lastC],
      PageUp: [0, c],
      PageDown: [lastR, c],
    };
    if (moves[e.key]) {
      e.preventDefault();
      const nr = clamp(moves[e.key][0], 0, lastR);
      const nc = clamp(moves[e.key][1], 0, lastC);
      if (this.editable && e.shiftKey && e.key.startsWith('Arrow') && (nr !== r || nc !== c)) {
        this.set(nr, nc, this.isOn(r, c));
        this.emit();
      }
      this.focusCell(nr, nc);
    } else if (this.editable && (e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault();
      this.set(r, c, !this.isOn(r, c));
      this.emit();
    }
  }
}
