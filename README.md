<p align="center">
  <img src="./assets/logo.png" alt="ChessPulse Logo" width="112" />
</p>

<h1 align="center">ChessPulse</h1>

<p align="center">
  Zero-backend Chess Match Analysis powered by a local <strong>Stockfish 19 WASM</strong> Web Worker pool.<br />
  <a href="https://github.com/caichun442/ChessFreeAnalyze/releases/latest"><strong>⬇ Download ChessPulse.exe (Windows)</strong></a>
</p>

---

## Features
- **Local Stockfish 19 Worker Pool**: Spawns `Math.min(navigator.hardwareConcurrency || 4, 4)` parallel Web Workers running Stockfish 19 locally with `MultiPV 3`, reverse-order review queue (endgame to move 1), **Depth 16** default + toggleable **Depth 12 Fast Review** mode.
- **Interactive Board + Live Feedback**: Drag or click pieces directly on a smooth Chess.com-style board with customizable top-held air-drag pendulum physics, pickup lift, slide speed, board themes (`Tournament`, `Walnut`, `Slate`), **Best Move** arrow toggle (`B`), **Threats** hanging-piece overlay (`T`), and dark-blue split-second flashes on **Great (`!`)** moves.
- **One-Click Importer**: Fetch your 15 most recent games from **Chess.com** or **Lichess** (`application/x-ndjson`), or paste any PGN with `[%clk]` timestamps.
- **Time-Management & Panic Detector**: Flags **Time Trouble** (`<15s` left) and **Rushed** (`<3s` spent with `>60s` left) mistakes/blunders, displays move-list clock badges, and renders an interactive Time Spent per Move bar chart.
- **Estimated Performance Elo & Phase Breakdown**: Calculates Win%-based accuracy, Estimated Performance Elo, and Opening / Middlegame / Endgame summary cards (`Solid`, `Shaky`, `Collapsed`).

## Download & Run (Windows)
1. Download **`ChessPulse.exe`** from [**GitHub Releases**](https://github.com/caichun442/ChessFreeAnalyze/releases/latest).
2. Double-click `ChessPulse.exe` — it extracts all app assets & the local Stockfish 19 engine to `%LocalAppData%\ChessPulse\app\` on first launch and opens ChessPulse in a standalone desktop window.

## Build from Source
Place your local `stockfish-19-single.wasm` in `engine/` and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\desktop\build-exe.ps1
```

The self-contained executable will be output to `dist\ChessPulse.exe`.
