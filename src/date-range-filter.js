// The date choice of the Dashboard and the Ads dashboard: the preset buttons and the Custom calendar.
const RANGE_OPTIONS = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "7d", label: "7D" },
  { id: "30d", label: "30D" },
  { id: "mtd", label: "This Month" },
  { id: "ytd", label: "YTD" },
];

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAY_SHORT = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MAX_CUSTOM_RANGE_DAYS = 731;

function pad2(n) {
  return String(n).padStart(2, "0");
}

function formatDateKeyParts(year, month, day) {
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
}

function getLocalTodayKey(now = new Date()) {
  return formatDateKeyParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function parseDateKey(key) {
  if (typeof key !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year
    || probe.getUTCMonth() + 1 !== month
    || probe.getUTCDate() !== day
  ) {
    return null;
  }
  return {
    year,
    month,
    day,
    dateKey: formatDateKeyParts(year, month, day),
    utcDay: Math.floor(Date.UTC(year, month - 1, day) / 86400000),
  };
}

function shiftDateKey(key, deltaDays) {
  const parsed = parseDateKey(key);
  if (!parsed) return key;
  const d = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + deltaDays));
  return formatDateKeyParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function addMonths(year, month, delta) {
  const total = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = ((total % 12) + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth };
}

function daysInCalendarMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function formatShortRangeLabel(startKey, endKey, referenceYear) {
  const s = parseDateKey(startKey);
  const e = parseDateKey(endKey);
  if (!s || !e) return "Custom";
  const showYear = s.year !== e.year || s.year !== referenceYear;
  if (s.dateKey === e.dateKey) {
    return showYear
      ? `${MONTH_SHORT[s.month - 1]} ${s.day}, ${s.year}`
      : `${MONTH_SHORT[s.month - 1]} ${s.day}`;
  }
  if (s.year === e.year && s.month === e.month) {
    return showYear
      ? `${MONTH_SHORT[s.month - 1]} ${s.day}–${e.day}, ${s.year}`
      : `${MONTH_SHORT[s.month - 1]} ${s.day}–${e.day}`;
  }
  if (s.year === e.year) {
    return showYear
      ? `${MONTH_SHORT[s.month - 1]} ${s.day} – ${MONTH_SHORT[e.month - 1]} ${e.day}, ${s.year}`
      : `${MONTH_SHORT[s.month - 1]} ${s.day} – ${MONTH_SHORT[e.month - 1]} ${e.day}`;
  }
  return `${MONTH_SHORT[s.month - 1]} ${s.day}, ${s.year} – ${MONTH_SHORT[e.month - 1]} ${e.day}, ${e.year}`;
}

function validateCustomDraft(startKey, endKey, todayKey) {
  const s = parseDateKey(startKey);
  const e = parseDateKey(endKey);
  if (!s || !e) {
    return "Select both a valid start date and end date.";
  }
  if (s.utcDay > e.utcDay) {
    return "Start date must be on or before end date.";
  }
  if (todayKey && (s.dateKey > todayKey || e.dateKey > todayKey)) {
    return "Dates cannot be in the future.";
  }
  const span = e.utcDay - s.utcDay + 1;
  if (span > MAX_CUSTOM_RANGE_DAYS) {
    return `Custom range cannot exceed ${MAX_CUSTOM_RANGE_DAYS} days.`;
  }
  return null;
}

function buildQuickPresets(todayKey) {
  const today = parseDateKey(todayKey);
  if (!today) return [];
  const yesterday = shiftDateKey(todayKey, -1);
  const prevMonth = addMonths(today.year, today.month, -1);
  const prevMonthStart = formatDateKeyParts(prevMonth.year, prevMonth.month, 1);
  const prevMonthEnd = formatDateKeyParts(
    prevMonth.year,
    prevMonth.month,
    daysInCalendarMonth(prevMonth.year, prevMonth.month),
  );
  const last90Start = shiftDateKey(todayKey, -89);
  const currentQStartMonth = Math.floor((today.month - 1) / 3) * 3 + 1;
  const thisQuarterStart = formatDateKeyParts(today.year, currentQStartMonth, 1);
  const lastQStart = addMonths(today.year, currentQStartMonth, -3);
  const lastQEnd = addMonths(today.year, currentQStartMonth, -1);
  const lastQuarterStart = formatDateKeyParts(lastQStart.year, lastQStart.month, 1);
  const lastQuarterEnd = formatDateKeyParts(
    lastQEnd.year,
    lastQEnd.month,
    daysInCalendarMonth(lastQEnd.year, lastQEnd.month),
  );

  return [
    { id: "yesterday", label: "Yesterday", start: yesterday, end: yesterday },
    { id: "last_month", label: "Last Month", start: prevMonthStart, end: prevMonthEnd },
    { id: "last_90d", label: "Last 90 Days", start: last90Start, end: todayKey },
    { id: "this_quarter", label: "This Quarter", start: thisQuarterStart, end: todayKey },
    { id: "last_quarter", label: "Last Quarter", start: lastQuarterStart, end: lastQuarterEnd },
  ];
}

function renderCalendarMonth({ year, month, todayKey, startKey, endKey }) {
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const totalDays = daysInCalendarMonth(year, month);
  const cells = [];
  for (let i = 0; i < firstWeekday; i += 1) {
    cells.push(`<span class="dashboard-cal-spacer" aria-hidden="true"></span>`);
  }
  for (let day = 1; day <= totalDays; day += 1) {
    const key = formatDateKeyParts(year, month, day);
    const isFuture = Boolean(todayKey && key > todayKey);
    const isToday = key === todayKey;
    const isStart = Boolean(startKey && key === startKey);
    const isEnd = Boolean(endKey && key === endKey);
    const isSingle = Boolean((isStart && isEnd) || (isStart && !endKey));
    const isInRange = Boolean(startKey && endKey && key > startKey && key < endKey);
    const classes = [
      "dashboard-cal-day",
      isToday ? "is-today" : "",
      isFuture ? "is-future" : "",
      isStart ? "is-selected-start" : "",
      isEnd ? "is-selected-end" : "",
      isSingle ? "is-selected-single" : "",
      isInRange ? "is-in-range" : "",
    ].filter(Boolean).join(" ");
    const ariaLabel = `${MONTH_LONG[month - 1]} ${day}, ${year}`;
    cells.push(`
      <button
        type="button"
        class="${classes}"
        data-cal-date="${key}"
        aria-label="${escapeHtml(ariaLabel)}"
        aria-pressed="${String(isStart || isEnd)}"
        ${isFuture ? "disabled" : ""}
      >${day}</button>
    `);
  }

  return `
    <div class="dashboard-cal-month">
      <div class="dashboard-cal-month-title">${escapeHtml(MONTH_LONG[month - 1])} ${year}</div>
      <div class="dashboard-cal-weekdays" aria-hidden="true">
        ${WEEKDAY_SHORT.map((d) => `<span>${d}</span>`).join("")}
      </div>
      <div class="dashboard-cal-grid">
        ${cells.join("")}
      </div>
    </div>
  `;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * `render` draws the page again: it must put `html()` in the page and then call `bind()`. `onChange` runs
 * after another range is chosen. `getPeriod` gives the days that show now, where the calendar opens.
 */
export function createDateRangeFilter({ idPrefix, initialRange = "today", getRoot, getPeriod = () => null, isBusy = () => false, alignLeft = false, getRightEdge = null, render, onChange }) {
  const todayInitial = parseDateKey(getLocalTodayKey());
  const state = {
    range: initialRange,
    customStart: null,
    customEnd: null,
    pickerOpen: false,
    draftStart: null,
    draftEnd: null,
    pickingEnd: false,
    pickerError: null,
    viewYear: todayInitial?.year || 2026,
    viewMonth: todayInitial?.month || 12,
  };

  let detachDocumentListeners = null;

  function teardownPickerListeners() {
    if (detachDocumentListeners) {
      detachDocumentListeners();
      detachDocumentListeners = null;
    }
  }

  function openPicker() {
    const todayKey = getLocalTodayKey();
    const fallbackStart = state.customStart
      || getPeriod()?.startDate
      || shiftDateKey(todayKey, -29);
    const fallbackEnd = state.customEnd
      || getPeriod()?.endDate
      || todayKey;
    state.draftStart = fallbackStart;
    state.draftEnd = fallbackEnd;
    state.pickingEnd = false;
    state.pickerError = null;
    const anchor = parseDateKey(fallbackEnd) || parseDateKey(todayKey);
    if (anchor) {
      state.viewYear = anchor.year;
      state.viewMonth = anchor.month;
    }
    state.pickerOpen = true;
    render();
    getRoot()?.querySelector(`#${idPrefix}CustomStartInput`)?.focus();
  }

  function closePicker({ restoreFocus = false } = {}) {
    if (!state.pickerOpen) return;
    close();
    render();
    if (restoreFocus) {
      getRoot()?.querySelector(`#${idPrefix}CustomRangeButton`)?.focus();
    }
  }

  /** Closes the calendar without drawing the page. */
  function close() {
    state.pickerOpen = false;
    state.pickingEnd = false;
    state.pickerError = null;
    teardownPickerListeners();
  }

  function html() {
    const busy = isBusy();
    const todayKey = getLocalTodayKey();
    const todayParsed = parseDateKey(todayKey);
    const todayYear = todayParsed?.year || new Date().getFullYear();
    const customButtonLabel = state.range === "custom" && state.customStart && state.customEnd
      ? formatShortRangeLabel(state.customStart, state.customEnd, todayYear)
      : "Custom";

    const leftMonth = addMonths(state.viewYear, state.viewMonth, -1);
    const rightMonth = { year: state.viewYear, month: state.viewMonth };
    const isAtCurrentMonth = todayParsed
      && (rightMonth.year > todayParsed.year
        || (rightMonth.year === todayParsed.year && rightMonth.month >= todayParsed.month));
    const quickPresets = buildQuickPresets(todayKey);
    const effectiveEnd = state.pickingEnd ? state.draftStart : state.draftEnd;
    const draftValidationError = state.pickerError
      || (state.draftStart && effectiveEnd ? validateCustomDraft(state.draftStart, effectiveEnd, todayKey) : null);
    const parsedDraftStart = parseDateKey(state.draftStart);
    const parsedDraftEnd = parseDateKey(effectiveEnd);
    const draftDaySpan = parsedDraftStart && parsedDraftEnd && parsedDraftEnd.utcDay >= parsedDraftStart.utcDay
      ? parsedDraftEnd.utcDay - parsedDraftStart.utcDay + 1
      : 0;
    const draftSummary = state.pickingEnd && parsedDraftStart
      ? `Start: ${formatShortRangeLabel(state.draftStart, state.draftStart, todayYear)} · Click an end date (or Apply for 1 day)`
      : parsedDraftStart && parsedDraftEnd && draftDaySpan > 0
        ? `${formatShortRangeLabel(state.draftStart, effectiveEnd, todayYear)} · ${draftDaySpan} ${draftDaySpan === 1 ? "day" : "days"}`
        : "Select a start and end date";

    return `
      <div class="dashboard-range-wrap">
        <div class="dashboard-segmented" role="group" aria-label="Date range">
          ${RANGE_OPTIONS.map((opt) => `
            <button
              type="button"
              class="dashboard-seg-btn"
              data-dashboard-range="${opt.id}"
              aria-pressed="${String(state.range === opt.id)}"
              ${busy ? "disabled" : ""}
            >${escapeHtml(opt.label)}</button>
          `).join("")}
          <button
            id="${idPrefix}CustomRangeButton"
            type="button"
            class="dashboard-seg-btn dashboard-custom-range-btn"
            aria-pressed="${String(state.range === "custom")}"
            aria-expanded="${String(state.pickerOpen)}"
            aria-haspopup="dialog"
            aria-controls="${idPrefix}DateRangePopover"
            ${busy ? "disabled" : ""}
          >
            <svg class="dashboard-calendar-icon" viewBox="0 0 24 24" focusable="false" aria-hidden="true">
              <rect x="3" y="4" width="18" height="18" rx="2" />
              <path d="M16 2v4M8 2v4M3 10h18" />
            </svg>
            <span>${escapeHtml(customButtonLabel)}</span>
          </button>
        </div>
        ${state.pickerOpen ? `
          <div
            id="${idPrefix}DateRangePopover"
            class="dashboard-date-popover"
            role="dialog"
            aria-label="Custom date range"
          >
            <div class="dashboard-date-popover-body">
              <div class="dashboard-cal-presets" aria-label="Quick date presets">
                <p class="dashboard-cal-presets-heading">Quick Select</p>
                ${quickPresets.map((preset) => {
                  const isActivePreset = !state.pickingEnd
                    && state.draftStart === preset.start
                    && state.draftEnd === preset.end;
                  return `
                    <button
                      type="button"
                      class="dashboard-cal-preset ${isActivePreset ? "is-active" : ""}"
                      data-cal-preset="${preset.id}"
                      data-preset-start="${preset.start}"
                      data-preset-end="${preset.end}"
                    >${escapeHtml(preset.label)}</button>
                  `;
                }).join("")}
              </div>
              <div class="dashboard-cal-main">
                <div class="dashboard-cal-inputs">
                  <label class="dashboard-cal-input-field">
                    <span>Start date</span>
                    <input
                      id="${idPrefix}CustomStartInput"
                      type="date"
                      max="${escapeHtml(todayKey)}"
                      value="${escapeHtml(state.draftStart || "")}"
                    >
                  </label>
                  <span class="dashboard-cal-input-sep" aria-hidden="true">→</span>
                  <label class="dashboard-cal-input-field">
                    <span>End date</span>
                    <input
                      id="${idPrefix}CustomEndInput"
                      type="date"
                      max="${escapeHtml(todayKey)}"
                      value="${escapeHtml(state.pickingEnd ? "" : (state.draftEnd || ""))}"
                    >
                  </label>
                </div>
                ${draftValidationError ? `
                  <p id="${idPrefix}CustomRangeError" class="dashboard-cal-error" role="alert">Error: ${escapeHtml(draftValidationError)}</p>
                ` : ""}
                <div class="dashboard-cal-toolbar">
                  <button
                    id="${idPrefix}CalPrevButton"
                    type="button"
                    class="dashboard-cal-nav"
                    aria-label="Previous month"
                  >‹</button>
                  <span class="dashboard-cal-toolbar-hint">Click a start date, then an end date</span>
                  <button
                    id="${idPrefix}CalNextButton"
                    type="button"
                    class="dashboard-cal-nav"
                    aria-label="Next month"
                    ${isAtCurrentMonth ? "disabled" : ""}
                  >›</button>
                </div>
                <div class="dashboard-cal-months">
                  ${renderCalendarMonth({
                    year: leftMonth.year,
                    month: leftMonth.month,
                    todayKey,
                    startKey: state.draftStart,
                    endKey: state.pickingEnd ? null : state.draftEnd,
                  })}
                  ${renderCalendarMonth({
                    year: rightMonth.year,
                    month: rightMonth.month,
                    todayKey,
                    startKey: state.draftStart,
                    endKey: state.pickingEnd ? null : state.draftEnd,
                  })}
                </div>
              </div>
            </div>
            <div class="dashboard-date-popover-footer">
              <span id="${idPrefix}CustomRangeSummary" class="dashboard-cal-summary">${escapeHtml(draftSummary)}</span>
              <div class="dashboard-cal-actions">
                <button id="${idPrefix}CustomRangeCancel" type="button" class="dashboard-cal-cancel">Cancel</button>
                <button
                  id="${idPrefix}CustomRangeApply"
                  type="button"
                  class="dashboard-cal-apply"
                  ${draftValidationError || !state.draftStart || busy ? "disabled" : ""}
                >Apply Range</button>
              </div>
            </div>
          </div>
        ` : ""}
      </div>
    `;
  }

  function bind() {
    teardownPickerListeners();
    const root = getRoot();
    if (!root) return;

    root.querySelectorAll("[data-dashboard-range]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextRange = btn.dataset.dashboardRange;
        if (!nextRange || isBusy()) return;
        const wasOpen = state.pickerOpen;
        state.pickerOpen = false;
        state.pickingEnd = false;
        if (nextRange === state.range) {
          if (wasOpen) render();
          return;
        }
        state.range = nextRange;
        onChange({ isCustom: false });
      });
    });

    const customRangeBtn = root.querySelector(`#${idPrefix}CustomRangeButton`);
    customRangeBtn?.addEventListener("click", () => {
      if (isBusy()) return;
      if (state.pickerOpen) {
        closePicker({ restoreFocus: true });
      } else {
        openPicker();
      }
    });

    if (state.pickerOpen) {
      const popover = root.querySelector(`#${idPrefix}DateRangePopover`);
      if (popover) {
        const rect = popover.getBoundingClientRect();
        if (alignLeft || rect.left < 12) {
          popover.classList.add("is-align-left");
        }
        const right = getRightEdge?.();
        if (right) popover.style.maxWidth = `${right - popover.parentElement.getBoundingClientRect().left - 12}px`;
      }
      const todayKey = getLocalTodayKey();

      const onKeyDown = (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          closePicker({ restoreFocus: true });
        }
      };
      const onPointerDown = (event) => {
        if (popover?.contains(event.target) || customRangeBtn?.contains(event.target)) return;
        closePicker({ restoreFocus: false });
      };
      document.addEventListener("keydown", onKeyDown);
      document.addEventListener("pointerdown", onPointerDown);
      detachDocumentListeners = () => {
        document.removeEventListener("keydown", onKeyDown);
        document.removeEventListener("pointerdown", onPointerDown);
      };

      root.querySelectorAll("[data-cal-preset]").forEach((presetBtn) => {
        presetBtn.addEventListener("click", () => {
          const start = presetBtn.dataset.presetStart;
          const end = presetBtn.dataset.presetEnd;
          if (!start || !end) return;
          state.draftStart = start;
          state.draftEnd = end;
          state.pickingEnd = false;
          state.pickerError = null;
          const anchor = parseDateKey(end);
          if (anchor) {
            state.viewYear = anchor.year;
            state.viewMonth = anchor.month;
          }
          render();
        });
      });

      const startInput = root.querySelector(`#${idPrefix}CustomStartInput`);
      const endInput = root.querySelector(`#${idPrefix}CustomEndInput`);
      startInput?.addEventListener("change", () => {
        state.draftStart = startInput.value || null;
        if (!state.draftEnd && state.draftStart) {
          state.draftEnd = state.draftStart;
        }
        state.pickingEnd = false;
        state.pickerError = validateCustomDraft(state.draftStart, state.draftEnd, todayKey);
        const anchor = parseDateKey(state.draftEnd || state.draftStart);
        if (anchor) {
          state.viewYear = anchor.year;
          state.viewMonth = anchor.month;
        }
        render();
      });
      endInput?.addEventListener("change", () => {
        state.draftEnd = endInput.value || null;
        state.pickingEnd = false;
        state.pickerError = validateCustomDraft(state.draftStart, state.draftEnd, todayKey);
        const anchor = parseDateKey(state.draftEnd);
        if (anchor) {
          state.viewYear = anchor.year;
          state.viewMonth = anchor.month;
        }
        render();
      });

      root.querySelector(`#${idPrefix}CalPrevButton`)?.addEventListener("click", () => {
        const prev = addMonths(state.viewYear, state.viewMonth, -1);
        state.viewYear = prev.year;
        state.viewMonth = prev.month;
        render();
      });

      root.querySelector(`#${idPrefix}CalNextButton`)?.addEventListener("click", () => {
        const next = addMonths(state.viewYear, state.viewMonth, 1);
        const todayParsed = parseDateKey(todayKey);
        if (
          todayParsed
          && (next.year > todayParsed.year
            || (next.year === todayParsed.year && next.month > todayParsed.month))
        ) {
          return;
        }
        state.viewYear = next.year;
        state.viewMonth = next.month;
        render();
      });

      const dayButtons = [...root.querySelectorAll(".dashboard-cal-day[data-cal-date]")];
      const applyHoverPreview = (hoverDate) => {
        if (!state.pickingEnd || !state.draftStart) return;
        const low = hoverDate < state.draftStart ? hoverDate : state.draftStart;
        const high = hoverDate < state.draftStart ? state.draftStart : hoverDate;
        for (const dayBtn of dayButtons) {
          const d = dayBtn.dataset.calDate;
          dayBtn.classList.toggle("is-preview-range", Boolean(d && d > low && d < high));
          dayBtn.classList.toggle("is-preview-end", Boolean(d && d === hoverDate && d !== state.draftStart));
        }
      };
      const clearHoverPreview = () => {
        for (const dayBtn of dayButtons) {
          dayBtn.classList.remove("is-preview-range", "is-preview-end");
        }
      };

      for (const dayBtn of dayButtons) {
        dayBtn.addEventListener("click", () => {
          const clicked = dayBtn.dataset.calDate;
          if (!clicked) return;
          if (!state.pickingEnd) {
            state.draftStart = clicked;
            state.draftEnd = null;
            state.pickingEnd = true;
            state.pickerError = null;
          } else {
            const low = clicked < state.draftStart ? clicked : state.draftStart;
            const high = clicked < state.draftStart ? state.draftStart : clicked;
            state.draftStart = low;
            state.draftEnd = high;
            state.pickingEnd = false;
            state.pickerError = validateCustomDraft(low, high, todayKey);
          }
          render();
        });
        dayBtn.addEventListener("mouseenter", () => {
          if (dayBtn.disabled) return;
          applyHoverPreview(dayBtn.dataset.calDate);
        });
      }
      root.querySelector(".dashboard-cal-months")?.addEventListener("mouseleave", clearHoverPreview);

      root.querySelector(`#${idPrefix}CustomRangeCancel`)?.addEventListener("click", () => {
        closePicker({ restoreFocus: true });
      });

      root.querySelector(`#${idPrefix}CustomRangeApply`)?.addEventListener("click", () => {
        const start = state.draftStart;
        const end = state.pickingEnd ? state.draftStart : state.draftEnd;
        const validationError = validateCustomDraft(start, end, todayKey);
        if (validationError) {
          state.pickerError = validationError;
          render();
          return;
        }
        state.customStart = start;
        state.customEnd = end;
        state.range = "custom";
        state.pickerOpen = false;
        state.pickingEnd = false;
        state.pickerError = null;
        teardownPickerListeners();
        onChange({ isCustom: true });
      });
    }
  }

  return {
    html,
    bind,
    close,
    /** What the server needs to know. */
    value: () => ({
      range: state.range,
      startDate: state.range === "custom" ? state.customStart : null,
      endDate: state.range === "custom" ? state.customEnd : null,
    }),
    key: () => (state.range === "custom" ? `custom:${state.customStart || ""}:${state.customEnd || ""}` : state.range),
    reset() {
      close();
      Object.assign(state, { range: initialRange, customStart: null, customEnd: null });
    },
  };
}
