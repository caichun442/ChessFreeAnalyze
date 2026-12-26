# Changelog — ChessPulse (PC Edition)

All notable changes, UI refinements, and bug fixes for the PC Desktop Edition are documented here.

## [1.1.0] — 2026-12-27
### Added
- **Dedicated PC Edition Split**: Separated the project into an independent `chess-analysis-pc` edition alongside a dedicated iPhone Safari PWA edition (`ChessFreeAnalyze-iPhone`).
- **Self-Contained Windows Executable (`ChessPulse.exe`)**:
  - Native .NET Framework (`csc.exe`) single-file desktop launcher & first-run extractor ([desktop/ChessPulse.cs](desktop/ChessPulse.cs), [desktop/build-exe.ps1](desktop/build-exe.ps1)).
  - Embeds compressed web app assets + local `stockfish-19-single.js` and `stockfish-19-single.wasm` (~76 MB total `.exe`).
  - Launches a built-in loopback `HttpListener` with `application/wasm` MIME handling and opens in chromeless Edge/Chrome `--app=` window mode with system tray + launcher controls.
- **Custom App Logo & Win32 Icon**:
  - Added obsidian knight + cyan-to-emerald pulse logo (`assets/logo.png`) and multi-size Windows icon (`assets/chesspulse.ico`: 16, 32, 48, 256 px).
  - Embedded as the Win32 `.exe` icon, system tray icon, launcher window icon, web favicon, header brand mark, and README hero image.
- **Board & Feel Settings Popover (`⚙`)**:
  - Live-configurable **Air Drag Swing** (`0%–100%`, default `35%`), **Pickup Lift** (`1.00×–1.22×`, default `1.08×`), **Move Slide Speed** (`0–350ms`, default `220ms`), **Board Theme** (`Tournament`, `Walnut`, `Slate`), **Target Square Hover Outline** toggle, **Great / Brilliant Square Flash** toggle, and one-click **Reset**.
  - Persists preferences automatically in `localStorage` (`chesspulse_board_cfg`).
- **Interactive Board Moves & Real-Time Stockfish Feedback**:
  - Play legal moves directly on the board via drag-and-drop or click-to-move with legal destination indicators and an inline pawn promotion picker (`♕ ♖ ♗ ♘`).
  - Playing the next main-line move advances the game; playing any alternative move enters **LIVE Exploration** mode with streaming progressive-depth `MultiPV 3` evaluation (`analyzeLive()`), live eval bar & SAN lines, green best-reply arrow, live move classification badge, and **↩ Back to Game** (`Esc`).
- **Dedicated "Best Move" Toggle (`B`)**:
  - Independent toggle button above the board drawing Stockfish's green best-move arrow and showing the best SAN move inside the callout bar with `0px` board shift.
- **Chess.com-Style Board Polish & Visual Effects**:
  - Crisp tournament green/cream SVG board surface (`#ebecd0` / `#739552`), subtle surface sheen, inside-square coordinates, 3D piece drop shadows, legal move dots & capture rings, and target-square hover halo.
  - Top-held crown pivot (`transform-origin: 50% 16%`) with damped spring air-drag pendulum physics so moving a piece gently trails the lower base in the opposite direction.
  - Split-second square flash animation on destination squares: **dark blue** for **Great (`!`)**, **teal** for **Brilliant (`!!`)**, and brief crimson pulse for **Blunder (`??`)**.

### Fixed
- **Emscripten Asyncify UCI Abort Race Condition**: Fixed a bug in `js/stockfish-pool.js` where toggling Fast Review (D12) or cancelling a search mid-analysis sent `stop` + `isready` synchronously before the async `go` emitted its final `bestmove`, causing the stale `bestmove` from the aborted search to be applied to the next ply (displaying raw UCI or wrong-side moves in MultiPV 3). Implemented a strict `draining_bestmove` → `draining_ready` → `ready` state machine waiting for `bestmove` before `isready`.
- **Page Shaking on Button Clicks (`scrollIntoView`)**: Replaced `element.scrollIntoView({ behavior: 'smooth' })` in `highlightActiveMoveInList()` with container-only scrolling (`scrollChildIntoContainerOnly`) so stepping through moves never scrolls or shakes the outer document viewport.
- **Move List Scroll Jump During Live Review**: Preserved `dom.moveList.scrollTop` across live re-renders so clicking moves while Stockfish streams evaluations never jumps back to the top.
- **2px / 4px Vertical Board Shift on Low-Time Clocks**: Added `border: 1px solid transparent` to `.player-clock` so activating `.player-clock.low-time` (`1px solid` red border) adds `0px` vertical height change (`0px` shift verified between `Start` and `Last`).
- **Dynamic Panel Height Jitter**: Added `html { overflow-y: scroll; scrollbar-gutter: stable; }`, locked fixed heights on `.move-callout` (`34px`), `.pv-lines` (`min-height: 82px`), `.nav-controls` (`min-height: 46px`), and `.ps-badges` (`min-height: 24px`), and replaced `.btn:active { transform: translateY(1px) }` with subtle brightness feedback.
- **Excessive Piece Drag Tilt & Scale**: Reduced initial drag physics from center-pivoted `±15°` / `1.18–1.24×` down to a subtle top-held `50% 16%` crown pivot at `35%` swing (~`3–5°`) and `1.08×` lift, and removed duplicate CSS `rotate` transition latency in favor of direct 60fps RAF spring updates.
- **Toggle Shift When Enabling "Best Move"**: Kept `#threat-legend` strictly gated to `state.showThreats` and rendered Best Move SAN inside the fixed-height `#move-callout` so toggling **Best Move** causes `0px` shift.
- **`bestMoveUci` Declaration Order**: Fixed variable declaration order in `renderCurrentPositionUI()` so `bestSanForPos` safely references `bestMoveUci`.
- **Button & Badge Text Wrapping / Mobile Grid Overflow**: Added `white-space: nowrap; flex-shrink: 0` to `.btn` and `.depth-pill`, changed mobile `.workspace` grid track to `minmax(0, 1fr)`, and added `min-width: 0` to `.board-column`.
- **Duplicate Play / Next Glyph**: Updated playback Previous/Next button glyphs from `◀`/`▶` to `‹`/`›` so Play (`▶`) and Next (`›`) are visually distinct.

## [1.0.0] — 2026-12-26
### Added
- Initial release of **ChessPulse** zero-backend Chess Match Analysis web app:
  - Local Stockfish 19 WASM Web Worker pool (`Math.min(navigator.hardwareConcurrency || 4, 4)` workers, `MultiPV 3`, reverse-order review queue at Depth 16 + Fast Review Depth 12, `"Loading Engine..."` badge until first `uciok` + `readyok`).
  - White-perspective score normalization, Win% conversion (`50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1)`), and 7-tier move classification (`!!`, `!`, Best, Good, `?!`, `?`, `??`).
  - One-Click Game Importer for **Chess.com** (serial archive fetching for 15 recent games), **Lichess** (`Accept: application/x-ndjson` with PGN reconstruction fallback), **Paste PGN**, and a built-in annotated sample game.
  - Time-Management & Panic Detector parsing `[%clk H:MM:SS(.d)]` annotations, tagging **Time Trouble** (`<15s` left) and **Rushed** (`<3s` spent with `>60s` left) errors, with move-list clock badges and synchronized interactive SVG Win% + Time Spent charts.
  - Estimated Performance Elo cards combining Win%-based accuracy with PGN `WhiteElo`/`BlackElo` headers (defaulting to `1500` when unrated).
  - Phase-by-Phase Breakdown (Opening, Middlegame, Endgame at `<= 26` non-pawn points) with `Solid`, `Shaky`, and `Collapsed` status badges.
  - Threat & Hanging-Piece Overlay highlighting undefended/en-prise pieces with red rings, dashed red opponent threat arrows (checks, hanging captures, and cached null-move Stockfish threats), and green best-move arrows.
