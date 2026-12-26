/**
 * Local Stockfish 19 WASM Web Worker Pool
 * Spawns Math.min(navigator.hardwareConcurrency || 4, 4) parallel workers
 * pointing directly to ./engine/stockfish-19-single.js (same-folder .wasm).
 */

const ENGINE_SCRIPT_URL = './engine/stockfish-19-single.js';

export function normalizeScoreToWhite(scoreType, scoreValue, sideToMove) {
  const sign = sideToMove === 'w' ? 1 : -1;
  return {
    type: scoreType,
    value: scoreValue * sign,
  };
}

export function scoreToWinPct(scoreWhite) {
  if (!scoreWhite) return 50;
  if (scoreWhite.type === 'mate') {
    if (scoreWhite.value > 0) return 100;
    if (scoreWhite.value < 0) return 0;
    return 50;
  }
  const cp = Math.max(-2000, Math.min(2000, scoreWhite.value));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function formatEvalScore(scoreWhite) {
  if (!scoreWhite) return '0.0';
  if (scoreWhite.type === 'mate') {
    const abs = Math.abs(scoreWhite.value);
    if (abs === 0) return scoreWhite.value >= 0 ? '1-0' : '0-1';
    return `${scoreWhite.value > 0 ? '+' : '-'}M${abs}`;
  }
  const pawns = scoreWhite.value / 100;
  const sign = pawns > 0.04 ? '+' : '';
  return `${sign}${pawns.toFixed(1)}`;
}

function parseInfoLine(line) {
  if (!line.startsWith('info ') || !line.includes(' score ') || !line.includes(' pv ')) {
    return null;
  }
  const depthMatch = line.match(/\bdepth\s+(\d+)/);
  const multipvMatch = line.match(/\bmultipv\s+(\d+)/);
  const scoreMatch = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
  const pvMatch = line.match(/\bpv\s+(.+)$/);
  if (!depthMatch || !scoreMatch || !pvMatch) return null;

  const isBound = /\b(upperbound|lowerbound)\b/.test(line);
  return {
    depth: parseInt(depthMatch[1], 10),
    multipv: multipvMatch ? parseInt(multipvMatch[1], 10) : 1,
    scoreType: scoreMatch[1],
    scoreValue: parseInt(scoreMatch[2], 10),
    isBound,
    pv: pvMatch[1].trim().split(/\s+/),
  };
}

class StockfishWorkerSlot {
  constructor(id, pool) {
    this.id = id;
    this.pool = pool;
    this.worker = null;
    this.state = 'unstarted'; // unstarted | booting | configuring | ready | busy | draining | failed
    this.currentJob = null;
    this.currentMultiPV = 3;
    this.infoMap = new Map();
    this.error = null;
  }

  start() {
    if (this.state !== 'unstarted') return;
    this.state = 'booting';
    try {
      this.worker = new Worker(ENGINE_SCRIPT_URL);
    } catch (err) {
      this.state = 'failed';
      this.error = err.message || String(err);
      this.pool._onWorkerStateChanged(this);
      return;
    }

    this.worker.onmessage = (event) => {
      const text = typeof event.data === 'string' ? event.data : String(event.data ?? '');
      // Handle multi-line chunks safely
      const lines = text.split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.trim();
        if (line) this._handleLine(line);
      }
    };

    this.worker.onerror = (err) => {
      this.state = 'failed';
      this.error = err.message || 'Worker failed to load local Stockfish engine';
      if (this.currentJob) {
        const failedJob = this.currentJob;
        this.currentJob = null;
        this.pool._requeueOrFail(failedJob, new Error(this.error));
      }
      this.pool._onWorkerStateChanged(this);
    };

    this.worker.postMessage('uci');
  }

  _handleLine(line) {
    if (this.state === 'booting') {
      if (line === 'uciok') {
        this.state = 'configuring';
        this.worker.postMessage('setoption name MultiPV value 3');
        this.worker.postMessage('setoption name Hash value 32');
        this.worker.postMessage('isready');
        this.pool._onFirstUciOk();
      }
      return;
    }

    if (this.state === 'configuring') {
      if (line === 'readyok') {
        this.state = 'ready';
        this.pool._onWorkerStateChanged(this);
        this.pool._dispatch();
      }
      return;
    }

    if (this.state === 'draining_bestmove') {
      if (line.startsWith('bestmove')) {
        this.state = 'draining_ready';
        this.worker.postMessage('isready');
      }
      return;
    }

    if (this.state === 'draining_ready') {
      if (line === 'readyok') {
        this.state = 'ready';
        this.currentJob = null;
        this.infoMap.clear();
        this.pool._dispatch();
      }
      return;
    }

    if (this.state === 'busy' && this.currentJob) {
      if (line.startsWith('info ')) {
        const parsed = parseInfoLine(line);
        if (parsed) {
          const prev = this.infoMap.get(parsed.multipv);
          if (
            !prev ||
            parsed.depth > prev.depth ||
            (parsed.depth === prev.depth && (!parsed.isBound || prev.isBound))
          ) {
            this.infoMap.set(parsed.multipv, parsed);
            if (this.currentJob.onUpdate && parsed.depth >= 4 && parsed.multipv === 1) {
              this._emitLiveSnapshot(this.currentJob);
            }
          }
        }
        return;
      }

      if (line.startsWith('bestmove')) {
        const parts = line.split(/\s+/);
        const bestMove = parts[1] && parts[1] !== '(none)' ? parts[1] : null;
        const job = this.currentJob;
        const result = this._buildResult(job, bestMove);

        this.currentJob = null;
        this.infoMap.clear();
        this.state = 'ready';

        job.resolve(result);
        this.pool._dispatch();
      }
    }
  }

  _buildResult(job, bestMove = null) {
    const sideToMove = job.fen.split(' ')[1] || 'w';
    const sortedLines = Array.from(this.infoMap.values())
      .sort((a, b) => a.multipv - b.multipv)
      .map((item) => {
        const scoreWhite = normalizeScoreToWhite(item.scoreType, item.scoreValue, sideToMove);
        return {
          multipv: item.multipv,
          depth: item.depth,
          scoreRaw: { type: item.scoreType, value: item.scoreValue },
          scoreWhite,
          winPctWhite: scoreToWinPct(scoreWhite),
          pv: item.pv,
          move: item.pv[0] || null,
        };
      });

    return {
      ply: job.ply,
      fen: job.fen,
      depth: sortedLines[0]?.depth ?? job.depth,
      bestMove: bestMove || (sortedLines[0]?.move ?? null),
      lines: sortedLines,
      scoreWhite: sortedLines[0]?.scoreWhite ?? { type: 'cp', value: 0 },
      winPctWhite: sortedLines[0]?.winPctWhite ?? 50,
    };
  }

  _emitLiveSnapshot(job) {
    if (!job.onUpdate) return;
    const snapshot = this._buildResult(job, null);
    if (snapshot.lines.length > 0) {
      job.onUpdate(snapshot);
    }
  }

  runJob(job) {
    this.currentJob = job;
    this.infoMap.clear();
    this.state = 'busy';

    const targetMultiPV = job.multiPV || 3;
    if (this.currentMultiPV !== targetMultiPV) {
      this.worker.postMessage(`setoption name MultiPV value ${targetMultiPV}`);
      this.currentMultiPV = targetMultiPV;
    }
    this.worker.postMessage(`position fen ${job.fen}`);
    this.worker.postMessage(`go depth ${job.depth}`);
  }

  abortCurrent() {
    if (this.state === 'busy' && this.worker) {
      const abortedJob = this.currentJob;
      this.currentJob = null;
      this.infoMap.clear();
      this.state = 'draining_bestmove';
      this.worker.postMessage('stop');
      if (abortedJob) {
        abortedJob.reject(new DOMException('Analysis aborted', 'AbortError'));
      }
    }
  }

  terminate() {
    if (this.worker) {
      try {
        this.worker.postMessage('quit');
      } catch {
        // ignore
      }
      this.worker.terminate();
      this.worker = null;
    }
    this.state = 'failed';
  }
}

export class StockfishPool {
  constructor(onStatusChange = () => {}) {
    this.poolSize = Math.min(navigator.hardwareConcurrency || 4, 4);
    this.onStatusChange = onStatusChange;
    this.workers = [];
    this.highPriorityQueue = [];
    this.reviewQueue = [];
    this.activeRunId = 0;
    this.spawnedRemaining = false;

    for (let i = 0; i < this.poolSize; i++) {
      this.workers.push(new StockfishWorkerSlot(i, this));
    }
  }

  init() {
    this._emitStatus();
    // Start worker 0 immediately so it loads & caches the 99MB WASM fastest
    if (this.workers.length > 0) {
      this.workers[0].start();
    }
    // Fallback stagger so remaining workers always boot even if worker 0 is slow
    setTimeout(() => this._spawnRemainingWorkers(), 600);
  }

  _onFirstUciOk() {
    this._spawnRemainingWorkers();
  }

  _spawnRemainingWorkers() {
    if (this.spawnedRemaining) return;
    this.spawnedRemaining = true;
    for (let i = 1; i < this.workers.length; i++) {
      this.workers[i].start();
    }
  }

  _onWorkerStateChanged() {
    this._emitStatus();
  }

  _emitStatus() {
    const readyCount = this.workers.filter(
      (w) =>
        w.state === 'ready' ||
        w.state === 'busy' ||
        w.state === 'draining_bestmove' ||
        w.state === 'draining_ready'
    ).length;
    const failedCount = this.workers.filter((w) => w.state === 'failed').length;
    const firstError = this.workers.find((w) => w.error)?.error || null;
    this.onStatusChange({
      readyCount,
      totalCount: this.poolSize,
      isReady: readyCount > 0,
      allFailed: failedCount === this.poolSize,
      error: firstError,
    });
  }

  _requeueOrFail(job, err) {
    const anyAlive = this.workers.some((w) => w.state !== 'failed');
    if (anyAlive && !job.retried) {
      job.retried = true;
      this.highPriorityQueue.unshift(job);
      this._dispatch();
    } else {
      job.reject(err);
    }
  }

  _dispatch() {
    for (const worker of this.workers) {
      if (worker.state !== 'ready') continue;
      const nextJob = this.highPriorityQueue.shift() || this.reviewQueue.shift();
      if (!nextJob) break;
      worker.runJob(nextJob);
    }
  }

  cancelReview() {
    this.activeRunId += 1;
    // Reject queued review jobs
    while (this.reviewQueue.length > 0) {
      const job = this.reviewQueue.shift();
      job.reject(new DOMException('Review cancelled', 'AbortError'));
    }
    // Abort any worker currently working on a review job
    for (const worker of this.workers) {
      if (worker.state === 'busy' && worker.currentJob && worker.currentJob.kind === 'review') {
        worker.abortCurrent();
      }
    }
  }

  /**
   * Evaluate all positions of a game in reverse order (endgame -> move 1 / ply 0).
   * @param {Array<{ply:number, fen:string, terminalEval?:object}>} positions
   * @param {{depth:number, onPositionEvaluated:(result)=>void}} options
   */
  analyzeGame(positions, { depth = 16, onPositionEvaluated }) {
    this.cancelReview();
    const runId = this.activeRunId;
    const promises = [];

    // Distribute in reverse order: endgame (last ply) down to move 1 (ply 0)
    for (let idx = positions.length - 1; idx >= 0; idx--) {
      const pos = positions[idx];

      if (pos.terminalEval) {
        const result = {
          ply: pos.ply,
          fen: pos.fen,
          depth,
          bestMove: null,
          lines: [],
          scoreWhite: pos.terminalEval.scoreWhite,
          winPctWhite: pos.terminalEval.winPctWhite,
          isTerminal: true,
        };
        promises.push(
          Promise.resolve().then(() => {
            if (runId === this.activeRunId && onPositionEvaluated) {
              onPositionEvaluated(result);
            }
            return result;
          })
        );
        continue;
      }

      const promise = new Promise((resolve, reject) => {
        this.reviewQueue.push({
          kind: 'review',
          runId,
          ply: pos.ply,
          fen: pos.fen,
          depth,
          multiPV: 3,
          resolve: (res) => {
            if (runId === this.activeRunId && onPositionEvaluated) {
              onPositionEvaluated(res);
            }
            resolve(res);
          },
          reject,
        });
      });
      promises.push(promise);
    }

    this._dispatch();

    return {
      runId,
      done: Promise.allSettled(promises),
    };
  }

  /**
   * Cancel any in-flight or queued real-time interactive board analysis.
   */
  cancelLive() {
    for (let i = this.highPriorityQueue.length - 1; i >= 0; i--) {
      if (this.highPriorityQueue[i].kind === 'live') {
        const [job] = this.highPriorityQueue.splice(i, 1);
        job.reject(new DOMException('Live analysis cancelled', 'AbortError'));
      }
    }
    for (const worker of this.workers) {
      if (worker.state === 'busy' && worker.currentJob && worker.currentJob.kind === 'live') {
        worker.abortCurrent();
      }
    }
  }

  /**
   * Real-time streaming analysis for interactive board moves (emits progressive depth updates).
   * Preempts one background review worker if all workers are busy (re-queuing that review job).
   */
  analyzeLive(fen, { maxDepth = 18, multiPV = 3, onUpdate = null } = {}) {
    this.cancelLive();
    const promise = new Promise((resolve, reject) => {
      this.highPriorityQueue.unshift({
        kind: 'live',
        ply: -1,
        fen,
        depth: maxDepth,
        multiPV,
        onUpdate,
        resolve,
        reject,
      });
    });

    const hasReadyWorker = this.workers.some((w) => w.state === 'ready');
    if (!hasReadyWorker) {
      // Preempt one review worker and push its review job back so no review progress is lost
      const busyReviewWorker = this.workers.find(
        (w) => w.state === 'busy' && w.currentJob && w.currentJob.kind === 'review'
      );
      if (busyReviewWorker) {
        const pausedJob = busyReviewWorker.currentJob;
        busyReviewWorker.currentJob = null;
        busyReviewWorker.infoMap.clear();
        busyReviewWorker.state = 'draining_bestmove';
        busyReviewWorker.worker.postMessage('stop');
        this.reviewQueue.unshift(pausedJob);
      }
    }

    this._dispatch();
    return promise;
  }

  /**
   * Fast high-priority single-position evaluation (used for opponent threat lookup).
   */
  evaluateSingle(fen, depth = 10, multiPV = 1) {
    return new Promise((resolve, reject) => {
      this.highPriorityQueue.push({
        kind: 'threat',
        ply: -1,
        fen,
        depth,
        multiPV,
        resolve,
        reject,
      });
      this._dispatch();
    });
  }

  destroy() {
    this.cancelReview();
    for (const worker of this.workers) {
      worker.terminate();
    }
  }
}
