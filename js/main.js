/**
 * ChessPulse — Main Application Controller
 * Wires Chessground (with interactive legal moves & live feedback),
 * local Stockfish 19 Worker Pool, Importer, Threat Overlay, Charts,
 * Move List, Keyboard Navigation, and Responsive Tabs.
 */

import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1/+esm';
import { Chessground } from 'https://cdn.jsdelivr.net/npm/chessground@9.2.1/+esm';
import { StockfishPool, formatEvalScore } from './stockfish-pool.js';
import {
  parseGamePgn,
  classifyMove,
  computeGameSummary,
  formatClock,
  uciLineToSan,
} from './analysis.js';
import {
  fetchChessComGames,
  fetchLichessGames,
  SAMPLE_PGN,
} from './importer.js';
import {
  analyzePositionThreats,
  buildThreatAutoShapes,
  squareToBoardPercent,
} from './threats.js';
import { AnalysisCharts } from './charts.js';

const DEFAULT_BOARD_CONFIG = {
  airDrag: 35, // 0..100% (subtle top-held air drag pendulum)
  pickupLift: 1.08, // 1.00..1.22 scale when lifted
  slideSpeed: 220, // 0..350ms piece animation duration
  hoverHalo: true,
  moveFlash: true,
  theme: 'green', // green | walnut | slate
};

function loadBoardConfig() {
  try {
    const raw = localStorage.getItem('chesspulse_board_cfg');
    if (!raw) return { ...DEFAULT_BOARD_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      airDrag: Number.isFinite(parsed.airDrag) ? Math.max(0, Math.min(100, parsed.airDrag)) : DEFAULT_BOARD_CONFIG.airDrag,
      pickupLift: Number.isFinite(parsed.pickupLift) ? Math.max(1, Math.min(1.22, parsed.pickupLift)) : DEFAULT_BOARD_CONFIG.pickupLift,
      slideSpeed: Number.isFinite(parsed.slideSpeed) ? Math.max(0, Math.min(350, parsed.slideSpeed)) : DEFAULT_BOARD_CONFIG.slideSpeed,
      hoverHalo: typeof parsed.hoverHalo === 'boolean' ? parsed.hoverHalo : DEFAULT_BOARD_CONFIG.hoverHalo,
      moveFlash: typeof parsed.moveFlash === 'boolean' ? parsed.moveFlash : DEFAULT_BOARD_CONFIG.moveFlash,
      theme: ['green', 'walnut', 'slate'].includes(parsed.theme) ? parsed.theme : DEFAULT_BOARD_CONFIG.theme,
    };
  } catch {
    return { ...DEFAULT_BOARD_CONFIG };
  }
}

function saveBoardConfig(cfg) {
  try {
    localStorage.setItem('chesspulse_board_cfg', JSON.stringify(cfg));
  } catch {
    // ignore storage quota / private mode
  }
}

// Application State
const state = {
  game: null,
  currentPly: 0,
  orientation: 'white',
  fastReview: false, // false = depth 16, true = depth 12
  showBestMove: false,
  showThreats: false,
  platform: 'chesscom', // chesscom | lichess | pgn
  activeMobileTab: 'review',
  autoplayTimer: null,
  threatCache: new Map(), // key ("ply:N" or FEN) -> { orig, dest, reason }
  threatLookupSeq: 0,
  liveAnalysisSeq: 0,
  lastFlashedKey: null,
  engineReady: false,
  pendingAutoReview: false,
  boardConfig: loadBoardConfig(),
  // Interactive board exploration variation (when user plays a move off the main game line)
  // { branchPly: number, index: number, nodes: Array<{ fen, turn, move, eval, isTerminal }> }
  variation: null,
};

// DOM References
const dom = {
  engineStatus: document.getElementById('engine-status'),
  engineStatusText: document.getElementById('engine-status-text'),
  toggleFastReview: document.getElementById('toggle-fast-review'),
  btnToggleImporter: document.getElementById('btn-toggle-importer'),
  btnCloseImporter: document.getElementById('btn-close-importer'),
  importerPanel: document.getElementById('importer-panel'),

  toggleBestMove: document.getElementById('toggle-best-move'),
  toggleThreats: document.getElementById('toggle-threats'),
  threatLegend: document.getElementById('threat-legend'),
  threatDetailText: document.getElementById('threat-detail-text'),
  moveCallout: document.getElementById('move-callout'),
  btnFlip: document.getElementById('btn-flip'),
  btnBoardConfig: document.getElementById('btn-board-config'),
  boardConfigMenu: document.getElementById('board-config-menu'),
  btnConfigReset: document.getElementById('btn-config-reset'),
  cfgAirDrag: document.getElementById('cfg-air-drag'),
  cfgAirDragVal: document.getElementById('cfg-air-drag-val'),
  cfgPickupLift: document.getElementById('cfg-pickup-lift'),
  cfgPickupLiftVal: document.getElementById('cfg-pickup-lift-val'),
  cfgSlideSpeed: document.getElementById('cfg-slide-speed'),
  cfgSlideSpeedVal: document.getElementById('cfg-slide-speed-val'),
  cfgHoverHalo: document.getElementById('cfg-hover-halo'),
  cfgMoveFlash: document.getElementById('cfg-move-flash'),
  themePills: document.querySelectorAll('#cfg-board-theme .theme-pill'),

  swatchTop: document.getElementById('swatch-top'),
  nameTop: document.getElementById('name-top'),
  eloTop: document.getElementById('elo-top'),
  clockTop: document.getElementById('clock-top'),
  swatchBottom: document.getElementById('swatch-bottom'),
  nameBottom: document.getElementById('name-bottom'),
  eloBottom: document.getElementById('elo-bottom'),
  clockBottom: document.getElementById('clock-bottom'),

  evalBar: document.getElementById('eval-bar'),
  evalBarFill: document.getElementById('eval-bar-fill'),
  evalLabelTop: document.getElementById('eval-label-top'),
  evalLabelBottom: document.getElementById('eval-label-bottom'),
  boardContainer: document.getElementById('board-container'),
  boardEl: document.getElementById('board'),
  boardFlashLayer: document.getElementById('board-flash-layer'),
  boardHoverSquare: document.getElementById('board-hover-square'),
  boardOverlay: document.getElementById('board-overlay'),
  promotionPicker: document.getElementById('promotion-picker'),

  btnFirst: document.getElementById('btn-first'),
  btnPrev: document.getElementById('btn-prev'),
  btnPlay: document.getElementById('btn-play'),
  btnNext: document.getElementById('btn-next'),
  btnLast: document.getElementById('btn-last'),
  btnExitVariation: document.getElementById('btn-exit-variation'),
  plyCounter: document.getElementById('ply-counter'),

  reviewProgressText: document.getElementById('review-progress-text'),
  reviewDepthBadge: document.getElementById('review-depth-badge'),
  reviewProgressFill: document.getElementById('review-progress-fill'),
  pvDepth: document.getElementById('pv-depth'),
  pvLines: document.getElementById('pv-lines'),

  platformBtns: document.querySelectorAll('.platform-btn'),
  usernameForm: document.getElementById('username-form'),
  usernameInput: document.getElementById('username-input'),
  btnFetchGames: document.getElementById('btn-fetch-games'),
  pgnForm: document.getElementById('pgn-form'),
  pgnInput: document.getElementById('pgn-input'),
  btnLoadSample: document.getElementById('btn-load-sample'),
  importStatus: document.getElementById('import-status'),
  importedGamesList: document.getElementById('imported-games-list'),

  gameMetaPill: document.getElementById('game-meta-pill'),
  sumWhiteName: document.getElementById('sum-white-name'),
  sumWhiteElo: document.getElementById('sum-white-elo'),
  sumWhiteAcc: document.getElementById('sum-white-acc'),
  sumWhitePerf: document.getElementById('sum-white-perf'),
  sumWhiteBadges: document.getElementById('sum-white-badges'),
  sumBlackName: document.getElementById('sum-black-name'),
  sumBlackElo: document.getElementById('sum-black-elo'),
  sumBlackAcc: document.getElementById('sum-black-acc'),
  sumBlackPerf: document.getElementById('sum-black-perf'),
  sumBlackBadges: document.getElementById('sum-black-badges'),

  phaseGrid: document.getElementById('phase-grid'),
  evalChart: document.getElementById('eval-chart'),
  timeChart: document.getElementById('time-chart'),
  panicSummaryInline: document.getElementById('panic-summary-inline'),
  moveList: document.getElementById('move-list'),

  mobileTabs: document.querySelectorAll('.mobile-tab'),
  tabGroups: document.querySelectorAll('[data-tab-group]'),
};

/**
 * Compute Chessground legal destination map for a FEN.
 */
function computeLegalDests(fen) {
  const dests = new Map();
  try {
    const chess = new Chess(fen);
    if (chess.isGameOver()) return dests;
    const legalMoves = chess.moves({ verbose: true });
    for (const m of legalMoves) {
      if (!dests.has(m.from)) dests.set(m.from, []);
      const list = dests.get(m.from);
      if (!list.includes(m.to)) list.push(m.to);
    }
  } catch {
    // ignore invalid FEN
  }
  return dests;
}

/**
 * Compute terminal evaluation object if a chess.js position is checkmate or draw.
 */
function computeTerminalEval(chess, moverColor) {
  if (chess.isCheckmate()) {
    const winnerIsWhite = moverColor === 'w';
    return {
      scoreWhite: { type: 'mate', value: winnerIsWhite ? 1 : -1 },
      winPctWhite: winnerIsWhite ? 100 : 0,
      bestMove: null,
      lines: [],
      depth: 0,
      isTerminal: true,
    };
  }
  if (chess.isStalemate() || chess.isInsufficientMaterial() || chess.isThreefoldRepetition()) {
    return {
      scoreWhite: { type: 'cp', value: 0 },
      winPctWhite: 50,
      bestMove: null,
      lines: [],
      depth: 0,
      isTerminal: true,
    };
  }
  return null;
}

// Initialize Chessground with interactive move support
const ground = Chessground(dom.boardEl, {
  orientation: 'white',
  viewOnly: false,
  movable: {
    free: false,
    color: 'both',
    showDests: true,
    events: {
      after: (orig, dest) => onBoardPieceMoved(orig, dest),
    },
  },
  highlight: {
    lastMove: true,
    check: true,
  },
  animation: {
    enabled: state.boardConfig.slideSpeed > 0,
    duration: state.boardConfig.slideSpeed,
  },
  draggable: {
    enabled: true,
    distance: 2,
    autoDistance: true,
    showGhost: true,
  },
  drawable: {
    enabled: true,
    visible: true,
    brushes: {
      bestMove: { key: 'bestMove', color: '#22c55e', opacity: 0.88, lineWidth: 10 },
      threat: { key: 'threat', color: '#f43f5e', opacity: 0.92, lineWidth: 9 },
      green: { key: 'green', color: '#22c55e', opacity: 0.85, lineWidth: 10 },
      red: { key: 'red', color: '#ef4444', opacity: 0.85, lineWidth: 10 },
      blue: { key: 'blue', color: '#38bdf8', opacity: 0.85, lineWidth: 10 },
      yellow: { key: 'yellow', color: '#f59e0b', opacity: 0.85, lineWidth: 10 },
    },
  },
});

// Initialize Interactive Charts
const charts = new AnalysisCharts({
  evalContainer: dom.evalChart,
  timeContainer: dom.timeChart,
  onSelectPly: (ply) => jumpToPly(ply),
});

// Initialize Local Stockfish 19 Worker Pool
const stockfishPool = new StockfishPool((status) => {
  if (status.allFailed) {
    dom.engineStatus.className = 'engine-badge error';
    dom.engineStatusText.textContent = 'Engine Load Failed';
    return;
  }

  if (status.isReady) {
    dom.engineStatus.className = 'engine-badge ready';
    dom.engineStatusText.textContent = `Stockfish 19 Ready (${status.readyCount}/${status.totalCount})`;
    if (!state.engineReady) {
      state.engineReady = true;
      if (state.pendingAutoReview && state.game) {
        state.pendingAutoReview = false;
        startFullReview();
      }
      if (state.variation) {
        triggerLiveVariationAnalysis();
      }
    }
  } else {
    dom.engineStatus.className = 'engine-badge loading';
    dom.engineStatusText.textContent = 'Loading Engine...';
  }
});

// Throttled UI refresh while positions stream back from parallel workers
let renderScheduled = false;
function scheduleLiveMetricsRender() {
  if (renderScheduled) return;
  renderScheduled = true;
  requestAnimationFrame(() => {
    renderScheduled = false;
    updateProgressUI();
    renderSummaryAndPhases();
    charts.render(state.game, state.currentPly);
    renderMoveList();
    // Only refresh board UI if user isn't currently exploring a separate variation
    if (!state.variation) {
      renderCurrentPositionUI({ skipThreatLookup: true });
    }
  });
}

function getReviewDepth() {
  return state.fastReview ? 12 : 16;
}

function getActiveViewState() {
  if (state.variation && state.variation.index > 0) {
    const node = state.variation.nodes[state.variation.index];
    const prevNode = state.variation.nodes[state.variation.index - 1];
    return {
      isVariation: true,
      fen: node.fen,
      turn: node.turn,
      evalObj: node.eval,
      lastMove: node.move,
      prevEvalObj: prevNode?.eval || null,
      cacheKey: `var:${node.fen}`,
    };
  }

  if (state.game) {
    const pos = state.game.positions[state.currentPly];
    const lastMove = state.currentPly > 0 ? state.game.moves[state.currentPly - 1] : null;
    const prevPos = state.currentPly > 0 ? state.game.positions[state.currentPly - 1] : null;
    return {
      isVariation: false,
      fen: pos.fen,
      turn: pos.turn,
      evalObj: pos.eval,
      lastMove,
      prevEvalObj: prevPos?.eval || null,
      cacheKey: `ply:${state.currentPly}`,
    };
  }

  const startFen = new Chess().fen();
  return {
    isVariation: false,
    fen: startFen,
    turn: 'w',
    evalObj: null,
    lastMove: null,
    prevEvalObj: null,
    cacheKey: 'start',
  };
}

/**
 * Interactive Move Handler: Triggered when the user drags or clicks a piece move on the board.
 */
function onBoardPieceMoved(orig, dest) {
  stopAutoplay();
  hidePromotionPicker();

  const view = getActiveViewState();
  const chess = new Chess(view.fen);
  const matchingMoves = chess.moves({ verbose: true }).filter((m) => m.from === orig && m.to === dest);

  if (matchingMoves.length === 0) {
    renderCurrentPositionUI({ skipThreatLookup: true });
    return;
  }

  // If move is a pawn promotion, show inline piece picker before applying
  if (matchingMoves.some((m) => m.promotion)) {
    showPromotionPicker(chess.turn(), (promoPiece) => {
      applyInteractiveBoardMove(orig, dest, promoPiece);
    }, () => {
      renderCurrentPositionUI({ skipThreatLookup: true });
    });
    return;
  }

  applyInteractiveBoardMove(orig, dest, undefined);
}

function showPromotionPicker(color, onChoose, onCancel) {
  const pieces =
    color === 'w'
      ? [
          { code: 'q', glyph: '♕', name: 'Queen' },
          { code: 'r', glyph: '♖', name: 'Rook' },
          { code: 'b', glyph: '♗', name: 'Bishop' },
          { code: 'n', glyph: '♘', name: 'Knight' },
        ]
      : [
          { code: 'q', glyph: '♛', name: 'Queen' },
          { code: 'r', glyph: '♜', name: 'Rook' },
          { code: 'b', glyph: '♝', name: 'Bishop' },
          { code: 'n', glyph: '♞', name: 'Knight' },
        ];

  dom.promotionPicker.innerHTML = `
    <div class="promotion-dialog">
      <div class="promotion-title">Promote Pawn</div>
      <div class="promotion-choices">
        ${pieces
          .map(
            (p) =>
              `<button type="button" class="promo-btn" data-promo="${p.code}" title="${p.name}">${p.glyph}</button>`
          )
          .join('')}
      </div>
    </div>
  `;
  dom.promotionPicker.classList.remove('hidden');

  dom.promotionPicker.querySelectorAll('.promo-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const piece = btn.dataset.promo;
      hidePromotionPicker();
      onChoose(piece);
    });
  });

  dom.promotionPicker.onclick = (e) => {
    if (e.target === dom.promotionPicker) {
      hidePromotionPicker();
      onCancel();
    }
  };
}

function hidePromotionPicker() {
  dom.promotionPicker.classList.add('hidden');
  dom.promotionPicker.innerHTML = '';
  dom.promotionPicker.onclick = null;
}

function applyInteractiveBoardMove(orig, dest, promotion) {
  const uciPlayed = `${orig}${dest}${promotion || ''}`;

  // Case 1: Not currently in a variation, and the move matches the next main-line move of the loaded game!
  if (!state.variation && state.game && state.currentPly < state.game.moves.length) {
    const nextMainMove = state.game.moves[state.currentPly];
    if (nextMainMove && nextMainMove.uci === uciPlayed) {
      jumpToPly(state.currentPly + 1);
      return;
    }
  }

  // Case 2: Start or extend a live exploration variation
  let variation = state.variation;
  if (!variation) {
    const basePos = state.game
      ? state.game.positions[state.currentPly]
      : { fen: new Chess().fen(), turn: 'w', eval: null };

    variation = {
      branchPly: state.currentPly,
      index: 0,
      nodes: [
        {
          fen: basePos.fen,
          turn: basePos.turn,
          move: null,
          eval: basePos.eval || null,
          isTerminal: Boolean(basePos.eval?.isTerminal),
        },
      ],
    };
    state.variation = variation;
  }

  // If user stepped back inside the variation and plays a new move, truncate future variation branch
  if (variation.index < variation.nodes.length - 1) {
    variation.nodes = variation.nodes.slice(0, variation.index + 1);
  }

  const prevNode = variation.nodes[variation.index];
  const chess = new Chess(prevNode.fen);
  const applied = chess.move({ from: orig, to: dest, promotion });
  if (!applied) {
    renderCurrentPositionUI({ skipThreatLookup: true });
    return;
  }

  const fenAfter = chess.fen();
  const plyNum = variation.branchPly + variation.index + 1;
  const fullMove = Math.ceil(plyNum / 2);

  // Estimate material delta for Brilliant (!!) sacrifice detection
  const countMat = (fenStr) => {
    const c = new Chess(fenStr);
    const vals = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
    let w = 0;
    let b = 0;
    for (const row of c.board()) {
      for (const sq of row) {
        if (!sq) continue;
        if (sq.color === 'w') w += vals[sq.type] || 0;
        else b += vals[sq.type] || 0;
      }
    }
    return { w, b };
  };
  const mBefore = countMat(prevNode.fen);
  const mAfter = countMat(fenAfter);
  const materialDeltaForMover =
    applied.color === 'w'
      ? mAfter.w - mAfter.b - (mBefore.w - mBefore.b)
      : mAfter.b - mAfter.w - (mBefore.b - mBefore.w);

  const terminalEval = computeTerminalEval(chess, applied.color);

  const varMove = {
    ply: plyNum,
    fullMove,
    color: applied.color,
    san: applied.san,
    uci: uciPlayed,
    from: applied.from,
    to: applied.to,
    piece: applied.piece,
    captured: applied.captured || null,
    promotion: applied.promotion || null,
    isCheck: applied.san.includes('+') || applied.san.includes('#'),
    isCheckmate: applied.san.includes('#'),
    fenBefore: prevNode.fen,
    fenAfter,
    clockSec: null,
    timeSpent: null,
    materialDeltaForMover,
    evalBefore: prevNode.eval || null,
    evalAfter: terminalEval || null,
    winPctLoss: null,
    accuracy: null,
    classification: null,
    panicTag: null,
    bestMoveBefore: prevNode.eval?.bestMove || null,
  };

  if (prevNode.eval && terminalEval) {
    classifyMove(varMove, prevNode.eval, terminalEval);
  }

  const nextNode = {
    fen: fenAfter,
    turn: chess.turn(),
    move: varMove,
    eval: terminalEval || null,
    isTerminal: Boolean(terminalEval),
  };

  variation.nodes.push(nextNode);
  variation.index = variation.nodes.length - 1;

  renderCurrentPositionUI({ skipThreatLookup: false });
  triggerLiveVariationAnalysis();
}

/**
 * Run real-time streaming Stockfish analysis on the current variation position
 * (and on its parent position first if parent eval wasn't computed yet).
 */
async function triggerLiveVariationAnalysis() {
  if (!state.variation || state.variation.index === 0 || !state.engineReady) return;

  const seq = ++state.liveAnalysisSeq;
  const variation = state.variation;
  const idx = variation.index;
  const currNode = variation.nodes[idx];
  const prevNode = variation.nodes[idx - 1];

  // If parent position has no eval yet (e.g. user moved before background review reached that ply),
  // compute a fast depth-12 baseline for parent so move classification is accurate!
  if (prevNode && !prevNode.eval && !prevNode.isTerminal) {
    try {
      const parentRes = await stockfishPool.analyzeLive(prevNode.fen, {
        maxDepth: 12,
        multiPV: 3,
      });
      if (seq !== state.liveAnalysisSeq || state.variation !== variation) return;
      prevNode.eval = parentRes;
      if (currNode.move && currNode.eval) {
        classifyMove(currNode.move, prevNode.eval, currNode.eval);
        renderCurrentPositionUI({ skipThreatLookup: true });
      }
    } catch {
      return;
    }
  }

  if (currNode.isTerminal) {
    if (prevNode?.eval && currNode.move) {
      classifyMove(currNode.move, prevNode.eval, currNode.eval);
    }
    renderCurrentPositionUI({ skipThreatLookup: true });
    return;
  }

  let lastUiUpdate = 0;
  const applyLiveResult = (res, isFinal = false) => {
    if (seq !== state.liveAnalysisSeq || state.variation !== variation || variation.index !== idx) {
      return;
    }
    currNode.eval = res;
    if (prevNode?.eval && currNode.move) {
      classifyMove(currNode.move, prevNode.eval, res);
    }
    const now = performance.now();
    if (isFinal || now - lastUiUpdate > 90) {
      lastUiUpdate = now;
      renderCurrentPositionUI({ skipThreatLookup: !isFinal });
    }
  };

  try {
    const finalRes = await stockfishPool.analyzeLive(currNode.fen, {
      maxDepth: state.fastReview ? 14 : 18,
      multiPV: 3,
      onUpdate: (snapshot) => applyLiveResult(snapshot, false),
    });
    applyLiveResult(finalRes, true);
  } catch {
    // Aborted because user played another move or exited variation
  }
}

function exitVariation({ targetPly = null } = {}) {
  if (!state.variation) return;
  stockfishPool.cancelLive();
  state.liveAnalysisSeq += 1;
  const restorePly = targetPly !== null ? targetPly : state.variation.branchPly;
  state.variation = null;
  hidePromotionPicker();
  jumpToPly(restorePly);
}

/**
 * Load a PGN string into the analyzer and kick off full Stockfish review.
 */
function loadPgnGame(pgn, { collapseImporterOnDesktop = false } = {}) {
  stopAutoplay();
  stockfishPool.cancelLive();
  stockfishPool.cancelReview();
  state.variation = null;
  state.threatCache.clear();
  hidePromotionPicker();

  let parsed;
  try {
    parsed = parseGamePgn(pgn);
  } catch (err) {
    showImportStatus(err.message || 'Could not parse PGN.', true);
    return false;
  }

  state.game = parsed;
  state.currentPly = 0;

  if (collapseImporterOnDesktop && window.innerWidth > 1024) {
    dom.importerPanel.classList.add('hidden');
  }
  if (window.innerWidth <= 1024) {
    setMobileTab('review');
  }

  updatePlayerHeaders();
  updateProgressUI();
  renderSummaryAndPhases();
  renderMoveList();
  charts.render(state.game, state.currentPly);
  jumpToPly(0);

  if (state.engineReady) {
    startFullReview();
  } else {
    state.pendingAutoReview = true;
    startFullReview();
  }

  return true;
}

function startFullReview() {
  if (!state.game) return;
  const game = state.game;
  const depth = getReviewDepth();

  for (const pos of game.positions) pos.eval = null;
  for (const m of game.moves) {
    m.evalBefore = null;
    m.evalAfter = null;
    m.winPctLoss = null;
    m.accuracy = null;
    m.classification = null;
    m.panicTag = null;
    m.bestMoveBefore = null;
  }
  state.threatCache.clear();

  dom.reviewDepthBadge.textContent = `Depth ${depth} · MultiPV 3`;
  updateProgressUI();
  renderMoveList();
  charts.render(game, state.currentPly);

  stockfishPool.analyzeGame(game.positions, {
    depth,
    onPositionEvaluated: (result) => {
      if (state.game !== game) return;
      const pos = game.positions[result.ply];
      if (!pos) return;
      pos.eval = result;

      if (result.ply > 0) {
        const move = game.moves[result.ply - 1];
        const prevEval = game.positions[result.ply - 1]?.eval;
        if (move && prevEval) {
          classifyMove(move, prevEval, result);
        }
      }

      if (result.ply < game.moves.length) {
        const nextMove = game.moves[result.ply];
        const nextEval = game.positions[result.ply + 1]?.eval;
        if (nextMove && nextEval) {
          classifyMove(nextMove, result, nextEval);
        }
      }

      scheduleLiveMetricsRender();
    },
  });
}

function updateProgressUI() {
  if (!state.game) {
    dom.reviewProgressText.textContent = 'Reviewed 0 / 0 moves';
    dom.reviewProgressFill.style.width = '0%';
    return;
  }
  const totalMoves = state.game.moves.length;
  const reviewedMoves = state.game.moves.filter((m) => m.classification !== null).length;
  const pct = totalMoves > 0 ? Math.round((reviewedMoves / totalMoves) * 100) : 0;

  dom.reviewProgressText.textContent =
    reviewedMoves === totalMoves && totalMoves > 0
      ? `Reviewed ${reviewedMoves} / ${totalMoves} moves · Complete`
      : `Reviewed ${reviewedMoves} / ${totalMoves} moves`;
  dom.reviewProgressFill.style.width = `${pct}%`;
  dom.reviewDepthBadge.textContent = `Depth ${getReviewDepth()} · MultiPV 3`;
}

function updatePlayerHeaders() {
  if (!state.game) return;
  const { meta } = state.game;
  const whiteTop = state.orientation === 'black';

  dom.swatchTop.className = `color-swatch ${whiteTop ? 'white' : 'black'}`;
  dom.nameTop.textContent = whiteTop ? meta.white : meta.black;
  dom.eloTop.textContent = whiteTop
    ? `${meta.whiteElo}${meta.whiteRated ? '' : ' (Unrated)'}`
    : `${meta.blackElo}${meta.blackRated ? '' : ' (Unrated)'}`;

  dom.swatchBottom.className = `color-swatch ${whiteTop ? 'black' : 'white'}`;
  dom.nameBottom.textContent = whiteTop ? meta.black : meta.white;
  dom.eloBottom.textContent = whiteTop
    ? `${meta.blackElo}${meta.blackRated ? '' : ' (Unrated)'}`
    : `${meta.whiteElo}${meta.whiteRated ? '' : ' (Unrated)'}`;

  dom.sumWhiteName.textContent = meta.white;
  dom.sumWhiteElo.textContent = meta.whiteRated ? `Elo ${meta.whiteElo}` : '1500 (Unrated)';
  dom.sumBlackName.textContent = meta.black;
  dom.sumBlackElo.textContent = meta.blackRated ? `Elo ${meta.blackElo}` : '1500 (Unrated)';

  const metaBits = [];
  if (meta.opening) metaBits.push(meta.opening);
  if (meta.timeControl.label && meta.timeControl.label !== 'Unknown') {
    metaBits.push(meta.timeControl.label);
  }
  if (meta.result && meta.result !== '*') metaBits.push(meta.result);
  dom.gameMetaPill.textContent = metaBits.join(' · ') || 'Match Loaded';
}

function getLatestClockAtPly(color, ply) {
  if (!state.game || !state.game.meta.hasClocks) return null;
  for (let p = ply; p >= 1; p--) {
    const m = state.game.moves[p - 1];
    if (m.color === color && m.clockSec !== null) {
      return m.clockSec;
    }
  }
  return state.game.meta.timeControl.base;
}

function updateClocksAtPly(ply) {
  const whiteTop = state.orientation === 'black';
  const wClk = getLatestClockAtPly('w', ply);
  const bClk = getLatestClockAtPly('b', ply);

  const topSec = whiteTop ? wClk : bClk;
  const botSec = whiteTop ? bClk : wClk;

  dom.clockTop.textContent = topSec !== null ? formatClock(topSec) : '--:--';
  dom.clockBottom.textContent = botSec !== null ? formatClock(botSec) : '--:--';

  dom.clockTop.classList.toggle('low-time', topSec !== null && topSec < 15);
  dom.clockBottom.classList.toggle('low-time', botSec !== null && botSec < 15);
}

function jumpToPly(ply) {
  if (!state.game) return;
  if (state.variation) {
    stockfishPool.cancelLive();
    state.liveAnalysisSeq += 1;
    state.variation = null;
  }
  hidePromotionPicker();

  const clamped = Math.max(0, Math.min(state.game.moves.length, ply));
  state.currentPly = clamped;

  renderCurrentPositionUI({ skipThreatLookup: false });
  charts.updateCurrentPly(clamped);
  highlightActiveMoveInList(clamped);
}

function stepBackward() {
  stopAutoplay();
  if (state.variation) {
    if (state.variation.index > 1) {
      state.variation.index -= 1;
      stockfishPool.cancelLive();
      renderCurrentPositionUI({ skipThreatLookup: false });
      triggerLiveVariationAnalysis();
    } else {
      exitVariation();
    }
    return;
  }
  jumpToPly(state.currentPly - 1);
}

function stepForward() {
  stopAutoplay();
  if (state.variation) {
    if (state.variation.index < state.variation.nodes.length - 1) {
      state.variation.index += 1;
      stockfishPool.cancelLive();
      renderCurrentPositionUI({ skipThreatLookup: false });
      triggerLiveVariationAnalysis();
    }
    return;
  }
  jumpToPly(state.currentPly + 1);
}

function renderCurrentPositionUI({ skipThreatLookup = false } = {}) {
  const view = getActiveViewState();
  const { isVariation, fen, turn, evalObj, lastMove, prevEvalObj, cacheKey } = view;
  const bestMoveUci = evalObj?.bestMove || null;

  // Toggle variation button
  dom.btnExitVariation.classList.toggle('hidden', !isVariation);
  dom.moveCallout.classList.toggle('exploring', isVariation);

  // Update Eval Bar
  const winPctWhite = evalObj ? evalObj.winPctWhite : 50;
  const scoreLabel = evalObj ? formatEvalScore(evalObj.scoreWhite) : '0.0';
  dom.evalBar.classList.toggle('flipped', state.orientation === 'black');
  dom.evalBarFill.style.height = `${Math.max(4, Math.min(96, winPctWhite))}%`;

  const whiteAhead = winPctWhite >= 50;
  if (state.orientation === 'white') {
    dom.evalLabelBottom.textContent = whiteAhead ? scoreLabel : '';
    dom.evalLabelTop.textContent = whiteAhead ? '' : scoreLabel;
  } else {
    dom.evalLabelTop.textContent = whiteAhead ? scoreLabel : '';
    dom.evalLabelBottom.textContent = whiteAhead ? '' : scoreLabel;
  }

  // Update Clocks
  updateClocksAtPly(state.currentPly);

  // Update Ply Counter
  if (isVariation) {
    const varDepth = state.variation.index;
    const totalVar = state.variation.nodes.length - 1;
    dom.plyCounter.textContent = `Explore +${varDepth}/${totalVar} · ${lastMove.san}`;
  } else if (state.game) {
    if (state.currentPly === 0) {
      dom.plyCounter.textContent = `Start (0 / ${state.game.moves.length})`;
    } else {
      dom.plyCounter.textContent = `${lastMove.fullMove}${lastMove.color === 'w' ? '.' : '...'} ${lastMove.san} (${state.currentPly}/${state.game.moves.length})`;
    }
  } else {
    dom.plyCounter.textContent = 'Sandbox';
  }

  // Update Move Callout Banner
  const bestSanForPos =
    state.showBestMove && bestMoveUci
      ? uciLineToSan(fen, [bestMoveUci], 1)
      : '';

  if (!lastMove) {
    const bestBit = bestSanForPos
      ? `<span class="callout-sub" style="color:#86efac">Best ${escapeHtml(bestSanForPos)}</span>`
      : '';
    dom.moveCallout.innerHTML = state.game
      ? `<span class="callout-placeholder">Drag or click a piece to explore</span>${bestBit}`
      : `<span class="callout-placeholder">Drag or click a piece for live feedback</span>${bestBit}`;
  } else if (lastMove.classification) {
    const cls = lastMove.classification;
    const prefix = isVariation
      ? `<span class="callout-badge" style="background:rgba(56,189,248,0.18);color:#7dd3fc">LIVE</span>`
      : '';
    const panicHtml =
      lastMove.panicTag === 'time-trouble'
        ? `<span class="panic-pill time-trouble">Time Trouble</span>`
        : lastMove.panicTag === 'rushed'
        ? `<span class="panic-pill rushed">Rushed</span>`
        : '';

    let extraHint = '';
    if (bestSanForPos) {
      extraHint = `<span class="callout-sub" style="color:#86efac">Best ${escapeHtml(bestSanForPos)}</span>`;
    } else if (isVariation && evalObj) {
      const bestBefore = prevEvalObj?.bestMove;
      const bestSan =
        bestBefore && bestBefore !== lastMove.uci && lastMove.fenBefore
          ? uciLineToSan(lastMove.fenBefore, [bestBefore], 1).replace(/^\d+\.+\s*/, '')
          : '';
      const evalTxt = formatEvalScore(evalObj.scoreWhite);
      extraHint = bestSan
        ? `<span class="callout-sub">${evalTxt} · Best ${escapeHtml(bestSan)}</span>`
        : `<span class="callout-sub">${evalTxt} · d${evalObj.depth}</span>`;
    } else if (evalObj) {
      extraHint = `<span class="callout-sub">${formatEvalScore(evalObj.scoreWhite)}</span>`;
    }

    dom.moveCallout.innerHTML = `
      ${prefix}
      <span class="callout-badge" style="background:${cls.bg};color:${cls.color}">${cls.symbol}</span>
      <strong>${lastMove.fullMove}${lastMove.color === 'w' ? '.' : '...'} ${escapeHtml(lastMove.san)}</strong>
      <span style="color:${cls.color};font-weight:600">${cls.label}</span>
      ${panicHtml}
      ${extraHint}
    `;
  } else {
    const prefix = isVariation
      ? `<span class="callout-badge" style="background:rgba(56,189,248,0.18);color:#7dd3fc">LIVE</span>`
      : '';
    const liveEvalBit = bestSanForPos
      ? `<span class="callout-sub" style="color:#86efac">Best ${escapeHtml(bestSanForPos)}</span>`
      : evalObj
      ? `<span class="callout-sub">${formatEvalScore(evalObj.scoreWhite)} · d${evalObj.depth}</span>`
      : '';
    dom.moveCallout.innerHTML = `
      ${prefix}
      <strong>${lastMove.fullMove}${lastMove.color === 'w' ? '.' : '...'} ${escapeHtml(lastMove.san)}</strong>
      <span class="callout-placeholder">Evaluating live…</span>
      ${liveEvalBit}
    `;
  }

  // Update MultiPV Lines
  renderMultiPvLines({ fen, eval: evalObj, isVariation });

  // Analyze Threats & Hanging Pieces
  const threatAnalysis = analyzePositionThreats(fen);
  const cachedEngineThreat = state.threatCache.get(cacheKey);
  const activeThreatArrow = cachedEngineThreat || threatAnalysis.fallbackThreat;

  // Show best move green arrow whenever Show Best Move OR Show Threats is ON OR during live board exploration
  const showGreenBest = state.showBestMove || state.showThreats || isVariation;
  const autoShapes = buildThreatAutoShapes({
    showThreats: state.showThreats,
    bestMoveUci: showGreenBest ? bestMoveUci : null,
    threatArrow: activeThreatArrow,
  });

  // Compute legal destinations so user can drag or click pieces freely on the board!
  const turnColor = turn === 'w' ? 'white' : 'black';
  const legalDests = computeLegalDests(fen);

  ground.set({
    fen,
    orientation: state.orientation,
    turnColor,
    check: threatAnalysis.inCheck,
    lastMove: lastMove ? [lastMove.from, lastMove.to] : undefined,
    movable: {
      free: false,
      color: legalDests.size > 0 ? turnColor : undefined,
      dests: legalDests,
      showDests: true,
    },
    drawable: {
      autoShapes,
    },
  });

  // Render Hanging Piece Red Rings & Move Classification Square Badge
  renderBoardOverlay({
    hangingSquares: state.showThreats ? threatAnalysis.hangingSquares : [],
    lastMove,
  });

  // Trigger split-second square flash for Great (!) dark blue, Brilliant (!!) teal, or Blunder (??)
  if (state.boardConfig.moveFlash && lastMove && lastMove.classification) {
    const clsKey = lastMove.classification.key;
    if (clsKey === 'great' || clsKey === 'brilliant' || clsKey === 'blunder') {
      const flashKey = `${cacheKey}:${lastMove.to}:${clsKey}`;
      if (state.lastFlashedKey !== flashKey) {
        state.lastFlashedKey = flashKey;
        triggerMoveSquareFlash(lastMove.to, clsKey);
      }
    }
  } else {
    state.lastFlashedKey = null;
  }

  // Update Threat Legend Detail Text (only shown when Threats is toggled ON so Best Move causes 0px shift)
  dom.threatLegend.classList.toggle('hidden', !state.showThreats);
  if (state.showThreats) {
    const parts = [];
    if (threatAnalysis.hangingSquares.length > 0) {
      parts.push(`Hanging: ${threatAnalysis.hangingSquares.join(', ')}`);
    }
    if (activeThreatArrow?.reason) {
      parts.push(activeThreatArrow.reason);
    }
    dom.threatDetailText.textContent = parts.join(' · ') || 'No immediate tactical threats';

    if (
      !skipThreatLookup &&
      !cachedEngineThreat &&
      threatAnalysis.nullMoveFen &&
      state.engineReady
    ) {
      const targetKey = cacheKey;
      const seq = ++state.threatLookupSeq;
      stockfishPool
        .evaluateSingle(threatAnalysis.nullMoveFen, 10, 1)
        .then((res) => {
          if (seq !== state.threatLookupSeq || getActiveViewState().cacheKey !== targetKey || !state.showThreats) {
            return;
          }
          if (res.bestMove && res.bestMove.length >= 4) {
            const orig = res.bestMove.slice(0, 2);
            const dest = res.bestMove.slice(2, 4);
            const san = uciLineToSan(threatAnalysis.nullMoveFen, [res.bestMove], 1).replace(/^\d+\.+\s*/, '');
            state.threatCache.set(targetKey, {
              orig,
              dest,
              reason: `Threatens ${san || res.bestMove}`,
            });
            renderCurrentPositionUI({ skipThreatLookup: true });
          }
        })
        .catch(() => {
          // Fallback heuristic threat remains shown
        });
    }
  }
}

function renderBoardOverlay({ hangingSquares, lastMove }) {
  dom.boardOverlay.innerHTML = '';

  for (const sq of hangingSquares) {
    const pos = squareToBoardPercent(sq, state.orientation);
    const ring = document.createElement('div');
    ring.className = 'hanging-ring';
    ring.style.left = pos.left;
    ring.style.top = pos.top;
    dom.boardOverlay.appendChild(ring);
  }

  if (lastMove && lastMove.classification) {
    const pos = squareToBoardPercent(lastMove.to, state.orientation);
    const badgeWrap = document.createElement('div');
    badgeWrap.className = 'move-square-badge';
    badgeWrap.style.left = pos.left;
    badgeWrap.style.top = pos.top;

    const pill = document.createElement('span');
    pill.textContent = lastMove.classification.symbol;
    pill.style.background = lastMove.classification.color;
    badgeWrap.appendChild(pill);
    dom.boardOverlay.appendChild(badgeWrap);
  }
}

/**
 * Flash the destination square for a split second (dark blue for Great !, teal for Brilliant !!, crimson for Blunder ??).
 */
function triggerMoveSquareFlash(square, clsKey) {
  if (!dom.boardFlashLayer || !square) return;
  const pos = squareToBoardPercent(square, state.orientation);
  const flash = document.createElement('div');
  flash.className = `square-flash flash-${clsKey}`;
  flash.style.left = pos.left;
  flash.style.top = pos.top;
  flash.addEventListener('animationend', () => flash.remove(), { once: true });
  dom.boardFlashLayer.appendChild(flash);
}

/**
 * Apply board configuration settings to DOM, Chessground, and localStorage.
 */
function applyBoardConfig({ persist = true } = {}) {
  const cfg = state.boardConfig;

  dom.boardContainer.dataset.theme = cfg.theme;
  dom.boardEl.style.setProperty('--drag-scale', cfg.pickupLift.toFixed(2));
  if (cfg.airDrag === 0) {
    dom.boardEl.style.setProperty('--drag-tilt', '0deg');
  }
  if (!cfg.hoverHalo) {
    dom.boardHoverSquare.classList.add('hidden');
  }

  ground.set({
    animation: {
      enabled: cfg.slideSpeed > 0,
      duration: cfg.slideSpeed,
    },
  });

  // Sync config UI controls
  dom.cfgAirDrag.value = String(cfg.airDrag);
  dom.cfgAirDragVal.textContent = cfg.airDrag === 0 ? 'Off' : `${cfg.airDrag}%`;
  dom.cfgPickupLift.value = String(Math.round(cfg.pickupLift * 100));
  dom.cfgPickupLiftVal.textContent = `${cfg.pickupLift.toFixed(2)}×`;
  dom.cfgSlideSpeed.value = String(cfg.slideSpeed);
  dom.cfgSlideSpeedVal.textContent = cfg.slideSpeed === 0 ? 'Instant' : `${cfg.slideSpeed}ms`;
  dom.cfgHoverHalo.checked = cfg.hoverHalo;
  dom.cfgMoveFlash.checked = cfg.moveFlash;
  dom.themePills.forEach((pill) => {
    pill.classList.toggle('active', pill.dataset.theme === cfg.theme);
  });

  if (persist) saveBoardConfig(cfg);
}

/**
 * Top-Held Air-Drag Pendulum Physics & Hover Halo Controller:
 * Piece pivots around its crown (transform-origin: 50% 16%), so moving right
 * causes air resistance to gently trail the lower base to the left (+deg),
 * settling smoothly back to vertical via damped spring physics.
 */
function initBoardDragPhysics() {
  const container = dom.boardContainer;
  if (!container) return;

  let isPointerDown = false;
  let lastX = 0;
  let lastTime = 0;
  let targetAngle = 0;
  let angle = 0;
  let angularVel = 0;
  let rafId = null;

  const stopPhysics = () => {
    isPointerDown = false;
    targetAngle = 0;
    angle = 0;
    angularVel = 0;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    dom.boardEl.style.setProperty('--drag-tilt', '0deg');
    dom.boardEl.style.setProperty('--drag-scale', state.boardConfig.pickupLift.toFixed(2));
    dom.boardHoverSquare.classList.add('hidden');
  };

  const stepPhysics = () => {
    const draggingPiece = dom.boardEl.querySelector('piece.dragging');
    if (!isPointerDown && !draggingPiece) {
      stopPhysics();
      return;
    }

    const intensity = state.boardConfig.airDrag / 100;
    if (draggingPiece && intensity > 0) {
      // Decay air-resistance target smoothly when pointer slows/stops
      targetAngle *= 0.80;
      // Critically-damped pendulum spring so the bottom settles cleanly beneath the top
      const stiffness = 0.24;
      const damping = 0.68;
      const force = (targetAngle - angle) * stiffness;
      angularVel = (angularVel + force) * damping;
      angle += angularVel;

      if (Math.abs(angle) < 0.03 && Math.abs(targetAngle) < 0.03) {
        angle = 0;
        angularVel = 0;
      }

      dom.boardEl.style.setProperty('--drag-tilt', `${angle.toFixed(2)}deg`);
      dom.boardEl.style.setProperty('--drag-scale', state.boardConfig.pickupLift.toFixed(2));
    } else if (draggingPiece) {
      dom.boardEl.style.setProperty('--drag-tilt', '0deg');
      dom.boardEl.style.setProperty('--drag-scale', state.boardConfig.pickupLift.toFixed(2));
    } else {
      dom.boardHoverSquare.classList.add('hidden');
    }

    rafId = requestAnimationFrame(stepPhysics);
  };

  container.addEventListener('pointerdown', (e) => {
    isPointerDown = true;
    lastX = e.clientX;
    lastTime = performance.now();
    targetAngle = 0;
    angle = 0;
    angularVel = 0;
    if (!rafId) rafId = requestAnimationFrame(stepPhysics);
  });

  window.addEventListener('pointermove', (e) => {
    if (!isPointerDown) return;
    const draggingPiece = dom.boardEl.querySelector('piece.dragging');
    if (!draggingPiece) {
      dom.boardHoverSquare.classList.add('hidden');
      return;
    }

    const now = performance.now();
    const dt = Math.max(8, now - lastTime);
    const dx = e.clientX - lastX;
    const vx = (dx / dt) * 16; // normalized px per 60fps frame
    lastX = e.clientX;
    lastTime = now;

    // Top-held air drag: moving right (vx > 0) trails the lower base left (+deg clockwise around 50% 16%)
    const intensity = state.boardConfig.airDrag / 100;
    const maxAngle = 15 * intensity; // at default 35%, subtle ~5.25 deg max!
    const sensitivity = 0.55 * intensity;
    targetAngle = Math.max(-maxAngle, Math.min(maxAngle, vx * sensitivity));

    // Update target square hover outline if enabled
    if (state.boardConfig.hoverHalo) {
      const rect = dom.boardEl.getBoundingClientRect();
      const relX = e.clientX - rect.left;
      const relY = e.clientY - rect.top;
      if (relX >= 0 && relX < rect.width && relY >= 0 && relY < rect.height) {
        const col = Math.floor((relX / rect.width) * 8);
        const row = Math.floor((relY / rect.height) * 8);
        dom.boardHoverSquare.style.left = `${col * 12.5}%`;
        dom.boardHoverSquare.style.top = `${row * 12.5}%`;
        dom.boardHoverSquare.classList.remove('hidden');
      } else {
        dom.boardHoverSquare.classList.add('hidden');
      }
    } else {
      dom.boardHoverSquare.classList.add('hidden');
    }
  });

  window.addEventListener('pointerup', stopPhysics);
  window.addEventListener('pointercancel', stopPhysics);
}

function setBoardConfigMenuOpen(open) {
  dom.boardConfigMenu.classList.toggle('hidden', !open);
  dom.btnBoardConfig.setAttribute('aria-expanded', String(open));
}

function renderMultiPvLines(pos) {
  const evalObj = pos.eval;
  if (!evalObj) {
    dom.pvDepth.textContent = pos.isVariation ? 'Live…' : 'Analyzing…';
    dom.pvLines.innerHTML = '<div class="pv-empty">Waiting for Stockfish worker…</div>';
    return;
  }

  if (evalObj.isTerminal) {
    dom.pvDepth.textContent = 'Terminal';
    dom.pvLines.innerHTML = `<div class="pv-empty">Position finished (${formatEvalScore(evalObj.scoreWhite)})</div>`;
    return;
  }

  dom.pvDepth.textContent = pos.isVariation ? `Live d${evalObj.depth}` : `d${evalObj.depth}`;
  if (!evalObj.lines || evalObj.lines.length === 0) {
    dom.pvLines.innerHTML = '<div class="pv-empty">No principal variations available.</div>';
    return;
  }

  dom.pvLines.innerHTML = evalObj.lines
    .slice(0, 3)
    .map((line) => {
      const scoreText = formatEvalScore(line.scoreWhite);
      const isWhiteAdv = line.winPctWhite >= 50;
      const sanText = uciLineToSan(pos.fen, line.pv, 6);
      return `
        <div class="pv-row">
          <span class="pv-score ${isWhiteAdv ? 'white-adv' : 'black-adv'}">${scoreText}</span>
          <span class="pv-moves">${escapeHtml(sanText)}</span>
        </div>
      `;
    })
    .join('');
}

function renderSummaryAndPhases() {
  if (!state.game) return;
  const summary = computeGameSummary(state.game);
  if (!summary) return;

  const fmtAcc = (v) => (v !== null ? `${v.toFixed(1)}%` : '—');
  const fmtElo = (v) => (v !== null ? `${v}` : '—');

  dom.sumWhiteAcc.textContent = fmtAcc(summary.white.accuracy);
  dom.sumWhitePerf.textContent = fmtElo(summary.white.perfElo);
  dom.sumBlackAcc.textContent = fmtAcc(summary.black.accuracy);
  dom.sumBlackPerf.textContent = fmtElo(summary.black.perfElo);

  const renderCountBadges = (counts) => {
    const items = [
      { n: counts.brilliant, sym: '!!', color: '#26c2a3', title: 'Brilliant' },
      { n: counts.great, sym: '!', color: '#38bdf8', title: 'Great' },
      { n: counts.best, sym: '★', color: '#81b64c', title: 'Best' },
      { n: counts.inaccuracy, sym: '?!', color: '#f0c15c', title: 'Inaccuracy' },
      { n: counts.mistake, sym: '?', color: '#f59e0b', title: 'Mistake' },
      { n: counts.blunder, sym: '??', color: '#ef4444', title: 'Blunder' },
      { n: counts.timeTrouble, sym: '⏱ TT', color: '#fca5a5', title: 'Time Trouble' },
      { n: counts.rushed, sym: '⚡ Rush', color: '#fcd34d', title: 'Rushed' },
    ].filter((x) => x.n > 0);

    return items
      .map(
        (x) =>
          `<span class="mini-stat" title="${x.title}" style="color:${x.color}">${x.sym} ${x.n}</span>`
      )
      .join('');
  };

  dom.sumWhiteBadges.innerHTML = renderCountBadges(summary.white.counts);
  dom.sumBlackBadges.innerHTML = renderCountBadges(summary.black.counts);

  const totalTT = summary.white.counts.timeTrouble + summary.black.counts.timeTrouble;
  const totalRushed = summary.white.counts.rushed + summary.black.counts.rushed;
  if (state.game.meta.hasClocks) {
    dom.panicSummaryInline.textContent = `${totalTT} Time Trouble · ${totalRushed} Rushed`;
  } else {
    dom.panicSummaryInline.textContent = 'No clock data';
  }

  const statusLabels = {
    solid: 'Solid',
    shaky: 'Shaky',
    collapsed: 'Collapsed',
    pending: 'Pending',
    unreached: '—',
  };

  for (const p of summary.phases) {
    const card = dom.phaseGrid.querySelector(`.phase-card[data-phase="${p.key}"]`);
    if (!card) continue;
    const badge = card.querySelector('.phase-status-badge');
    badge.className = `phase-status-badge ${p.status}`;
    badge.textContent = statusLabels[p.status] || p.status;

    card.querySelector('.phase-range').textContent = p.moveRange;
    card.querySelector('.phase-acc').textContent =
      p.accuracy !== null ? `${p.accuracy.toFixed(0)}%` : '—';
    card.querySelector('.phase-blunders').textContent =
      p.status === 'unreached' ? '—' : `${p.blunders}`;
    card.querySelector('.phase-split').textContent =
      p.status === 'unreached'
        ? 'Phase not reached'
        : `W ${p.whiteAccuracy !== null ? `${p.whiteAccuracy.toFixed(0)}%` : '—'} · B ${
            p.blackAccuracy !== null ? `${p.blackAccuracy.toFixed(0)}%` : '—'
          }`;
  }
}

function renderMoveList() {
  if (!state.game || state.game.moves.length === 0) {
    dom.moveList.innerHTML = '<div class="move-list-empty">No game loaded yet.</div>';
    return;
  }

  // Preserve scroll position inside move list so live updates never jump or shake
  const prevScrollTop = dom.moveList.scrollTop;
  const moves = state.game.moves;
  const frag = document.createDocumentFragment();

  for (let i = 0; i < moves.length; i += 2) {
    const wMove = moves[i];
    const bMove = moves[i + 1] || null;

    const row = document.createElement('div');
    row.className = 'move-row';

    const num = document.createElement('div');
    num.className = 'move-num';
    num.textContent = `${wMove.fullMove}.`;
    row.appendChild(num);

    row.appendChild(createMoveCell(wMove));
    row.appendChild(bMove ? createMoveCell(bMove) : document.createElement('div'));
    frag.appendChild(row);
  }

  dom.moveList.innerHTML = '';
  dom.moveList.appendChild(frag);
  dom.moveList.scrollTop = prevScrollTop;
}

function createMoveCell(move) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `move-cell${state.currentPly === move.ply ? ' active' : ''}`;
  btn.dataset.ply = String(move.ply);

  const left = document.createElement('span');
  left.className = 'move-cell-left';

  const san = document.createElement('span');
  san.className = 'move-san';
  san.textContent = move.san;
  left.appendChild(san);

  if (move.classification) {
    const chip = document.createElement('span');
    chip.className = 'cls-chip';
    chip.textContent = move.classification.symbol;
    chip.title = `${move.classification.label} (${move.accuracy.toFixed(0)}% acc)`;
    chip.style.color = move.classification.color;
    chip.style.background = move.classification.bg;
    left.appendChild(chip);
  }

  const right = document.createElement('span');
  right.className = 'move-cell-right';

  if (move.panicTag === 'time-trouble') {
    const pill = document.createElement('span');
    pill.className = 'panic-pill time-trouble';
    pill.textContent = 'TT';
    pill.title = 'Time Trouble: Mistake/Blunder with <15s remaining';
    right.appendChild(pill);
  } else if (move.panicTag === 'rushed') {
    const pill = document.createElement('span');
    pill.className = 'panic-pill rushed';
    pill.textContent = 'Rush';
    pill.title = 'Rushed: Mistake/Blunder played in <3s with >60s remaining';
    right.appendChild(pill);
  }

  if (move.clockSec !== null) {
    const clk = document.createElement('span');
    clk.className = `clk-badge${move.clockSec < 15 ? ' low' : ''}`;
    clk.textContent = formatClock(move.clockSec);
    clk.title = `Clock remaining: ${formatClock(move.clockSec)}`;
    right.appendChild(clk);
  }

  btn.appendChild(left);
  btn.appendChild(right);
  btn.addEventListener('click', () => jumpToPly(move.ply));
  return btn;
}

/**
 * Scroll ONLY the move-list container (never the outer document viewport!)
 * so clicking navigation or move buttons never shakes the page.
 */
function scrollChildIntoContainerOnly(container, child) {
  if (!container || !child) return;
  const cRect = container.getBoundingClientRect();
  const elRect = child.getBoundingClientRect();
  if (elRect.top < cRect.top) {
    container.scrollTop -= cRect.top - elRect.top + 6;
  } else if (elRect.bottom > cRect.bottom) {
    container.scrollTop += elRect.bottom - cRect.bottom + 6;
  }
}

function highlightActiveMoveInList(ply) {
  const prev = dom.moveList.querySelector('.move-cell.active');
  if (prev) prev.classList.remove('active');
  if (ply > 0) {
    const next = dom.moveList.querySelector(`.move-cell[data-ply="${ply}"]`);
    if (next) {
      next.classList.add('active');
      scrollChildIntoContainerOnly(dom.moveList, next);
    }
  }
}

/* Importer UI */
function setPlatform(platform) {
  state.platform = platform;
  dom.platformBtns.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.platform === platform);
  });

  if (platform === 'pgn') {
    dom.usernameForm.classList.add('hidden');
    dom.pgnForm.classList.remove('hidden');
    dom.importedGamesList.classList.add('hidden');
  } else {
    dom.pgnForm.classList.add('hidden');
    dom.usernameForm.classList.remove('hidden');
    dom.usernameInput.placeholder =
      platform === 'chesscom'
        ? 'Enter Chess.com username (e.g. hikaru)'
        : 'Enter Lichess username (e.g. DrNykterstein)';
  }
  hideImportStatus();
}

function showImportStatus(msg, isError = false) {
  dom.importStatus.textContent = msg;
  dom.importStatus.className = `import-status${isError ? ' error' : ''}`;
}

function hideImportStatus() {
  dom.importStatus.className = 'import-status hidden';
}

function renderImportedGames(games) {
  dom.importedGamesList.innerHTML = '';
  dom.importedGamesList.classList.remove('hidden');

  for (const g of games) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'game-item';

    const wElo = g.whiteElo ? ` (${g.whiteElo})` : '';
    const bElo = g.blackElo ? ` (${g.blackElo})` : '';
    const subParts = [g.timeControl, g.date, g.opening].filter(Boolean);

    btn.innerHTML = `
      <div class="game-item-main">
        <div class="game-players">${escapeHtml(g.white)}${wElo} vs ${escapeHtml(g.black)}${bElo}</div>
        <div class="game-sub">${escapeHtml(subParts.join(' · '))}</div>
      </div>
      <span class="outcome-pill ${g.userOutcome}">${escapeHtml(g.result)}</span>
    `;

    btn.addEventListener('click', () => {
      loadPgnGame(g.pgn, { collapseImporterOnDesktop: true });
    });

    dom.importedGamesList.appendChild(btn);
  }
}

/* Autoplay */
function stopAutoplay() {
  if (state.autoplayTimer) {
    clearInterval(state.autoplayTimer);
    state.autoplayTimer = null;
    dom.btnPlay.textContent = '▶';
  }
}

function toggleAutoplay() {
  if (!state.game) return;
  if (state.variation) exitVariation();
  if (state.autoplayTimer) {
    stopAutoplay();
    return;
  }
  if (state.currentPly >= state.game.moves.length) {
    jumpToPly(0);
  }
  dom.btnPlay.textContent = '⏸';
  state.autoplayTimer = setInterval(() => {
    if (!state.game || state.currentPly >= state.game.moves.length) {
      stopAutoplay();
      return;
    }
    jumpToPly(state.currentPly + 1);
  }, 750);
}

/* Mobile Tabs */
function setMobileTab(tabName) {
  state.activeMobileTab = tabName;
  dom.mobileTabs.forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  dom.tabGroups.forEach((el) => {
    el.classList.toggle('mobile-visible', el.dataset.tabGroup === tabName);
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* Event Wiring */
dom.platformBtns.forEach((btn) => {
  btn.addEventListener('click', () => setPlatform(btn.dataset.platform));
});

dom.usernameForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = dom.usernameInput.value.trim();
  if (!username) {
    showImportStatus('Please enter a username first.', true);
    return;
  }

  dom.btnFetchGames.disabled = true;
  dom.importedGamesList.classList.add('hidden');
  showImportStatus(
    state.platform === 'chesscom'
      ? `Fetching latest Chess.com archives for ${username}…`
      : `Fetching latest 15 Lichess games for ${username}…`
  );

  try {
    const games =
      state.platform === 'chesscom'
        ? await fetchChessComGames(username)
        : await fetchLichessGames(username);
    showImportStatus(`Found ${games.length} recent games. Click any game to analyze.`);
    renderImportedGames(games);
  } catch (err) {
    showImportStatus(err.message || 'Failed to fetch games.', true);
  } finally {
    dom.btnFetchGames.disabled = false;
  }
});

dom.pgnForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const pgn = dom.pgnInput.value.trim();
  if (!pgn) {
    showImportStatus('Paste a PGN first.', true);
    return;
  }
  hideImportStatus();
  loadPgnGame(pgn, { collapseImporterOnDesktop: true });
});

dom.btnLoadSample.addEventListener('click', () => {
  hideImportStatus();
  dom.pgnInput.value = SAMPLE_PGN;
  loadPgnGame(SAMPLE_PGN, { collapseImporterOnDesktop: false });
});

dom.btnToggleImporter.addEventListener('click', () => {
  if (window.innerWidth <= 1024) {
    setMobileTab('import');
  } else {
    dom.importerPanel.classList.toggle('hidden');
  }
});

dom.btnCloseImporter.addEventListener('click', () => {
  dom.importerPanel.classList.add('hidden');
});

dom.toggleFastReview.addEventListener('change', () => {
  state.fastReview = dom.toggleFastReview.checked;
  dom.reviewDepthBadge.textContent = `Depth ${getReviewDepth()} · MultiPV 3`;
  if (state.game) {
    startFullReview();
  }
});

dom.toggleBestMove.addEventListener('change', () => {
  state.showBestMove = dom.toggleBestMove.checked;
  renderCurrentPositionUI({ skipThreatLookup: true });
});

dom.toggleThreats.addEventListener('change', () => {
  state.showThreats = dom.toggleThreats.checked;
  renderCurrentPositionUI({ skipThreatLookup: false });
});

dom.btnFlip.addEventListener('click', () => {
  state.orientation = state.orientation === 'white' ? 'black' : 'white';
  updatePlayerHeaders();
  renderCurrentPositionUI({ skipThreatLookup: true });
});

// Board Config Menu wiring
dom.btnBoardConfig.addEventListener('click', (e) => {
  e.stopPropagation();
  const isOpen = !dom.boardConfigMenu.classList.contains('hidden');
  setBoardConfigMenuOpen(!isOpen);
});

dom.boardConfigMenu.addEventListener('click', (e) => {
  e.stopPropagation();
});

document.addEventListener('click', () => {
  if (!dom.boardConfigMenu.classList.contains('hidden')) {
    setBoardConfigMenuOpen(false);
  }
});

dom.cfgAirDrag.addEventListener('input', () => {
  state.boardConfig.airDrag = parseInt(dom.cfgAirDrag.value, 10);
  applyBoardConfig();
});

dom.cfgPickupLift.addEventListener('input', () => {
  state.boardConfig.pickupLift = parseInt(dom.cfgPickupLift.value, 10) / 100;
  applyBoardConfig();
});

dom.cfgSlideSpeed.addEventListener('input', () => {
  state.boardConfig.slideSpeed = parseInt(dom.cfgSlideSpeed.value, 10);
  applyBoardConfig();
});

dom.cfgHoverHalo.addEventListener('change', () => {
  state.boardConfig.hoverHalo = dom.cfgHoverHalo.checked;
  applyBoardConfig();
});

dom.cfgMoveFlash.addEventListener('change', () => {
  state.boardConfig.moveFlash = dom.cfgMoveFlash.checked;
  applyBoardConfig();
});

dom.themePills.forEach((pill) => {
  pill.addEventListener('click', () => {
    state.boardConfig.theme = pill.dataset.theme;
    applyBoardConfig();
  });
});

dom.btnConfigReset.addEventListener('click', () => {
  state.boardConfig = { ...DEFAULT_BOARD_CONFIG };
  applyBoardConfig();
});

dom.btnFirst.addEventListener('click', () => {
  stopAutoplay();
  jumpToPly(0);
});
dom.btnPrev.addEventListener('click', stepBackward);
dom.btnPlay.addEventListener('click', toggleAutoplay);
dom.btnNext.addEventListener('click', stepForward);
dom.btnLast.addEventListener('click', () => {
  stopAutoplay();
  if (state.game) jumpToPly(state.game.moves.length);
});
dom.btnExitVariation.addEventListener('click', () => exitVariation());

dom.mobileTabs.forEach((btn) => {
  btn.addEventListener('click', () => setMobileTab(btn.dataset.tab));
});

// Keyboard navigation (Left/Right/Home/End/Esc/F/T/Space)
document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    stepBackward();
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    stepForward();
  } else if (e.key === 'Home') {
    e.preventDefault();
    stopAutoplay();
    jumpToPly(0);
  } else if (e.key === 'End') {
    e.preventDefault();
    stopAutoplay();
    if (state.game) jumpToPly(state.game.moves.length);
  } else if (e.key === 'Escape') {
    if (!dom.boardConfigMenu.classList.contains('hidden')) {
      e.preventDefault();
      setBoardConfigMenuOpen(false);
    } else if (state.variation) {
      e.preventDefault();
      exitVariation();
    }
  } else if (e.key === 'f' || e.key === 'F') {
    dom.btnFlip.click();
  } else if (e.key === 'b' || e.key === 'B') {
    dom.toggleBestMove.checked = !dom.toggleBestMove.checked;
    dom.toggleBestMove.dispatchEvent(new Event('change'));
  } else if (e.key === 't' || e.key === 'T') {
    dom.toggleThreats.checked = !dom.toggleThreats.checked;
    dom.toggleThreats.dispatchEvent(new Event('change'));
  } else if (e.key === ' ') {
    e.preventDefault();
    toggleAutoplay();
  }
});

// Boot
setMobileTab('review');
applyBoardConfig({ persist: false });
initBoardDragPhysics();
stockfishPool.init();
loadPgnGame(SAMPLE_PGN, { collapseImporterOnDesktop: false });
