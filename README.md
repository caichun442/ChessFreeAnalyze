<p align="center">
  <img src="./assets/logo.png" alt="ChessPulse PC Logo" width="112" />
</p>

<h1 align="center">ChessPulse — PC Desktop Edition</h1>

<p align="center">
  Widescreen Windows desktop Chess Match Analyzer powered by a 4-worker local <strong>Stockfish 19 WASM</strong> pool.<br />
  <a href="https://github.com/caichun442/ChessFreeAnalyze/releases/latest"><strong>⬇ Download ChessPulse.exe (Windows)</strong></a> ·
  <a href="./CHANGELOG.md"><strong>📋 Changelog</strong></a> ·
  <a href="https://github.com/caichun442/ChessFreeAnalyze-iPhone"><strong>📱 iPhone Safari Edition</strong></a>
</p>

---

## PC Edition Highlights
- **4-Worker Parallel Stockfish 19 Pool**: Uses `Math.min(navigator.hardwareConcurrency || 4, 4)` parallel Web Workers (`MultiPV 3`, `32 MB` hash per worker) for rapid reverse-order full-game reviews at **Depth 16** (plus toggleable **Depth 12 Fast Review**).
- **Widescreen Studio Layout**: Interactive board + vertical Eval Bar on the left; Importer, Estimated Performance Elo cards, 3-column Phase Breakdown, interactive Win% & Time Spent charts, and two-column Move List on the right.
- **Full Keyboard Control**: `←`/`→` step moves, `Home`/`End` jump start/end, `Space` autoplay, `B` toggle Best Move arrow, `T` toggle Threats overlay, `F` flip board, `Esc` exit live exploration / close config.
- **Self-Contained Windows `.exe`**: Run `dist\ChessPulse.exe` directly or rebuild anytime via `powershell -ExecutionPolicy Bypass -File .\desktop\build-exe.ps1`.
