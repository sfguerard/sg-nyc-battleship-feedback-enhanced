(() => {
  const app = document.getElementById('app');

  const STATE = {
    screen: 'intro', // intro | placement | battle | result
    config: { size: 10, vehicles: 5 },
    player: {
      board: null,
      placements: [],
      guesses: new Set(),
    },
    ai: {
      board: null,
      guesses: new Set(),
    },
    rng: seededRandom(Date.now()),
  };

  function seededRandom(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 2**32;
    };
  }

  function teardownBattle() {
    if (STATE.battle) {
      if (STATE.battle.timer) {
        try { clearInterval(STATE.battle.timer); } catch (_) {}
        STATE.battle.timer = null;
      }
      // Remove global key handler if installed
      if (STATE.battle._keyHandlerInstalled && STATE.battle._keyHandler) {
        try { window.removeEventListener('keydown', STATE.battle._keyHandler); } catch (_) {}
      }
    }
    // Also remove any win overlay elements left over (safe no-op)
    try {
      const app = document.getElementById('app');
      const overlays = app ? app.querySelectorAll('.overlay') : [];
      overlays && overlays.forEach(node => node.parentNode && node.parentNode.removeChild(node));
    } catch (_) {}
  }

  function installAudioPriming() {
    if (AUDIO._primed) return;
    const prime = () => {
      try { getAudioCtx().resume(); } catch (_) {}
      window.removeEventListener('pointerdown', prime, true);
      window.removeEventListener('keydown', prime, true);
      AUDIO._primed = true;
    };
    window.addEventListener('pointerdown', prime, true);
    window.addEventListener('keydown', prime, true);
  }

  function renderTurnLog() {
    const aiOnly = STATE.battle.turns.filter(t => t.who === 'AI');
    const last = aiOnly.slice(-12); // cap length
    const line = last.map(t => `${t.coord} (${t.hit ? 'hit' : 'miss'})`).join(', ');
    return el('div', { class: 'history' }, [
      el('div', { class: 'battle-subtitle' }, 'AI Turn Log'),
      el('div', { class: 'history-item' }, line)
    ]);
  }

  function installBattleKeyHandler() {
    if (STATE.battle._keyHandlerInstalled) return;
    const handler = (e) => {
      if (STATE.screen !== 'battle' || STATE.battle.over) return;
      // Ignore if typing inside an input/textarea other than our guess input
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
      // If focus is in an input (our guess field), let its own handlers manage keys
      if (tag === 'input' || tag === 'textarea') return;
      const key = e.key;
      if (key === 'Enter') { e.preventDefault(); onSubmitGuess(); return; }
      if (key === 'Backspace') { e.preventDefault(); onBackspace(); return; }
      if (key === 'Escape') { e.preventDefault(); onClear(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // Ignore Shift itself; Shift+letter is fine since key carries the letter
      if (key === 'Shift') return;
      const upper = key.toUpperCase();
      if (/^[A-J]$/.test(upper)) { e.preventDefault(); onPadPress(upper); return; }
      if (/^[0-9]$/.test(key)) { e.preventDefault(); onPadPress(key); return; }
    };
    window.addEventListener('keydown', handler);
    STATE.battle._keyHandlerInstalled = true;
    STATE.battle._keyHandler = handler;
  }

  function setScreen(name) {
    STATE.screen = name;
    render();
  }

  function render() {
    app.innerHTML = '';
    if (STATE.screen === 'intro') return renderIntro();
    if (STATE.screen === 'placement') return renderPlacement();
    if (STATE.screen === 'battle') return renderBattle();
    if (STATE.screen === 'result') return renderResult();
    if (STATE.screen === 'about') return renderAbout();
  }

  function renderIntro() {
    const root = el('div', { class: 'container' }, [
      el('div', { class: 'header' }, [
        el('div', { class: 'badge' }, 'New Game')
      ]),
      el('h1', { class: 'title' }, "Welcome to Stephanie's NYC Battleship Adventure, Cognition Team!"),
      el('p', { class: 'subtitle' }, [
        "In celebration of Cognition's expansion into NYC, you will be assigned 5 iconic NYC vehicles to place on a 10x10 grid. ",
        'An AI opponent will secretly place its own fleet on an identical grid. ',
        'Take turns calling out grid coordinates to find and sink your vehicles. ',
        'Whoever finishes first wins!'
      ]),
      el('div', { class: 'hr' }),
      el('div', { class: 'grid-wrap' }, [
        el('div', { class: 'panel' }, [
          el('div', { class: 'screen-title' }, 'Your NYC Fleet'),
          el('ul', { class: 'list' }, [
            el('li', {}, 'The Staten Island Ferry'),
            el('li', {}, 'FDNY Fire Boat (343)'),
            el('li', {}, 'Police Helicopter (NYPD Aviation)'),
            el('li', {}, 'Subway Tunnel Maintenance Inspection Submarine'),
            el('li', {}, 'Yellow Water Taxi')
          ]),
          el('p', { class: 'small' }, 'Place these on the grid next.')
        ]),
        el('div', { class: 'panel' }, [
          el('div', { class: 'screen-title' }, 'Steps to Play'),
          el('ul', { class: 'list' }, [
            el('li', {}, 'You will place your 5 vehicles on a 10x10 grid.'),
            el('li', {}, 'AI secretly places its fleet on its grid.'),
            el('li', {}, 'Take turns guessing coordinates (e.g., B7).'),
            el('li', {}, 'First to sink all opposing vehicles wins!')
          ])
        ])
      ]),
      el('div', { class: 'hr' }),
      el('div', { class: 'actions' }, [
        el('button', { class: 'button', onclick: () => startGame() }, 'Begin Play, Place your Vehicles!'),
        el('button', { class: 'button secondary', onclick: () => showCredits() }, 'About This Game')
      ])
    ]);

    app.appendChild(root);
  }

  function startGame() {
    // Clean up any prior battle state to avoid leaks interfering with navigation
    teardownBattle();
    STATE.player.board = createEmptyBoard(STATE.config.size);
    STATE.ai.board = createEmptyBoard(STATE.config.size);
    STATE.player.placements = [];
    STATE.player.guesses = new Set();
    STATE.ai.guesses = new Set();
    STATE.ui = { selectedKey: null, rotation: 0 };
    // Pre-place AI fleet randomly with a few retries to ensure reliability
    let placed = false;
    for (let attempt = 0; attempt < 5 && !placed; attempt++) {
      try {
        STATE.ai.board = createEmptyBoard(STATE.config.size);
        placeFleetRandom(STATE.ai.board, defaultFleet(), STATE.rng);
        placed = true;
      } catch (_) {
        // try again with the same or new rng state
      }
    }
    if (!placed) {
      // As a final fallback, reinitialize RNG and try once more
      STATE.rng = seededRandom(Date.now());
      STATE.ai.board = createEmptyBoard(STATE.config.size);
      placeFleetRandom(STATE.ai.board, defaultFleet(), STATE.rng);
    }
    setScreen('placement');
  }

  function showCredits() {
    setScreen('about');
  }

  function renderAbout() {
    const root = el('div', { class: 'container' }, [
      el('div', { class: 'screen-title' }, 'About This Game'),
      el('p', { class: 'subtitle' }, "This game was created by Stephanie Guerard as part of her application to join the Cognition team."),
      el('p', { class: 'subtitle' }, "With experience in selling enterprise & complex technology to senior (including C-Suite) decision-makers and positioning the value of AI solutions, Stephanie is confident in her ability to positively contribute to Cognition's next chapter of revenue growth."),
      el('p', { class: 'subtitle' }, "For further information about her qualifications and interest in the role, she may be contacted at the email/phone number previously provided."),
      el('div', { class: 'hr' }),
      el('div', { class: 'actions' }, [
        el('button', { class: 'button secondary', onclick: () => setScreen('intro') }, 'Back'),
        el('button', { class: 'button secondary', onclick: () => window.close() }, 'Exit')
      ])
    ]);
    app.appendChild(root);
  }

  function defaultFleet() {
    return [
      { name: 'The Staten Island Ferry', size: 5, key: 'A' },
      { name: 'FDNY Fire Boat (343)', size: 4, key: 'B' },
      { name: 'Police Helicopter (NYPD Aviation)', size: 3, key: 'C' },
      { name: 'Subway Tunnel Maintenance Inspection Submarine', size: 3, key: 'D' },
      { name: 'Yellow Water Taxi', size: 2, key: 'E' },
    ];
  }

  function createEmptyBoard(n) {
    return Array.from({ length: n }, () => Array.from({ length: n }, () => '.'));
  }

  function placeFleetRandom(board, fleet, rng) {
    for (const ship of fleet) {
      let placed = false;
      let attempts = 0;
      while (!placed && attempts < 500) {
        attempts++;
        const horiz = rng() < 0.5;
        const n = board.length;
        const row = Math.floor(rng() * n);
        const col = Math.floor(rng() * n);
        if (canPlace(board, row, col, ship.size, horiz)) {
          placeShip(board, row, col, ship.size, horiz, ship.key);
          placed = true;
        }
      }
      if (!placed) throw new Error('Failed to place AI ship.');
    }
  }

  function canPlace(board, r, c, size, horiz) {
    const n = board.length;
    if (horiz) {
      if (c + size > n) return false;
      for (let i = 0; i < size; i++) if (board[r][c+i] !== '.') return false;
    } else {
      if (r + size > n) return false;
      for (let i = 0; i < size; i++) if (board[r+i][c] !== '.') return false;
    }
    return true;
  }

  function placeShip(board, r, c, size, horiz, key) {
    if (horiz) {
      for (let i = 0; i < size; i++) board[r][c+i] = key;
    } else {
      for (let i = 0; i < size; i++) board[r+i][c] = key;
    }
  }

  // Placeholder Placement screen
  function renderPlacement() {
    const fleet = defaultFleet();
    const n = STATE.config.size;
    const fleetByKey = Object.fromEntries(fleet.map(f => [f.key, f]));
    const placedKeys = new Set(STATE.player.placements.map(p => p.key));

    // If nothing selected yet, suggest the first unplaced; otherwise respect user's selection/order
    if (!STATE.ui) STATE.ui = { selectedKey: null, rotation: 0 };
    if (!STATE.ui.selectedKey) {
      const next = fleet.find(f => !placedKeys.has(f.key));
      STATE.ui.selectedKey = next ? next.key : null;
      STATE.ui.rotation = 0;
    }

    const boardWrap = el('div', { class: 'board-wrap' });
    // top-left corner label
    boardWrap.appendChild(el('div', { class: 'label corner' }, ''));
    // column labels A-J
    const colLabels = 'ABCDEFGHIJ'.split('');
    for (let c = 0; c < n; c++) boardWrap.appendChild(el('div', { class: 'label' }, colLabels[c]));
    // rows with row label and cells
    // Build a quick lookup for preview cells (if any)
    const previewSet = new Set();
    const previewBad = !!STATE.ui?.preview?.bad;
    if (STATE.ui?.preview?.cells) {
      for (const pt of STATE.ui.preview.cells) previewSet.add(`${pt.r},${pt.c}`);
    }

    for (let r = 0; r < n; r++) {
      boardWrap.appendChild(el('div', { class: 'label' }, String(r + 1)));
      for (let c = 0; c < n; c++) {
        const kv = STATE.player.board[r][c];
        const icon = kv !== '.' ? iconForKey(kv) : '';
        const selected = kv !== '.' && STATE.ui?.selectedKey === kv;
        const cls = ['cell'];
        if (kv !== '.') cls.push('has-ship');
        if (selected) cls.push('ship-selected');
        if (previewSet.has(`${r},${c}`)) cls.push(previewBad ? 'preview-bad' : 'preview-ok');
        if (STATE.ui?.flash?.cells && STATE.ui.flash.cells.some(pt => pt.r === r && pt.c === c)) cls.push('flash-ok');
        const cell = el('div', { class: cls.join(' '), dataset: { r, c } }, icon ? el('span', { class: 'cell-icon' }, icon) : '');
        cell.onpointerdown = (e) => onCellPointerDown(r, c, kv, e);
        cell.onpointerenter = () => onCellEnter(r, c);
        boardWrap.appendChild(cell);
      }
    }

    // Side panel with vehicles (selection happens via board for already-placed ones)
    const side = el('div', { class: 'panel' }, [
      el('div', { class: 'screen-title' }, 'Select a Vehicle'),
      el('div', { class: 'vehicle-list' }, fleet.map(v => {
        const selected = STATE.ui?.selectedKey === v.key;
        const isPlaced = placedKeys.has(v.key);
        // allow re-selecting even if already placed
        const btn = el('button', { class: `vehicle-button${selected ? ' selected' : ''}` , onclick: () => {
          STATE.ui.selectedKey = v.key;
          // infer orientation if already placed
          const placement = STATE.player.placements.find(p => p.key === v.key);
          if (placement) {
            const sameRow = placement.cells.every(pt => pt.r === placement.cells[0].r);
            STATE.ui.rotation = sameRow ? 0 : 90;
          } else {
            STATE.ui.rotation = 0;
          }
          render();
        } }, [
          el('span', { class: 'vehicle-icon' }, iconForKey(v.key)),
          el('div', {}, [
            el('div', {}, [ v.name, isPlaced ? el('span', { class: 'vehicle-meta', style: { fontStyle: 'italic', marginLeft: '8px' } }, '(Placed)') : '' ]),
            el('div', { class: 'vehicle-meta' }, `Requires ${v.size} grid spaces`)
          ])
        ]);
        return btn;
      })),
    ]);

    const root = el('div', { class: 'container' }, [
      el('div', { class: 'screen-title' }, 'Place Your Vehicles'),
      el('p', { class: 'small' }, 'Please Note:'),
      el('ul', { class: 'list small' }, [
        el('li', {}, 'No overlaps.'),
        el('li', {}, 'Only horizontal or vertical placement is allowed.'),
        el('li', {}, 'To move a vehicle once placed, reselect it on the vehicle panel, then drag & drop to a set of spaces that fits.')
      ]),
      el('div', { class: 'grid-3' }, [
        // left: vehicle panel
        side,
        // middle: rotate panel
        el('div', { class: 'panel rotate-panel' }, [
          el('div', { class: 'small' }, 'To Rotate'),
          el('p', { class: 'small' }, 'Vehicles default to horizontal. To place vertically, use one of these options:'),
          el('ul', { class: 'list small' }, [
            el('li', {}, 'Option 1: Place horizontally, select it on the grid, then press "Rotate".'),
            el('li', {}, 'Option 2: Press "Rotate" before placing the next vehicle.')
          ]),
          el('div', { class: 'rotate-row' }, [
            el('button', { class: 'button secondary', onclick: () => onRotateClick() }, 'Rotate')
          ]),
          el('p', { class: 'small' }, 'Press "Rotate" again to switch back to horizontal.'),
        ]),
        // right: grid
        boardWrap
      ]),
      el('div', { class: 'hr' }),
      el('div', { class: 'small', style: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' } }, [
        'Once all vehicles have been placed, you will be able to select to move forward with play!',
        ...(STATE.player.placements.length === fleet.length
          ? [el('button', { class: 'button', onclick: () => setScreen('battle') }, 'Vehicles Placed - Ready to Play?')]
          : []),
        el('div', { class: 'actions' }, [
          el('button', { class: 'button secondary', onclick: () => setScreen('intro') }, 'Back'),
          el('button', { class: 'button secondary', onclick: () => window.close() }, 'Exit')
        ])
      ]),
    ]);

    app.appendChild(root);
  }

  function tryPlaceAt(r, c) {
    const fleet = defaultFleet();
    const byKey = Object.fromEntries(fleet.map(f => [f.key, f]));
    const key = STATE.ui?.selectedKey;
    if (!key) return;
    if (STATE.player.placements.some(p => p.key === key)) return; // already placed
    const ship = byKey[key];
    const horiz = STATE.ui.rotation === 0;
    if (!canPlace(STATE.player.board, r, c, ship.size, horiz)) return;
    placeShip(STATE.player.board, r, c, ship.size, horiz, key);
    const cells = [];
    for (let i = 0; i < ship.size; i++) cells.push({ r: r + (horiz ? 0 : i), c: c + (horiz ? i : 0) });
    STATE.player.placements.push({ key, cells });
    setFlash(cells);
    // Auto-select next unplaced vehicle in list order (wrap-around)
    const placedKeys = new Set(STATE.player.placements.map(p => p.key));
    const currIndex = fleet.findIndex(f => f.key === key);
    let nextKey = null;
    for (let step = 1; step <= fleet.length; step++) {
      const idx = (currIndex + step) % fleet.length;
      const candidate = fleet[idx];
      if (!placedKeys.has(candidate.key)) { nextKey = candidate.key; break; }
    }
    STATE.ui.selectedKey = nextKey;
    // Default next placement to horizontal
    STATE.ui.rotation = 0;
    render();
  }

  function onCellPointerDown(r, c, kv, e) {
    try { if (e) e.preventDefault(); } catch (_) {}
    const placingKey = STATE.ui?.selectedKey;
    if (kv && kv !== '.') {
      // If user is currently placing a different vehicle, do not switch selection
      if (placingKey && placingKey !== kv) return;
      // Otherwise, select this placed vehicle for move/rotate
      STATE.ui.selectedKey = kv;
      const placement = STATE.player.placements.find(p => p.key === kv);
      if (placement) {
        const sameRow = placement.cells.every(pt => pt.r === placement.cells[0].r);
        STATE.ui.rotation = sameRow ? 0 : 90;
      }
      startDrag(r, c, kv, e);
    } else {
      tryPlaceAt(r, c);
    }
  }

  function onRotateClick() {
    const key = STATE.ui?.selectedKey;
    if (!key) { STATE.ui.rotation = STATE.ui.rotation === 0 ? 90 : 0; render(); return; }
    const fleet = defaultFleet();
    const byKey = Object.fromEntries(fleet.map(f => [f.key, f]));
    const ship = byKey[key];
    const placement = STATE.player.placements.find(p => p.key === key);
    if (!placement) { STATE.ui.rotation = STATE.ui.rotation === 0 ? 90 : 0; render(); return; }
    const currentSameRow = placement.cells.every(pt => pt.r === placement.cells[0].r);
    const newHoriz = !currentSameRow; // toggle orientation
    // Temporarily clear current ship to test fits
    removeShip(STATE.player.board, placement.cells);
    const n = STATE.config.size;
    // Compute original center
    const minR = Math.min(...placement.cells.map(pt => pt.r));
    const maxR = Math.max(...placement.cells.map(pt => pt.r));
    const minC = Math.min(...placement.cells.map(pt => pt.c));
    const maxC = Math.max(...placement.cells.map(pt => pt.c));
    const centerR = (minR + maxR) / 2;
    const centerC = (minC + maxC) / 2;
    // Search all possible placements in the new orientation; choose closest to original center
    let best = null;
    if (newHoriz) {
      for (let r = 0; r < n; r++) {
        for (let startC = 0; startC <= n - ship.size; startC++) {
          if (!canPlace(STATE.player.board, r, startC, ship.size, true)) continue;
          const midC = startC + (ship.size - 1) / 2;
          const dist = Math.abs(r - centerR) + Math.abs(midC - centerC);
          if (!best || dist < best.dist) best = { r, c: startC, dist };
        }
      }
    } else {
      for (let c = 0; c < n; c++) {
        for (let startR = 0; startR <= n - ship.size; startR++) {
          if (!canPlace(STATE.player.board, startR, c, ship.size, false)) continue;
          const midR = startR + (ship.size - 1) / 2;
          const dist = Math.abs(midR - centerR) + Math.abs(c - centerC);
          if (!best || dist < best.dist) best = { r: startR, c, dist };
        }
      }
    }
    if (best) {
      if (newHoriz) {
        placeShip(STATE.player.board, best.r, best.c, ship.size, true, key);
        const newCells = [];
        for (let i = 0; i < ship.size; i++) newCells.push({ r: best.r, c: best.c + i });
        placement.cells = newCells;
        STATE.ui.rotation = 0;
      } else {
        placeShip(STATE.player.board, best.r, best.c, ship.size, false, key);
        const newCells = [];
        for (let i = 0; i < ship.size; i++) newCells.push({ r: best.r + i, c: best.c });
        placement.cells = newCells;
        STATE.ui.rotation = 90;
      }
    } else {
      // restore original
      for (const pt of placement.cells) STATE.player.board[pt.r][pt.c] = key;
    }
    render();
  }

  // Drag-and-move support
  function startDrag(r, c, key, e) {
    const placement = STATE.player.placements.find(p => p.key === key);
    if (!placement) return;
    STATE.ui.selectedKey = key;
    // Set rotation to current orientation
    const sameRow = placement.cells.every(pt => pt.r === placement.cells[0].r);
    STATE.ui.rotation = sameRow ? 0 : 90;
    // Store original
    const r0 = Math.min(...placement.cells.map(pt => pt.r));
    const c0 = Math.min(...placement.cells.map(pt => pt.c));
    const offset = sameRow ? (c - c0) : (r - r0);
    STATE.ui.drag = { key, size: placement.cells.length, offset, original: { cells: placement.cells.slice(), r0, c0, horiz: sameRow } };
    // Remove from board to allow preview
    removeShip(STATE.player.board, placement.cells);
    STATE.ui.preview = null;
    // mouseup listener to end drag
    // Enable pointer capture if possible to keep events even if leaving the cell
try { if (e && e.target && e.pointerId != null) e.target.setPointerCapture(e.pointerId); } catch (_) {}
// pointermove to live-update preview under finger
const move = (ev) => {
  try { ev.preventDefault(); } catch (_) {}
  const elAt = document.elementFromPoint(ev.clientX, ev.clientY);
  const targetCell = elAt && elAt.closest ? elAt.closest('.cell') : null;
  if (targetCell && targetCell.dataset) {
    const rr = Number(targetCell.dataset.r);
    const cc = Number(targetCell.dataset.c);
    if (!Number.isNaN(rr) && !Number.isNaN(cc)) onCellEnter(rr, cc);
  }
};
document.addEventListener('pointermove', move, { passive: false });
// end/cancel listeners to finish drag and cleanup
const end = () => {
  try { document.removeEventListener('pointermove', move, { passive: false }); } catch (_) {}
  endDragOnce();
};
document.addEventListener('pointerup', end, { once: true });
document.addEventListener('pointercancel', end, { once: true });
render();
    render();
  }

  function onCellEnter(r, c) {
    // Hover preview for placement or dragging
    const key = STATE.ui?.selectedKey;
    if (!key) return;
    const fleet = defaultFleet();
    const ship = fleet.find(s => s.key === key);
    const horiz = STATE.ui.rotation === 0;
    // If dragging, anchor should account for grabbed offset within the vehicle
    let anchorR = r;
    let anchorC = c;
    if (STATE.ui?.drag && STATE.ui.drag.key === key) {
      const off = STATE.ui.drag.offset || 0;
      anchorR = horiz ? r : r - off;
      anchorC = horiz ? c - off : c;
      const n = STATE.config.size;
      if (horiz) {
        if (anchorC < 0) anchorC = 0;
        if (anchorC > n - ship.size) anchorC = n - ship.size;
        if (anchorR < 0) anchorR = 0;
        if (anchorR > n - 1) anchorR = n - 1;
      } else {
        if (anchorR < 0) anchorR = 0;
        if (anchorR > n - ship.size) anchorR = n - ship.size;
        if (anchorC < 0) anchorC = 0;
        if (anchorC > n - 1) anchorC = n - 1;
      }
    }
    const can = canPlace(STATE.player.board, anchorR, anchorC, ship.size, horiz);
    const cells = [];
    for (let i = 0; i < ship.size; i++) cells.push({ r: anchorR + (horiz ? 0 : i), c: anchorC + (horiz ? i : 0) });
    STATE.ui.preview = { cells, bad: !can };
    updatePreviewClasses();
  }

  function updatePreviewClasses() {
    const container = document.getElementById('app');
    const cells = container.querySelectorAll('.cell');
    cells.forEach(node => {
      node.classList.remove('preview-ok', 'preview-bad');
    });
    const prev = STATE.ui?.preview;
    if (!prev || !prev.cells) return;
    for (const pt of prev.cells) {
      const sel = `.cell[data-r="${pt.r}"][data-c="${pt.c}"]`;
      const node = container.querySelector(sel);
      if (node) node.classList.add(prev.bad ? 'preview-bad' : 'preview-ok');
    }
  }

  function endDragOnce() {
    // Commit drag if possible, otherwise restore
    const drag = STATE.ui?.drag;
    if (!drag) { render(); return; }
    const key = drag.key;
    const fleet = defaultFleet();
    const ship = fleet.find(s => s.key === key);
    const horiz = STATE.ui.rotation === 0;
    const target = STATE.ui.preview?.cells?.[0];
    let placed = false;
    if (target && !STATE.ui.preview.bad) {
      const r = target.r;
      const c = target.c;
      if (canPlace(STATE.player.board, r, c, ship.size, horiz)) {
        placeShip(STATE.player.board, r, c, ship.size, horiz, key);
        // update placement
        const p = STATE.player.placements.find(p => p.key === key);
        const cells = [];
        for (let i = 0; i < ship.size; i++) cells.push({ r: r + (horiz ? 0 : i), c: c + (horiz ? i : 0) });
        if (p) p.cells = cells; else STATE.player.placements.push({ key, cells });
        setFlash(cells);
        placed = true;
      }
    }
    if (!placed) {
      // restore original
      const orig = drag.original;
      placeShip(STATE.player.board, orig.r0, orig.c0, drag.size, orig.horiz, key);
      const p = STATE.player.placements.find(p => p.key === key);
      if (p) p.cells = orig.cells.slice(); else STATE.player.placements.push({ key, cells: orig.cells.slice() });
    }
    STATE.ui.drag = null;
    // After finishing drag, auto-select next unplaced vehicle if any; if all placed, clear selection and preview
    const placedKeys = new Set(STATE.player.placements.map(p => p.key));
    const next = fleet.find(f => !placedKeys.has(f.key));
    if (next) {
      STATE.ui.selectedKey = next.key;
      STATE.ui.rotation = 0;
    } else {
      STATE.ui.selectedKey = null;
    }
    STATE.ui.preview = null;
    render();
  }

  function setFlash(cells) {
    STATE.ui.flash = { cells };
    // Clear any previous preview; allow immediate hover of next selection
    STATE.ui.preview = null;
    setTimeout(() => { STATE.ui.flash = null; render(); }, 1000);
  }

  function removeShip(board, cells) {
    for (const pt of cells) board[pt.r][pt.c] = '.';
  }

  function iconForKey(k) {
    switch (k) {
      case 'A': return '⛴️'; // Staten Island Ferry
      case 'B': return '🚒'; // FDNY Fire Boat
      case 'C': return '🚁'; // Police Helicopter
      case 'D': return '🚇'; // Subway maintenance submarine (represented)
      case 'E': return '🚕'; // Yellow Water Taxi (yellow taxi emoji)
      default: return '■';
    }
  }

  // Placeholder Battle screen
  function renderBattle() {
    if (!STATE.battle) STATE.battle = { input: '', history: [], correct: [], incorrect: [], turns: [], startTs: Date.now(), elapsed: 0, over: false, winner: null, timer: null, error: '' };
    ensureAIBoard();
    ensurePlayerGuesses();
    ensureAIGuesses();
    startBattleTimer();
    // Safety: if a win/lose condition was reached but not captured during a prior event, finalize it here
    if (!STATE.battle.over) {
      if (isAllSunk(STATE.ai.board, STATE.player.guesses)) {
        endBattle('user');
      } else if (isAllSunk(STATE.player.board, STATE.ai.guesses)) {
        endBattle('ai');
      }
    }
    const letters = 'ABCDEFGHIJ'.split('');
    const numbers = Array.from({ length: 10 }, (_, i) => (i+1).toString());

    function makePadButton(label, cls, handler) {
      return el('button', { class: `pad-button${cls ? ' ' + cls : ''}`, onclick: handler }, label);
    }

    const inputEl = el('input', {
      class: 'guess-input',
      value: STATE.battle.input,
      oninput: (e) => handleTyping(e.target.value),
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); onSubmitGuess(); } }
    });

    const padGrid = el('div', { class: 'pad-grid' }, [
      // Letters A-J
      ...letters.map(ch => makePadButton(ch, '', () => onPadPress(ch))),
      // Numbers 1-9 and 10
      ...numbers.slice(0,9).map(n => makePadButton(n, '', () => onPadPress(n))),
      makePadButton('10', '', () => onPadPress('10')),
      // Actions
      makePadButton('Clear', 'warn', () => onClear()),
      makePadButton('Backspace', 'warn backspace', () => onBackspace()),
      makePadButton('Submit', 'action', () => onSubmitGuess())
    ]);

    const correctList = el('div', {}, [
      el('div', { class: 'battle-subtitle' }, 'Correct Guesses'),
      el('div', { class: 'history-item' }, STATE.battle.correct.join(', '))
    ]);
    const incorrectList = el('div', {}, [
      el('div', { class: 'battle-subtitle' }, 'Incorrect Guesses'),
      el('div', { class: 'history-item' }, STATE.battle.incorrect.join(', '))
    ]);
    const history = el('div', { class: 'history' }, [
      el('div', {}, 'Your guesses:'),
      correctList,
      incorrectList
    ]);

    const dialPad = el('div', { class: 'dialpad' }, [
      el('div', { class: 'screen-title' }, 'Let the Battle Begin!'),
      el('div', { class: 'subtitle small' }, 'Enter Coordinate Guesses'),
      el('div', { class: 'input-row' }, [
        el('div', { class: 'small', style: { flex: '1' } }, [ 'Time: ', el('span', { class: 'timer' }, formatTime(STATE.battle.elapsed)) ]),
        el('button', { class: 'button secondary', onclick: () => window.close() }, 'Exit')
      ]),
      el('div', { class: 'input-row' }, [ inputEl ]),
      el('div', { class: 'error', id: 'guess-error' }, STATE.battle.error || ''),
      padGrid,
      history
    ]);

    const opponentGrid = renderOpponentGrid();
    const layout = el('div', { class: 'battle-layout' }, [
      dialPad,
      opponentGrid
    ]);

    const resultBanner = STATE.battle.over ? renderBattleResult() : '';
    const root = el('div', { class: 'container' }, [
      layout,
      resultBanner,
      el('div', { class: 'hr' }),
      el('div', { class: 'actions' }, [
        el('button', { class: 'button secondary', onclick: () => restartGameToPlacement() }, 'Restart with New Placements?'),
        el('button', { class: 'button secondary', onclick: () => window.close() }, 'Exit')
      ])
    ]);
    app.appendChild(root);
    if (STATE.battle.over) {
      app.appendChild(renderBattleOverlay());
      window.scrollTo(0, 0);
    }
    // Autofocus the input on first render of battle screen
    setTimeout(() => { try { inputEl.focus(); } catch (_) {} }, 0);
    installBattleKeyHandler();
    installAudioPriming();
  }

  // Battle helpers
  function handleTyping(raw) {
    // Normalize to Letter then Number, accept up to 3 chars total
    const inp = (raw || '').toString().toUpperCase().replace(/\s+/g, '');
    const norm = normalizeBattleInput(inp);
    STATE.battle.input = norm.value.slice(0, 3);
    // Do not show interim errors; validate on submit only
    STATE.battle.error = '';
    const errEl = document.getElementById('guess-error');
    if (errEl) errEl.textContent = '';
  }

  function onPadPress(token) {
    const curr = (STATE.battle.input || '').toUpperCase();
    const candidate = curr + (token === '10' ? '10' : token);
    const norm = normalizeBattleInput(candidate);
    STATE.battle.input = norm.value.slice(0, 3);
    render();
  }

  function onBackspace() {
    let v = STATE.battle.input || '';
    if (v.endsWith('10')) v = v.slice(0, -2); else v = v.slice(0, -1);
    STATE.battle.input = v;
    if (!v || /^[A-J]/.test(v)) STATE.battle.error = '';
    render();
  }

  function onClear() {
    STATE.battle.input = '';
    STATE.battle.error = '';
    render();
  }

  function normalizeBattleInput(s) {
    // Extract first letter A-J and subsequent number (supports 10)
    const up = (s || '').toUpperCase().replace(/[^A-J0-9]/g, '');
    let letter = '';
    let digits = '';
    for (const ch of up) {
      if (!letter && /[A-J]/.test(ch)) { letter = ch; continue; }
      if (/[0-9]/.test(ch)) { digits += ch; }
    }
    // Normalize digits to 10 or a single 1-9
    if (digits.startsWith('10')) digits = '10';
    else if (digits.length > 0) {
      digits = digits[0] === '0' ? '' : digits[0];
    }
    return { value: letter ? (letter + digits) : up.slice(0, 3), letterPresent: !!letter };
  }

  function onSubmitGuess() {
    const v = (STATE.battle.input || '').toUpperCase();
    if (!/^([A-J])(10|[1-9])$/.test(v)) {
      STATE.battle.error = 'A letter must be entered before the number in order to submit a guess.';
      alert('Please enter a valid coordinate like A5 or J10');
      return;
    }
    // Prevent duplicate guesses
    if (STATE.player.guesses.has(v)) {
      alert('You already guessed ' + v + '. Try a different coordinate.');
      return;
    }
    STATE.player.guesses.add(v);
    STATE.battle.history.push(v);
    // Determine hit or miss on AI board
    const { r, c } = coordToRC(v);
    const hit = STATE.ai.board[r][c] && STATE.ai.board[r][c] !== '.';
    if (hit) STATE.battle.correct.push(v); else STATE.battle.incorrect.push(v);
    // Log player's turn
    STATE.battle.turns.push({ who: 'You', coord: v, hit });
    // Check if user wins
    if (isAllSunk(STATE.ai.board, STATE.player.guesses)) {
      endBattle('user');
      return;
    }
    // AI takes a turn
    const aiTurn = aiTakeTurn();
    if (aiTurn) STATE.battle.turns.push({ who: 'AI', coord: aiTurn.coord, hit: aiTurn.hit });
    if (isAllSunk(STATE.player.board, STATE.ai.guesses)) {
      endBattle('ai');
      return;
    }
    STATE.battle.input = '';
    STATE.battle.error = '';
    render();
  }

  function renderBattleResult() {
    const userWon = STATE.battle.winner === 'user';
    const title = userWon ? 'Congratulations!' : 'Sorry, but your AI opponent has won!';
    const msg = userWon
      ? `You won by sinking all the opponent's vehicles in ${formatTime(STATE.battle.elapsed)}.`
      : 'Better luck next time!';
    return el('div', { class: 'result-banner' }, [
      el('div', { class: 'title' }, title),
      el('div', {}, msg),
      el('div', { class: 'result-actions' }, [
        el('button', { class: 'button', onclick: () => restartGameToPlacement() }, 'Restart (Screen 2)'),
        el('button', { class: 'button secondary', onclick: () => window.close() }, 'Exit')
      ])
    ]);
  }

  function renderBattleOverlay() {
    const userWon = STATE.battle.winner === 'user';
    const title = userWon ? 'Congratulations!' : 'Sorry, but your AI opponent has won!';
    const msg = userWon
      ? `You won by sinking all the opponent's vehicles in ${formatTime(STATE.battle.elapsed)}.`
      : 'Better luck next time!';
    return el('div', { class: 'overlay' }, [
      el('div', { class: 'modal' }, [
        el('div', { class: 'title' }, title),
        el('div', {}, msg),
        el('div', { class: 'result-actions' }, [
          el('button', { class: 'button', onclick: () => restartGameToPlacement() }, 'Restart (Screen 2)'),
          el('button', { class: 'button secondary', onclick: () => window.close() }, 'Exit')
        ])
      ])
    ]);
  }

  function restartGameToPlacement() {
    // Clear all state and return to placement
    STATE.battle && STATE.battle.timer && clearInterval(STATE.battle.timer);
    STATE.battle = null;
    STATE.ai = { board: null, guesses: null };
    // Reset player placements and board to allow fresh placement
    const n = STATE.config.size;
    STATE.player.board = Array.from({ length: n }, () => Array(n).fill('.'));
    STATE.player.placements = [];
    STATE.player.guesses = null;
    setScreen('placement');
  }

  function ensurePlayerGuesses() {
    if (!STATE.player.guesses) STATE.player.guesses = new Set();
  }
  function ensureAIGuesses() {
    if (!STATE.ai) STATE.ai = {};
    if (!STATE.ai.guesses) STATE.ai.guesses = new Set();
    if (!STATE.ai.targets) STATE.ai.targets = [];
  }

  function aiTakeTurn() {
    ensureAIGuesses();
    const coords = allCoords();
    // Prefer queued targets near previous hits
    let choice = null;
    while (STATE.ai.targets && STATE.ai.targets.length) {
      const cand = STATE.ai.targets.shift();
      if (!STATE.ai.guesses.has(cand)) { choice = cand; break; }
    }
    if (!choice) {
      // fallback to random unguessed
      const remaining = coords.filter(c => !STATE.ai.guesses.has(c));
      if (remaining.length === 0) return;
      choice = remaining[Math.floor(Math.random() * remaining.length)];
    }
    STATE.ai.guesses.add(choice);
    // Determine hit/miss against player board
    const { r, c } = coordToRC(choice);
    const hit = STATE.player.board && STATE.player.board[r] && STATE.player.board[r][c] && STATE.player.board[r][c] !== '.';
    // If hit, enqueue orthogonal neighbors to target queue
    if (hit) {
      const neighbors = [];
      if (r > 0) neighbors.push(rcToCoord(r - 1, c));
      if (r < STATE.config.size - 1) neighbors.push(rcToCoord(r + 1, c));
      if (c > 0) neighbors.push(rcToCoord(r, c - 1));
      if (c < STATE.config.size - 1) neighbors.push(rcToCoord(r, c + 1));
      for (const nb of neighbors) {
        if (!STATE.ai.guesses.has(nb)) STATE.ai.targets.push(nb);
      }
    }
    return { coord: choice, hit };
  }

  function allCoords() {
    const labels = 'ABCDEFGHIJ'.split('');
    const out = [];
    for (let r = 1; r <= 10; r++) for (let c = 0; c < 10; c++) out.push(labels[c] + String(r));
    return out;
  }

  function isAllSunk(board, guesses) {
    const labels = 'ABCDEFGHIJ'.split('');
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 10; c++) {
        if (board[r][c] && board[r][c] !== '.') {
          const coord = labels[c] + String(r + 1);
          if (!guesses.has(coord)) return false;
        }
      }
    }
    return true;
  }

  function startBattleTimer() {
    if (STATE.battle.over) return;
    if (STATE.battle.timer) return;
    STATE.battle.startTs = Date.now();
    STATE.battle.elapsed = 0;
    STATE.battle.timer = setInterval(() => {
      // Only tick on battle screen
      if (STATE.screen !== 'battle') { clearInterval(STATE.battle.timer); STATE.battle.timer = null; return; }
      if (STATE.battle.over) { clearInterval(STATE.battle.timer); STATE.battle.timer = null; return; }
      STATE.battle.elapsed = Math.floor((Date.now() - STATE.battle.startTs) / 1000);
      render();
    }, 1000);
  }

  function endBattle(winner) {
    STATE.battle.winner = winner;
    STATE.battle.over = true;
    if (STATE.battle.timer) { clearInterval(STATE.battle.timer); STATE.battle.timer = null; }
    // Play jingle
    try {
      if (winner === 'user') playHappyJingle(); else playSadJingle();
    } catch (_) {}
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) {}
    render();
  }

  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  // --- Audio (Web Audio) ---
  let AUDIO = { ctx: null };
  function getAudioCtx() {
    if (!AUDIO.ctx) AUDIO.ctx = new (window.AudioContext || window.webkitAudioContext)();
    // Attempt to resume in case of suspended state due to autoplay policy
    if (AUDIO.ctx.state === 'suspended') { AUDIO.ctx.resume().catch(() => {}); }
    return AUDIO.ctx;
  }
  // Simple tone helper
  function tone(freq, dur, when = 0, type = 'sine', gain = 0.08) {
    const ctx = getAudioCtx();
    const t0 = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }
  function playHappyJingle() {
    // Upward triad arpeggio + resolve, short and pleasant
    // C major: C5(523), E5(659), G5(784), C6(1046)
    const step = 0.13;
    tone(523.25, 0.12, 0.00, 'triangle', 0.08);
    tone(659.25, 0.12, step * 1, 'triangle', 0.08);
    tone(783.99, 0.12, step * 2, 'triangle', 0.08);
    tone(1046.50, 0.18, step * 3, 'triangle', 0.09);
  }
  function playSadJingle() {
    // Downward minor motif, slightly lower gain
    // A minor: A4(440), E4(329), C4(261), A3(220)
    const step = 0.16;
    tone(440.00, 0.14, 0.00, 'sine', 0.07);
    tone(329.63, 0.14, step * 1, 'sine', 0.07);
    tone(261.63, 0.14, step * 2, 'sine', 0.07);
    tone(220.00, 0.22, step * 3, 'sine', 0.06);
  }

  function renderOpponentGrid() {
    const n = STATE.config.size;
    const boardWrap = el('div', { class: 'panel' }, [
      el('div', { class: 'screen-title' }, 'Opponent Grid'),
      (() => {
        const wrap = el('div', { class: 'board-wrap' });
        wrap.appendChild(el('div', { class: 'label corner' }, ''));
        const colLabels = 'ABCDEFGHIJ'.split('');
        for (let c = 0; c < n; c++) wrap.appendChild(el('div', { class: 'label' }, colLabels[c]));
        for (let r = 0; r < n; r++) {
          wrap.appendChild(el('div', { class: 'label' }, String(r + 1)));
          for (let c = 0; c < n; c++) {
            const coord = colLabels[c] + String(r + 1);
            const guessed = STATE.player.guesses && STATE.player.guesses.has(coord);
            let cls = 'cell';
            if (guessed) {
              const hit = STATE.ai.board[r][c] && STATE.ai.board[r][c] !== '.';
              cls += hit ? ' hit' : ' miss';
            }
            // Debug reveal: show ships with dashed outline and emoticons
            let content = '';
            if (STATE.battle.reveal && STATE.ai.board[r][c] && STATE.ai.board[r][c] !== '.') {
              cls += ' ai-ship';
              content = el('span', { class: 'cell-icon' }, iconForKey(STATE.ai.board[r][c]));
            }
            const cell = el('div', { class: cls }, content);
            wrap.appendChild(cell);
          }
        }
        return wrap;
      })(),
      renderTurnLog()
    ]);
    return boardWrap;
  }

  function coordToRC(v) {
    const m = v.match(/^([A-J])(10|[1-9])$/);
    const col = m[1].charCodeAt(0) - 65; // A->0
    const row = parseInt(m[2], 10) - 1;  // 1->0
    return { r: row, c: col };
  }

  function rcToCoord(r, c) {
    const col = String.fromCharCode(65 + c);
    return col + String(r + 1);
  }

  function ensureAIBoard() {
    if (STATE.ai.board) return;
    const n = STATE.config.size;
    STATE.ai.board = Array.from({ length: n }, () => Array(n).fill('.'));
    const fleet = defaultFleet();
    // Place AI ships randomly with rules
    for (const ship of fleet) {
      let placed = false; let guard = 0;
      while (!placed && guard++ < 1000) {
        const horiz = Math.random() < 0.5;
        const r = Math.floor(Math.random() * n);
        const c = Math.floor(Math.random() * n);
        if (canPlace(STATE.ai.board, r, c, ship.size, horiz)) {
          placeShip(STATE.ai.board, r, c, ship.size, horiz, ship.key);
          placed = true;
        }
      }
    }
  }

  function renderResult() {
    const root = el('div', { class: 'container' }, [
      el('div', { class: 'screen-title' }, 'Results'),
      el('p', { class: 'small' }, 'Results screen TBD.')
    ]);
    app.appendChild(root);
  }

  // DOM helper
  function el(tag, props, children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (k === 'class') node.className = v;
        else if (k === 'style') Object.assign(node.style, v);
        else if (k === 'dataset') Object.assign(node.dataset, v);
        else if (k.startsWith('on') && typeof v === 'function') node[k] = v;
        else if (typeof v === 'boolean') { if (v) node.setAttribute(k, ''); }
        else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v);
      }
    }
    if (children !== undefined) {
      const arr = Array.isArray(children) ? children : [children];
      for (const ch of arr) node.appendChild(typeof ch === 'string' ? document.createTextNode(ch) : ch);
    }
    return node;
  }

  // Initial render
  render();
})();
