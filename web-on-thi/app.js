(function () {
  "use strict";

  const STORAGE_KEY = "tthcm_study_state_v1";
  const DATA = window.TTHCM_DATA;

  const defaultState = {
    theme: "light",
    activeTab: "theory",
    selectedTheoryId: "t1",
    theoryMode: "full",
    theoryCloze: false,
    theoryFill: false,
    selectedApplyId: "a1",
    applyMode: "framework",
    applyCloze: false,
    theoryStatus: {},
    applyStatus: {},
    flashTopic: "t1",
    flashFilter: "all",
    flashStatus: {},
    planTasksDone: {},
    examMode: "single",
    examSingleId: "t1",
    examFullTheoryId: "t1",
    examFullApplyId: "a1",
    examDrafts: {}
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(defaultState);
      const parsed = JSON.parse(raw);
      return Object.assign(structuredClone(defaultState), parsed, {
        theoryStatus: Object.assign({}, parsed.theoryStatus),
        applyStatus: Object.assign({}, parsed.applyStatus),
        flashStatus: Object.assign({}, parsed.flashStatus),
        planTasksDone: Object.assign({}, parsed.planTasksDone),
        examDrafts: Object.assign({}, parsed.examDrafts)
      });
    } catch {
      return structuredClone(defaultState);
    }
  }

  let state = loadState();
  let flashIndex = 0;
  let flashFlipped = false;

  // Timer state (in-memory)
  let timerDurationSec = 25 * 60;
  let timerRemainingSec = 25 * 60;
  let timerIntervalId = null;

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }

  function countWords(text) {
    const cleaned = (text || "").trim();
    if (!cleaned) return 0;
    return cleaned.split(/\s+/).length;
  }

  function formatTime(sec) {
    const safe = Math.max(0, sec);
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function getQuestionById(id) {
    const t = DATA.theory.find((item) => item.id === id);
    if (t) return Object.assign({ kind: "theory" }, t);
    const a = DATA.apply.find((item) => item.id === id);
    if (a) return Object.assign({ kind: "apply" }, a);
    return null;
  }

  function applyTheme() {
    if (state.theme === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
  }

  function getAllPlanTasks() {
    const flat = [];
    DATA.studyPlan.forEach((day) => {
      day.tasks.forEach((task) => {
        flat.push({ dayId: day.id, dayLabel: day.label, task });
      });
    });
    return flat;
  }

  function getNextUnfinishedTask() {
    const all = getAllPlanTasks();
    for (let i = 0; i < all.length; i++) {
      if (!state.planTasksDone[all[i].task.id]) {
        return { entry: all[i], index: i, total: all.length };
      }
    }
    return { entry: null, index: all.length, total: all.length };
  }

  function runPlanAction(action) {
    if (!action) return;
    if (action.tab === "theory") {
      state.selectedTheoryId = action.targetId || state.selectedTheoryId;
      if (action.mode) state.theoryMode = action.mode;
      saveState();
      switchTab("theory");
      renderTheoryView();
    } else if (action.tab === "apply") {
      state.selectedApplyId = action.targetId || state.selectedApplyId;
      if (action.mode) state.applyMode = action.mode;
      saveState();
      switchTab("apply");
      renderApplyView();
    } else if (action.tab === "flash") {
      if (action.topic) state.flashTopic = action.topic;
      state.flashFilter = "all";
      flashIndex = 0;
      flashFlipped = false;
      saveState();
      switchTab("flash");
      renderFlashcard();
    } else if (action.tab === "exam") {
      if (action.mode) state.examMode = action.mode;
      saveState();
      resetTimerForMode();
      switchTab("exam");
      renderExamView();
    }
  }

  function syncPlanFromQuestionStatus(type, id, status) {
    const all = getAllPlanTasks();
    all.forEach(({ task }) => {
      if (task.syncStatus && task.syncStatus.type === type && task.syncStatus.id === id) {
        if (status === "done") {
          state.planTasksDone[task.id] = true;
        } else if (status === "todo") {
          delete state.planTasksDone[task.id];
        }
      }
    });
  }

  function renderNextStepBar() {
    const all = getAllPlanTasks();
    const doneCount = all.filter(({ task }) => !!state.planTasksDone[task.id]).length;
    const pct = all.length ? Math.round((doneCount / all.length) * 100) : 0;
    const { entry, index, total } = getNextUnfinishedTask();

    const textEl = document.getElementById("next-step-text");
    const fillEl = document.getElementById("next-step-progress-fill");
    const goBtn = document.getElementById("next-step-go-btn");
    const doneBtn = document.getElementById("next-step-done-btn");

    fillEl.style.width = `${pct}%`;

    if (!entry) {
      textEl.innerHTML = `<strong>Hoàn thành cả ${total} bước!</strong> Bạn đã đi trọn lộ trình 5 ngày, hãy bấm thi thử 60 phút để giữ phong độ.`;
      goBtn.textContent = "Thi thử 60 phút";
      goBtn.onclick = () => runPlanAction({ tab: "exam", mode: "full" });
      doneBtn.hidden = true;
      return;
    }

    textEl.innerHTML = `<strong>${entry.dayLabel} · Bước ${index + 1}/${total}:</strong> ${entry.task.label}`;
    goBtn.textContent = "Làm ngay";
    goBtn.onclick = () => runPlanAction(entry.task.action);

    doneBtn.hidden = false;
    doneBtn.onclick = () => {
      state.planTasksDone[entry.task.id] = true;
      if (entry.task.syncStatus) {
        const { type, id } = entry.task.syncStatus;
        if (type === "theory") state.theoryStatus[id] = "done";
        if (type === "apply") state.applyStatus[id] = "done";
      }
      saveState();
      renderTheoryView();
      renderApplyView();
      renderStudyPlan();
      renderNextStepBar();
    };
  }

  function updateProgressCounters() {
    const tDone = DATA.theory.filter((t) => state.theoryStatus[t.id] === "done").length;
    const aDone = DATA.apply.filter((a) => state.applyStatus[a.id] === "done").length;
    const allTasks = getAllPlanTasks();
    const pTasksDone = allTasks.filter(({ task }) => !!state.planTasksDone[task.id]).length;
    const fKnown = DATA.flashcards.filter((f) => state.flashStatus[f.id] === "known").length;

    document.getElementById("header-progress").textContent = `${tDone}/${DATA.theory.length} lý thuyết`;
    document.getElementById("theory-sidebar-progress").textContent = `Đã thuộc ${tDone} trên ${DATA.theory.length} câu`;
    document.getElementById("apply-sidebar-progress").textContent = `Đã thuộc ${aDone} trên ${DATA.apply.length} câu`;
    document.getElementById("plan-sidebar-progress").textContent = `Hoàn thành ${pTasksDone} trên ${allTasks.length} bước`;
    document.getElementById("flash-known-summary").textContent = `Đã nhớ ${fKnown} trên ${DATA.flashcards.length} thẻ`;
    renderNextStepBar();
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    saveState();

    document.querySelectorAll(".nav-tab").forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });

    document.querySelectorAll(".view-panel").forEach((panel) => {
      const active = panel.id === `view-${tabName}`;
      panel.classList.toggle("is-active", active);
      panel.hidden = !active;
    });

    window.scrollTo({ top: 0, behavior: "auto" });
  }

  // ==================== THEORY VIEW ====================
  function renderTheorySidebar() {
    const listEl = document.getElementById("theory-topic-list");
    listEl.innerHTML = "";
    DATA.theory.forEach((item) => {
      const status = state.theoryStatus[item.id] || "todo";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "topic-item" + (item.id === state.selectedTheoryId ? " is-active" : "");
      btn.dataset.status = status;
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(item.id === state.selectedTheoryId));
      btn.innerHTML = `<span>${item.shortTitle}</span><span class="topic-status-dot" aria-hidden="true"></span>`;
      btn.addEventListener("click", () => {
        state.selectedTheoryId = item.id;
        // Đồng bộ Vận dụng, Flashcard và Thi thử 1 câu (nếu chưa viết nháp) theo câu đang học
        if (item.applyId) state.selectedApplyId = item.applyId;
        state.flashTopic = item.id;
        state.flashFilter = "all";
        flashIndex = 0;
        flashFlipped = false;
        if (state.examMode === "single" && !(state.examDrafts[state.examSingleId] || "").trim()) {
          state.examSingleId = item.id;
        }
        saveState();
        renderTheoryView();
        renderApplyView();
        renderFlashcard();
        renderExamView();
        if (window.innerWidth <= 900) {
          document.getElementById("theory-article").scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
      listEl.appendChild(btn);
    });
  }

  function renderStudyPlan() {
    const container = document.getElementById("study-plan-list");
    container.innerHTML = "";
    const { entry: nextEntry } = getNextUnfinishedTask();
    const activeDayId = nextEntry ? nextEntry.dayId : DATA.studyPlan[0].id;
    const currentTaskId = nextEntry ? nextEntry.task.id : null;

    DATA.studyPlan.forEach((day) => {
      const doneInDay = day.tasks.filter((t) => !!state.planTasksDone[t.id]).length;
      const details = document.createElement("details");
      details.className = "plan-day-group";
      if (day.id === activeDayId) details.open = true;

      const summary = document.createElement("summary");
      summary.className = "plan-day-summary";
      summary.innerHTML = `<span class="plan-day-label">${day.label}: ${day.title}</span><span class="plan-day-count">${doneInDay}/${day.tasks.length}</span>`;
      details.appendChild(summary);

      const tasksWrap = document.createElement("div");
      tasksWrap.className = "plan-tasks";

      day.tasks.forEach((task) => {
        const checked = !!state.planTasksDone[task.id];
        const row = document.createElement("div");
        row.className = "plan-item" + (checked ? " is-checked" : "") + (task.id === currentTaskId ? " is-current" : "");

        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = checked;
        input.setAttribute("aria-label", `Đánh dấu xong: ${task.label}`);
        input.addEventListener("change", () => {
          state.planTasksDone[task.id] = input.checked;
          if (task.syncStatus) {
            const { type, id } = task.syncStatus;
            if (input.checked) {
              if (type === "theory") state.theoryStatus[id] = "done";
              if (type === "apply") state.applyStatus[id] = "done";
            } else {
              if (type === "theory" && state.theoryStatus[id] === "done") state.theoryStatus[id] = "learning";
              if (type === "apply" && state.applyStatus[id] === "done") state.applyStatus[id] = "learning";
            }
          }
          saveState();
          renderTheoryView();
          renderApplyView();
          renderStudyPlan();
        });

        const linkBtn = document.createElement("button");
        linkBtn.type = "button";
        linkBtn.className = "plan-task-link";
        linkBtn.textContent = task.label;
        linkBtn.addEventListener("click", () => runPlanAction(task.action));

        row.appendChild(input);
        row.appendChild(linkBtn);
        tasksWrap.appendChild(row);
      });

      details.appendChild(tasksWrap);
      container.appendChild(details);
    });
  }

  function syncRevealAllButton(containerEl, revealBtnEl) {
    if (!containerEl.classList.contains("cloze-active")) {
      revealBtnEl.hidden = true;
      return;
    }
    const items = containerEl.querySelectorAll(".cloze");
    if (!items.length) {
      revealBtnEl.hidden = true;
      return;
    }
    const allRevealed = Array.from(items).every((el) => el.classList.contains("is-revealed"));
    revealBtnEl.hidden = false;
    revealBtnEl.textContent = allRevealed ? "Che lại tất cả" : "Hiện tất cả";
  }

  function resetClozeView(containerEl, revealBtnEl, isActive) {
    containerEl.classList.toggle("cloze-active", isActive);
    containerEl.querySelectorAll(".cloze").forEach((span) => {
      span.classList.remove("is-revealed");
    });
    syncRevealAllButton(containerEl, revealBtnEl);
  }

  function normalizeForCompare(str) {
    return (str || "")
      .toLowerCase()
      .replace(/[.,;:!?“”"'()\-–—]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isFillMatch(userText, expectedText) {
    const u = normalizeForCompare(userText);
    const e = normalizeForCompare(expectedText);
    if (!u || !e) return false;
    if (u === e) return true;
    const uWords = new Set(u.split(" "));
    const eWords = e.split(" ");
    const hit = eWords.filter((w) => uWords.has(w)).length;
    return hit / eWords.length >= 0.8 && u.split(" ").length >= Math.floor(eWords.length * 0.65);
  }

  function checkSingleFillWrap(wrap) {
    const input = wrap.querySelector(".fill-blank-input");
    const ansEl = wrap.querySelector(".fill-blank-answer");
    const expected = wrap.dataset.expected || "";
    const ok = isFillMatch(input.value, expected);
    input.classList.toggle("is-correct", ok);
    input.classList.toggle("is-wrong", !ok);
    ansEl.hidden = ok && normalizeForCompare(input.value) === normalizeForCompare(expected);
  }

  function activateTheoryFillMode(bodyEl, checkAllBtn) {
    const strongs = Array.from(bodyEl.querySelectorAll("strong"));
    strongs.forEach((el) => {
      const expected = el.textContent.trim();
      if (!expected) return;

      const wrap = document.createElement("span");
      wrap.className = "fill-blank-wrap";
      wrap.dataset.expected = expected;

      const input = document.createElement("input");
      input.type = "text";
      input.className = "fill-blank-input";
      const chars = Math.min(Math.max(expected.length + 2, 16), 54);
      input.style.width = `min(${chars}ch, 100%)`;
      input.placeholder = "Điền lại sườn ý...";
      input.setAttribute("aria-label", "Điền lại sườn ý");

      const peekBtn = document.createElement("button");
      peekBtn.type = "button";
      peekBtn.className = "fill-blank-btn";
      peekBtn.textContent = "Xem";

      const ansEl = document.createElement("span");
      ansEl.className = "fill-blank-answer";
      ansEl.textContent = expected;
      ansEl.hidden = true;

      input.addEventListener("input", () => {
        input.classList.remove("is-correct", "is-wrong");
      });

      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          checkSingleFillWrap(wrap);
        }
      });

      peekBtn.addEventListener("click", () => {
        const show = ansEl.hidden;
        ansEl.hidden = !show;
        peekBtn.textContent = show ? "Ẩn" : "Xem";
      });

      wrap.appendChild(input);
      wrap.appendChild(peekBtn);
      wrap.appendChild(ansEl);
      el.replaceWith(wrap);
    });

    checkAllBtn.hidden = false;
    checkAllBtn.textContent = "Kiểm tra tất cả";
  }

  function renderTheoryView() {
    renderTheorySidebar();
    const item = DATA.theory.find((t) => t.id === state.selectedTheoryId) || DATA.theory[0];
    document.getElementById("theory-title").textContent = item.prompt;
    document.getElementById("theory-meta").textContent = item.wordCountHint;
    const mnemonicEl = document.getElementById("theory-mnemonic");
    mnemonicEl.innerHTML = `<strong>Mẹo nhớ nhanh:</strong> ${item.mnemonic || ""}`;
    mnemonicEl.hidden = !item.mnemonic;

    document.querySelectorAll("[data-theory-mode]").forEach((btn) => {
      const active = btn.dataset.theoryMode === state.theoryMode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });

    const isFullMode = state.theoryMode === "full";
    const fillWrap = document.getElementById("theory-fill-toggle-wrap");
    const fillToggle = document.getElementById("theory-fill-toggle");
    const clozeToggle = document.getElementById("theory-cloze-toggle");
    const checkAllBtn = document.getElementById("theory-check-fill-all");

    fillWrap.hidden = !isFullMode;
    if (!isFullMode) state.theoryFill = false;
    fillToggle.checked = state.theoryFill;
    clozeToggle.checked = state.theoryCloze;

    const bodyEl = document.getElementById("theory-body");
    bodyEl.innerHTML = isFullMode ? item.fullHtml : item.outlineHtml;

    if (state.theoryFill && isFullMode) {
      resetClozeView(bodyEl, document.getElementById("theory-reveal-all"), false);
      activateTheoryFillMode(bodyEl, checkAllBtn);
    } else {
      checkAllBtn.hidden = true;
      resetClozeView(bodyEl, document.getElementById("theory-reveal-all"), state.theoryCloze);
    }

    const curStatus = state.theoryStatus[item.id] || "todo";
    document.querySelectorAll("#theory-status-group [data-status]").forEach((btn) => {
      const active = btn.dataset.status === curStatus;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });

    const goApplyBtn = document.getElementById("theory-go-apply");
    goApplyBtn.hidden = !item.applyId;
    goApplyBtn.onclick = () => {
      if (!item.applyId) return;
      state.selectedApplyId = item.applyId;
      saveState();
      switchTab("apply");
      renderApplyView();
    };

    document.getElementById("theory-go-flash").onclick = () => {
      state.flashTopic = item.id;
      state.flashFilter = "all";
      flashIndex = 0;
      flashFlipped = false;
      saveState();
      switchTab("flash");
      renderFlashcard();
    };

    document.getElementById("theory-practice-btn").onclick = () => {
      openPracticeForQuestion(item.id);
    };

    updateProgressCounters();
  }

  // ==================== APPLY VIEW ====================
  function renderApplySidebar() {
    const listEl = document.getElementById("apply-topic-list");
    listEl.innerHTML = "";
    DATA.apply.forEach((item) => {
      const status = state.applyStatus[item.id] || "todo";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "topic-item" + (item.id === state.selectedApplyId ? " is-active" : "");
      btn.dataset.status = status;
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(item.id === state.selectedApplyId));
      btn.innerHTML = `<span>${item.shortTitle}</span><span class="topic-status-dot" aria-hidden="true"></span>`;
      btn.addEventListener("click", () => {
        state.selectedApplyId = item.id;
        saveState();
        renderApplyView();
        if (window.innerWidth <= 900) {
          document.getElementById("apply-article").scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
      listEl.appendChild(btn);
    });
  }

  function renderApplyView() {
    renderApplySidebar();
    const item = DATA.apply.find((a) => a.id === state.selectedApplyId) || DATA.apply[0];
    document.getElementById("apply-title").textContent = item.prompt;
    document.getElementById("apply-meta").textContent = "Đề xuất viết gọn 300–400 từ trong 15–20 phút";

    document.querySelectorAll("[data-apply-mode]").forEach((btn) => {
      const active = btn.dataset.applyMode === state.applyMode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });

    const clozeToggle = document.getElementById("apply-cloze-toggle");
    clozeToggle.checked = state.applyCloze;

    const bodyEl = document.getElementById("apply-body");
    if (state.applyMode === "framework") {
      bodyEl.innerHTML = item.framework
        .map(
          (row) => `
          <div class="framework-row">
            <div class="framework-label">${row.label}</div>
            <p>${row.text}</p>
          </div>`
        )
        .join("");
    } else {
      bodyEl.innerHTML = item.sampleHtml;
    }

    resetClozeView(bodyEl, document.getElementById("apply-reveal-all"), state.applyCloze);

    const curStatus = state.applyStatus[item.id] || "todo";
    document.querySelectorAll("#apply-status-group [data-status]").forEach((btn) => {
      const active = btn.dataset.status === curStatus;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });

    document.getElementById("apply-go-theory").onclick = () => {
      state.selectedTheoryId = item.theoryId;
      switchTab("theory");
      renderTheoryView();
    };

    document.getElementById("apply-practice-btn").onclick = () => {
      openPracticeForQuestion(item.id);
    };

    updateProgressCounters();
  }

  // ==================== FLASHCARD VIEW ====================
  function populateFlashTopicSelect() {
    const select = document.getElementById("flash-topic-select");
    select.innerHTML = "";
    const allOpt = document.createElement("option");
    allOpt.value = "all";
    allOpt.textContent = "Tất cả 6 câu";
    select.appendChild(allOpt);

    DATA.theory.forEach((t) => {
      const opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = t.shortTitle;
      select.appendChild(opt);
    });
    select.value = state.flashTopic || "all";
  }

  function getFilteredFlashcards() {
    let cards = DATA.flashcards;
    if (state.flashTopic && state.flashTopic !== "all") {
      cards = cards.filter((c) => c.theoryId === state.flashTopic);
    }
    if (state.flashFilter !== "all") {
      const typed = cards.filter((c) => c.type === state.flashFilter);
      if (typed.length > 0) return typed;
      // Fallback nếu chuyên đề không có thẻ thuộc loại này
      state.flashFilter = "all";
    }
    return cards;
  }

  function renderFlashcard() {
    const select = document.getElementById("flash-topic-select");
    if (select) select.value = state.flashTopic || "all";
    const cards = getFilteredFlashcards();
    if (!cards.length) return;
    if (flashIndex >= cards.length) flashIndex = 0;
    if (flashIndex < 0) flashIndex = cards.length - 1;
    const card = cards[flashIndex];

    const kindLabel = card.type === "quote" ? "Trích dẫn của Bác" : "Khung ý và barem";
    document.getElementById("flash-front-kind").textContent = kindLabel;
    document.getElementById("flash-back-kind").textContent = "Đáp án";
    document.getElementById("flash-front-text").textContent = card.prompt;
    document.getElementById("flash-back-text").textContent = card.answer;
    document.getElementById("flash-back-source").textContent = card.source;
    document.getElementById("flash-counter").textContent = `${flashIndex + 1} / ${cards.length}`;

    const cardEl = document.getElementById("flashcard");
    cardEl.classList.toggle("is-flipped", flashFlipped);

    document.querySelectorAll("[data-flash-filter]").forEach((btn) => {
      const active = btn.dataset.flashFilter === state.flashFilter;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });

    const mark = state.flashStatus[card.id] || "";
    document.querySelectorAll("#flash-mark-group [data-flash-mark]").forEach((btn) => {
      const active = btn.dataset.flashMark === mark;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });

    updateProgressCounters();
  }

  // ==================== EXAM VIEW ====================
  function stopTimer() {
    if (timerIntervalId) {
      clearInterval(timerIntervalId);
      timerIntervalId = null;
    }
    document.getElementById("timer-start-btn").hidden = false;
    document.getElementById("timer-pause-btn").hidden = true;
  }

  function resetTimerForMode() {
    stopTimer();
    timerDurationSec = state.examMode === "full" ? 60 * 60 : 25 * 60;
    timerRemainingSec = timerDurationSec;
    updateTimerDisplay();
  }

  function updateTimerDisplay() {
    const el = document.getElementById("exam-timer");
    el.textContent = formatTime(timerRemainingSec);
    el.classList.toggle("is-low", timerRemainingSec <= 300 && timerRemainingSec > 0);
  }

  function startTimer() {
    if (timerIntervalId) return;
    if (timerRemainingSec <= 0) timerRemainingSec = timerDurationSec;
    document.getElementById("timer-start-btn").hidden = true;
    document.getElementById("timer-pause-btn").hidden = false;
    timerIntervalId = setInterval(() => {
      timerRemainingSec -= 1;
      updateTimerDisplay();
      if (timerRemainingSec <= 0) {
        stopTimer();
        const fb = document.getElementById("copy-feedback");
        fb.textContent = "Đã hết giờ làm bài. Bạn có thể copy bài làm gửi NotebookLM chấm điểm.";
      }
    }, 1000);
  }

  function populateExamSelect() {
    const select = document.getElementById("exam-question-select");
    select.innerHTML = "";

    const tGroup = document.createElement("optgroup");
    tGroup.label = "6 câu Lý thuyết";
    DATA.theory.forEach((t) => {
      const opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = t.shortTitle;
      tGroup.appendChild(opt);
    });
    select.appendChild(tGroup);

    const aGroup = document.createElement("optgroup");
    aGroup.label = "5 câu Vận dụng";
    DATA.apply.forEach((a) => {
      const opt = document.createElement("option");
      opt.value = a.id;
      opt.textContent = a.shortTitle;
      aGroup.appendChild(opt);
    });
    select.appendChild(aGroup);

    select.value = state.examSingleId;
  }

  function getActiveExamQuestions() {
    if (state.examMode === "full") {
      const q1 = getQuestionById(state.examFullTheoryId) || Object.assign({ kind: "theory" }, DATA.theory[0]);
      const q2 = getQuestionById(state.examFullApplyId) || Object.assign({ kind: "apply" }, DATA.apply[0]);
      return [q1, q2];
    }
    const q = getQuestionById(state.examSingleId) || Object.assign({ kind: "theory" }, DATA.theory[0]);
    return [q];
  }

  function updateExamWordStat() {
    const questions = getActiveExamQuestions();
    let total = 0;
    questions.forEach((q) => {
      const val = state.examDrafts[q.id] || "";
      const w = countWords(val);
      total += w;
      const meta = document.getElementById(`editor-count-${q.id}`);
      if (meta) {
        const hint = q.kind === "theory" ? "gợi ý 500–600 từ" : "gợi ý 300–400 từ";
        meta.textContent = `${w} từ (${hint})`;
      }
    });
    document.getElementById("exam-word-stat").textContent = `${total} từ`;
  }

  function renderReferencePanel(questions) {
    const panel = document.getElementById("exam-reference-panel");
    panel.innerHTML = questions
      .map((q, idx) => {
        const title = questions.length > 1 ? `Đối chiếu Câu ${idx + 1}: ${q.shortTitle}` : `Đối chiếu: ${q.shortTitle}`;
        const body = q.kind === "theory" ? q.outlineHtml + q.fullHtml : q.sampleHtml;
        return `<div class="reference-section"><h2 class="reference-title">${title}</h2><div class="prose-container">${body}</div></div>`;
      })
      .join("");
  }

  function renderExamView() {
    document.querySelectorAll("[data-exam-mode]").forEach((btn) => {
      const active = btn.dataset.examMode === state.examMode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });

    document.getElementById("exam-single-picker").hidden = state.examMode !== "single";
    document.getElementById("exam-full-picker").hidden = state.examMode !== "full";

    const select = document.getElementById("exam-question-select");
    select.value = state.examSingleId;

    const questions = getActiveExamQuestions();

    const promptBox = document.getElementById("exam-prompt-box");
    promptBox.innerHTML = questions
      .map((q, idx) => {
        const label =
          questions.length > 1
            ? `Câu ${idx + 1} (${q.kind === "theory" ? "Lý thuyết" : "Vận dụng"})`
            : q.kind === "theory"
              ? "Câu Lý thuyết"
              : "Câu Vận dụng";
        return `
          <div class="exam-prompt-item">
            <div class="exam-prompt-label">${label}</div>
            <p class="exam-prompt-text">${q.prompt}</p>
          </div>`;
      })
      .join("");

    const editorGrid = document.getElementById("exam-editor-grid");
    editorGrid.innerHTML = "";
    questions.forEach((q, idx) => {
      const wrap = document.createElement("div");
      const header = document.createElement("div");
      header.className = "editor-field-header";
      const label = document.createElement("label");
      label.className = "editor-label";
      label.setAttribute("for", `exam-ta-${q.id}`);
      label.textContent = questions.length > 1 ? `Bài làm Câu ${idx + 1}` : "Bài làm của bạn";
      const meta = document.createElement("span");
      meta.className = "editor-meta";
      meta.id = `editor-count-${q.id}`;
      header.appendChild(label);
      header.appendChild(meta);

      const ta = document.createElement("textarea");
      ta.className = "exam-textarea";
      ta.id = `exam-ta-${q.id}`;
      ta.placeholder = "Gõ trực tiếp hoặc dán bài bạn đã viết từ Word vào đây...";
      ta.value = state.examDrafts[q.id] || "";
      ta.addEventListener("input", () => {
        state.examDrafts[q.id] = ta.value;
        saveState();
        updateExamWordStat();
      });

      wrap.appendChild(header);
      wrap.appendChild(ta);
      editorGrid.appendChild(wrap);
    });

    updateExamWordStat();
    renderReferencePanel(questions);
    document.getElementById("copy-feedback").textContent = "";
  }

  function hideReferencePanel() {
    const panel = document.getElementById("exam-reference-panel");
    const btn = document.getElementById("toggle-reference-btn");
    if (panel) panel.hidden = true;
    if (btn) {
      btn.setAttribute("aria-expanded", "false");
      btn.textContent = "Hiện đáp án đối chiếu";
    }
  }

  function openPracticeForQuestion(qId) {
    state.examMode = "single";
    state.examSingleId = qId;
    saveState();
    switchTab("exam");
    hideReferencePanel();
    resetTimerForMode();
    renderExamView();
  }

  function buildNotebookLMPrompt() {
    const questions = getActiveExamQuestions();
    const lines = [
      "Hãy đóng vai giảng viên môn Tư tưởng Hồ Chí Minh, chấm bài làm dưới đây dựa theo tài liệu nguồn ND ON THI TT HCM T12_2026 và tthcm(1) trên thang điểm 10.",
      "Yêu cầu nhận xét: (1) Cho điểm từng phần, (2) Liệt kê ý đã làm đúng và đủ, (3) Chỉ rõ ý còn thiếu hoặc sai kiến thức/trích dẫn, (4) Gợi ý cách viết bổ sung ngắn gọn để đạt điểm cao khi thi 60 phút.",
      ""
    ];

    questions.forEach((q, idx) => {
      const answer = (state.examDrafts[q.id] || "").trim();
      const label = questions.length > 1 ? `CÂU ${idx + 1}` : "ĐỀ BÀI";
      lines.push(`=== ${label} (${q.kind === "theory" ? "Lý thuyết" : "Vận dụng"}) ===`);
      lines.push(q.prompt);
      lines.push("");
      lines.push(`Bài làm (${countWords(answer)} từ):`);
      lines.push(answer || "(Chưa viết bài)");
      lines.push("");
    });

    return lines.join("\n").trim();
  }

  async function copyForNotebookLM() {
    const text = buildNotebookLMPrompt();
    const fb = document.getElementById("copy-feedback");
    try {
      await navigator.clipboard.writeText(text);
      fb.textContent = "Đã copy đề bài, bài làm và câu lệnh chấm điểm. Dán thẳng vào NotebookLM là xong.";
    } catch {
      // Fallback for older/non-HTTPS contexts
      const temp = document.createElement("textarea");
      temp.value = text;
      document.body.appendChild(temp);
      temp.select();
      document.execCommand("copy");
      document.body.removeChild(temp);
      fb.textContent = "Đã copy đề bài, bài làm và câu lệnh chấm điểm. Dán thẳng vào NotebookLM là xong.";
    }
  }

  // ==================== EVENT WIRING ====================
  function initEvents() {
    document.getElementById("theme-toggle").addEventListener("click", () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      applyTheme();
      saveState();
    });

    document.getElementById("brand-link").addEventListener("click", (e) => {
      e.preventDefault();
      switchTab("theory");
    });

    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // Theory controls
    document.querySelectorAll("[data-theory-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.theoryMode = btn.dataset.theoryMode;
        saveState();
        renderTheoryView();
      });
    });

    document.getElementById("theory-cloze-toggle").addEventListener("change", (e) => {
      state.theoryCloze = e.target.checked;
      if (state.theoryCloze && state.theoryFill) {
        state.theoryFill = false;
      }
      saveState();
      renderTheoryView();
    });

    document.getElementById("theory-fill-toggle").addEventListener("change", (e) => {
      state.theoryFill = e.target.checked;
      if (state.theoryFill && state.theoryCloze) {
        state.theoryCloze = false;
      }
      saveState();
      renderTheoryView();
    });

    document.getElementById("theory-check-fill-all").addEventListener("click", () => {
      const wraps = Array.from(document.querySelectorAll("#theory-body .fill-blank-wrap"));
      wraps.forEach((w) => {
        checkSingleFillWrap(w);
        const btn = w.querySelector(".fill-blank-btn");
        const ans = w.querySelector(".fill-blank-answer");
        if (btn && ans) btn.textContent = ans.hidden ? "Xem" : "Ẩn";
      });
    });

    document.getElementById("theory-body").addEventListener("click", (e) => {
      const target = e.target.closest(".cloze");
      if (!target) return;
      if (!e.currentTarget.classList.contains("cloze-active")) return;
      target.classList.toggle("is-revealed");
      syncRevealAllButton(e.currentTarget, document.getElementById("theory-reveal-all"));
    });

    document.getElementById("theory-reveal-all").addEventListener("click", () => {
      const bodyEl = document.getElementById("theory-body");
      const items = Array.from(bodyEl.querySelectorAll(".cloze"));
      const allRevealed = items.length > 0 && items.every((el) => el.classList.contains("is-revealed"));
      items.forEach((el) => el.classList.toggle("is-revealed", !allRevealed));
      syncRevealAllButton(bodyEl, document.getElementById("theory-reveal-all"));
    });

    document.querySelectorAll("#theory-status-group [data-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.theoryStatus[state.selectedTheoryId] = btn.dataset.status;
        syncPlanFromQuestionStatus("theory", state.selectedTheoryId, btn.dataset.status);
        saveState();
        renderTheoryView();
        renderStudyPlan();
      });
    });

    // Apply controls
    document.querySelectorAll("[data-apply-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.applyMode = btn.dataset.applyMode;
        saveState();
        renderApplyView();
      });
    });

    document.getElementById("apply-cloze-toggle").addEventListener("change", (e) => {
      state.applyCloze = e.target.checked;
      saveState();
      resetClozeView(
        document.getElementById("apply-body"),
        document.getElementById("apply-reveal-all"),
        state.applyCloze
      );
    });

    document.getElementById("apply-body").addEventListener("click", (e) => {
      const target = e.target.closest(".cloze");
      if (!target) return;
      if (!e.currentTarget.classList.contains("cloze-active")) return;
      target.classList.toggle("is-revealed");
      syncRevealAllButton(e.currentTarget, document.getElementById("apply-reveal-all"));
    });

    document.getElementById("apply-reveal-all").addEventListener("click", () => {
      const bodyEl = document.getElementById("apply-body");
      const items = Array.from(bodyEl.querySelectorAll(".cloze"));
      const allRevealed = items.length > 0 && items.every((el) => el.classList.contains("is-revealed"));
      items.forEach((el) => el.classList.toggle("is-revealed", !allRevealed));
      syncRevealAllButton(bodyEl, document.getElementById("apply-reveal-all"));
    });

    document.querySelectorAll("#apply-status-group [data-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.applyStatus[state.selectedApplyId] = btn.dataset.status;
        syncPlanFromQuestionStatus("apply", state.selectedApplyId, btn.dataset.status);
        saveState();
        renderApplyView();
        renderStudyPlan();
      });
    });

    // Flashcards
    document.getElementById("flash-topic-select").addEventListener("change", (e) => {
      state.flashTopic = e.target.value;
      state.flashFilter = "all";
      flashIndex = 0;
      flashFlipped = false;
      saveState();
      renderFlashcard();
    });

    document.querySelectorAll("[data-flash-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.flashFilter = btn.dataset.flashFilter;
        flashIndex = 0;
        flashFlipped = false;
        saveState();
        renderFlashcard();
      });
    });

    const cardEl = document.getElementById("flashcard");
    const flipCard = () => {
      flashFlipped = !flashFlipped;
      cardEl.classList.toggle("is-flipped", flashFlipped);
    };
    cardEl.addEventListener("click", flipCard);
    cardEl.addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        flipCard();
      }
    });

    document.getElementById("flash-prev").addEventListener("click", () => {
      flashIndex -= 1;
      flashFlipped = false;
      renderFlashcard();
    });

    document.getElementById("flash-next").addEventListener("click", () => {
      flashIndex += 1;
      flashFlipped = false;
      renderFlashcard();
    });

    document.querySelectorAll("#flash-mark-group [data-flash-mark]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cards = getFilteredFlashcards();
        const card = cards[flashIndex];
        state.flashStatus[card.id] = btn.dataset.flashMark;
        saveState();
        renderFlashcard();
      });
    });

    document.addEventListener("keydown", (e) => {
      if (state.activeTab !== "flash") return;
      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space" && e.target !== cardEl) {
        e.preventDefault();
        flipCard();
      } else if (e.key === "ArrowLeft") {
        flashIndex -= 1;
        flashFlipped = false;
        renderFlashcard();
      } else if (e.key === "ArrowRight") {
        flashIndex += 1;
        flashFlipped = false;
        renderFlashcard();
      }
    });

    // Exam controls
    document.querySelectorAll("[data-exam-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.examMode = btn.dataset.examMode;
        saveState();
        hideReferencePanel();
        resetTimerForMode();
        renderExamView();
      });
    });

    document.getElementById("exam-question-select").addEventListener("change", (e) => {
      state.examSingleId = e.target.value;
      saveState();
      hideReferencePanel();
      renderExamView();
    });

    document.getElementById("exam-random-btn").addEventListener("click", () => {
      const pool = [...DATA.theory.map((t) => t.id), ...DATA.apply.map((a) => a.id)];
      const others = pool.filter((id) => id !== state.examSingleId);
      state.examSingleId = others[Math.floor(Math.random() * others.length)];
      saveState();
      hideReferencePanel();
      renderExamView();
    });

    document.getElementById("exam-draw-full-btn").addEventListener("click", () => {
      const tPool = DATA.theory.map((t) => t.id);
      const aPool = DATA.apply.map((a) => a.id);
      state.examFullTheoryId = tPool[Math.floor(Math.random() * tPool.length)];
      state.examFullApplyId = aPool[Math.floor(Math.random() * aPool.length)];
      saveState();
      hideReferencePanel();
      resetTimerForMode();
      renderExamView();
    });

    document.getElementById("timer-start-btn").addEventListener("click", startTimer);
    document.getElementById("timer-pause-btn").addEventListener("click", stopTimer);
    document.getElementById("timer-reset-btn").addEventListener("click", resetTimerForMode);

    document.getElementById("copy-notebooklm-btn").addEventListener("click", copyForNotebookLM);

    document.getElementById("toggle-reference-btn").addEventListener("click", (e) => {
      const panel = document.getElementById("exam-reference-panel");
      const open = panel.hidden;
      panel.hidden = !open;
      e.currentTarget.setAttribute("aria-expanded", String(open));
      e.currentTarget.textContent = open ? "Ẩn đáp án đối chiếu" : "Hiện đáp án đối chiếu";
    });

    document.getElementById("clear-draft-btn").addEventListener("click", () => {
      const questions = getActiveExamQuestions();
      questions.forEach((q) => {
        delete state.examDrafts[q.id];
      });
      saveState();
      renderExamView();
      document.getElementById("copy-feedback").textContent = "Đã xóa nháp cho đề hiện tại.";
    });
  }

  // Boot
  applyTheme();
  populateExamSelect();
  populateFlashTopicSelect();
  renderStudyPlan();
  renderTheoryView();
  renderApplyView();
  renderFlashcard();
  resetTimerForMode();
  renderExamView();
  initEvents();
  switchTab(state.activeTab || "theory");
})();
