# Tempo automation research for MVMNT 0.17

**Status** — Exploratory. Repository audit at `86626df8`, December 2026. The timing and synthetic MIDI examples below were run against the current source. The DAW findings are based on documentation and parser research. No DAW export was tested.

## Proposed release scope

1. Ship bulk selection and one-step undo for tempo edits using the existing hold-only map.
2. Add a tempo-only Standard MIDI File (SMF) import that preserves the file's song origin and works with conductor tracks and files containing only tempo metadata. Validate Ableton Live 13's exported files before advertising support. Treat FL Studio export as unverified until a fixture demonstrates that it carries arrangement tempo changes.
3. Ship linear ramps once transport, MIDI queries, audio placement and analysis, simulation, and export use the same conversion. The math is straightforward. The larger change is replacing the conflicting conversion paths and protecting the scene and SDK contracts.

Bulk selection and tempo-only SMF import can ship independently of ramps. A ramp approximated by the DAW as a series of SMF tempo events can already be represented as a series of holds.

## Bulk selection and editing

[TempoAutomationLane](../src/workspace/panels/timeline/automation/TempoAutomationLane.tsx) owns a single local `selectedTick`, pointer capture, a local drag draft and focused Delete/Escape handling. The lane and the store protect Bar 1, with a one-tick tolerance that also treats tick 1 as a base point. [AutomationLanes](../src/workspace/panels/timeline/automation/AutomationLanes.tsx) and [AutomationLaneRow](../src/workspace/panels/timeline/automation/AutomationLaneRow.tsx) provide useful precedents for marquee selection, Shift-click and group drag. Their selected points carry channel IDs, and [selectionStore](../src/state/selectionStore.ts) uses those IDs to derive owning scene elements. Tempo has its own timeline timing model.

### Interaction proposal

- Click selects one point. Shift-click toggles membership. Drag empty lane space to select a rectangle, with Shift adding to the selection. Preserve the existing double-click-to-add gesture with a movement threshold. Support Select All on the focused tempo surface and Escape to clear selection or cancel a draft. While a BPM or position field is active, let that input own editing shortcuts.
- Show the selection count and offer Delete for the selected changes. Define Bar 1 protection at exactly tick 0 for canonical integer ticks. Allow it to be selected for BPM edits and outgoing interpolation. Preserve it on deletion. If a drag includes Bar 1, allow a shared BPM delta and suppress the horizontal delta so the selected group retains its spacing.
- Drag selected points by a common tick/BPM delta. Snap the primary point once, then apply its delta. Clamp the common delta at the timeline start or BPM limits. Reject collisions against unselected points atomically and leave the old selection intact. Preview all changes locally and commit once at pointer-up. Escape, pointer cancellation, unmount and stale source keyframes should discard the draft.
- Keep selection ephemeral. Canonical ticks can serve as identities while each tick is unique. Remap the selection after a successful move and reconcile it on undo/redo, disable, scene changes or map replacement. Clear selection when replacing a map even if some new points use the same ticks. Persistent IDs are unnecessary for this scope.
- Keep a single owner for each shortcut within its active surface. The tempo lane currently consumes Delete locally, scene automation registers its own shortcuts in `AutomationLanes`, and [useTimelineNavigation](../src/workspace/panels/timeline/hooks/useTimelineNavigation.ts) routes timeline Delete by active selection target. Verify tempo focus blocks clip, track and scene operations even when the tempo selection is empty. If integrating tempo with frame/zoom or shared shortcut routing, give it an explicit selection target. Include the last tempo point in Fit All for tempo-only projects.

### Command path

The wrappers in [timelineStore](../src/state/timelineStore.ts) use `timeline.setTempoAutomation`, with timing patch and inverse construction in [timingCommands](../src/state/timeline/commands/timingCommands.ts). Put new behavior in the timeline domain. Derive the whole edit from the current map, run one validation pass and publish one timing patch. A deletion loop would rebuild the map and create intermediate undo states. The existing batch setter replaces the full array, and command normalization rounds ticks and keeps the last point on duplicate ticks. Apply collision policy before that normalization. Check for a changed map at commit, especially across a delayed drag or import confirmation. Preserve the existing first-MIDI timing eligibility behavior for successful user edits. Consider making the header's Reset dialog reflect the actual undo behavior since Reset already dispatches through the timing command.

Regression checks belong near `tempoRange.test.tsx` and the timeline command tests. Cover marquee after zoom/pan, a selected vs. unselected drag origin, the base/tick-1 boundary, collision rejection, focus arbitration, cancellation, one-step undo/redo, and stale selections. Defer clipboard support unless needed for the release.

## Linear BPM over musical position

### Feasibility and observable failure

The tempo lane is plotted in ticks against BPM. Make Linear mean a straight line in that plot. Store Hold or Linear on the outgoing segment of a point. Use global BPM from song start up to the first point when no point exists at zero. Hold the final BPM after the last point. A hold-to-ramp boundary uses the BPM of the point at the boundary, and a ramp reaches the next point's exact BPM there. Disabled automation still uses global BPM.

[TempoMapper](../src/core/timing/tempo-mapper.ts) already integrates a `curve: 'linear'` ramp over **seconds**. [tempo-utils](../src/core/timing/tempo-utils.ts) and [TimingManager](../src/core/timing/timing-manager.ts) currently use step math, and `TimingManager.setTempoMap` drops `curve` while copying entries. `setTempoMap(..., 'ticks')` first projects event ticks at constant base tempo. [The resolver](../src/core/timing/tempo-automation-resolver.ts) only computes step timestamps. Adding a field to keyframes and drawing sloped lines would let audio-feature projection, host timing, and playback disagree even when they receive the same map.

For a ramp from 120 to 180 BPM over four quarter notes (3,840 ticks at default PPQ):

| Conversion                                                                        | Beat 2 elapsed | Beat 4 elapsed |
| --------------------------------------------------------------------------------- | -------------: | -------------: |
| BPM linear in ticks                                                               |     0.892574 s |     1.621860 s |
| Current seconds-linear `TempoMapper` with endpoints positioned to span four beats |     0.879216 s |     1.600000 s |
| Current step-based `tempo-utils` given that same seconds-domain ramp map          |     1.000000 s |     1.866667 s |

A second failure occurs when the hold resolver's 2-second endpoint is kept and only `curve: 'linear'` is added. The current mapper then reaches 4,800 ticks at that endpoint, one quarter note later than the authored marker. These examples are large enough to shift recorded note hits, preview synth timing, and exported frames.

### Exact conversion

Let `L` be segment length in quarter notes, `x` the local quarter-note offset, `p` the start BPM and `k = (endBpm - p) / L`. Instantaneous BPM is `p + k*x`. Integrate seconds per quarter note and use the inverse for seconds-to-position. Both operations are constant time within a segment.

```text
elapsedSeconds(x) = (60 / k) * log1p(k * x / p)
quarterNotes(elapsed) = (p / k) * expm1(k * elapsed / 60)
hold or k = 0: elapsedSeconds(x) = 60 * x / p
```

Use positive finite BPM, finite sorted ticks and unique boundaries. Handle an effectively flat segment explicitly, use a bounded local evaluation to absorb boundary roundoff, and keep fractional positions through conversions. Round only where a caller needs a discrete tick. Build cumulative start/end seconds and ticks once per immutable timing revision and binary-search both axes. Test the monotone inverse, continuity of elapsed time, exact marker placement, and behavior before the first and after the last marker. Audit existing negative/preroll behavior before unifying helpers: `TempoMapper` clamps nonpositive positions to zero while `tempo-utils` can extrapolate them.

### Which representation to use

- **Exact timing segments compiled from authored ticks.** Recommended. Keep authored ticks as the source of truth and share one compiled conversion across playback, queries and snapshots. Preserve existing seconds-domain step inputs and any intentional seconds-linear inputs with explicit semantics.
- **Keep the seconds-domain entry list as the internal bridge.** Viable if entries explicitly identify the new curve domain and every reader delegates to the same conversion kernel. For a tick-linear interval with known endpoint seconds and BPM, infer its quarter-note length from the integral. Retaining explicit tick anchors avoids accumulated roundoff at exact note and marker boundaries. Preserve domain metadata across clone, normalization and snapshot paths.
- **Sample to steps internally.** Potential compatibility bridge, with measurable drift and extra segment cost. Error grows with long ramps and dense projects. If used for an interoperability adapter, bound cumulative seconds error and interior error against the exact curve, preserve both endpoints, and keep generated points out of authored automation.

For the exact approach, extend the existing mapper or share its normalization/conversion kernel. Avoid a second independent ramp evaluator. Retain the legacy seconds-map path for old scenes and MIDI source metadata. Consolidate step conversions first with regression tests for boundary behavior, tempo precedence, PPQ and clamping. Enable the new curve when all active consumers can use it. Audit helpers that return a beat duration. Instantaneous `60/BPM` and the mapped duration of the next quarter note diverge on ramps and can also diverge at hold boundaries.

### Consumers and regression traps

#### Store and transport

[timelineTime](../src/state/timelineTime.ts) wraps `tempo-utils`. [timelineShared](../src/state/timeline/timelineShared.ts) syncs the shared `TimingManager`; [transport-coordinator](../src/audio/transport-coordinator.ts) uses that manager. Play, seek, scrub and loop across both ends of a ramp. Test what happens when tempo is edited during playback, including scheduled audio. Ensure one revision reaches both readers.

#### Notes and CC

[timelineSelectors](../src/state/selectors/timelineSelectors.ts) and [note-query](../src/core/timing/note-query.ts) map both note endpoints as absolute ticks and convert query windows back to ticks. [midi-ingest](../src/core/midi/midi-ingest.ts) preserves canonical source ticks. Keep those ticks, clip offsets and regions fixed. Map `offset + noteStart` and `offset + noteEnd` separately and subtract for duration; do the same projection for controller timestamps. The duration of a local beat or tick span depends on where it starts. Test half-open window boundaries and notes spanning a ramp boundary, including trimmed clips, multiple instances of one source, and seek into a sustained note. Check [MIDI preview](../src/audio/__tests__/midi-preview-synth.test.ts) against returned SDK note/CC times. The exported memoized note selector omits project timing from its dependency key and has no current production callers. Update its key if adopting it in this work.

#### Audio placement, features and mixing

[audio-engine](../src/audio/audio-engine.ts) and [offline-audio-mixer](../src/audio/offline-audio-mixer.ts) use timeline timing for placement. Audio source media and trim durations remain seconds-based and playback should preserve the source sample rate and duration. This feature retimes the grid and tick-anchored placement, with no audio stretching. [tempoAlignedViewAdapter](../src/audio/features/tempoAlignedViewAdapter.ts) uses `TempoMapper` for frame projection. Verify projected frames, hop/window operations, waveform bounds, and realtime/offline parity. Refresh timing-dependent projections when only an interpolation mode changes.

#### Render and export

[useRenderLoop](../src/context/visualizer/useRenderLoop.ts) converts directly with `tempo-utils` in places. [useExportLifecycle](../src/context/visualizer/useExportLifecycle.ts) resolves export bounds using timeline conversions. [video-encoding-stage](../src/export/pipeline/video-encoding-stage.ts) passes a timing-manager converter to the offline mixer. [ExportTimingSnapshot](../src/export/timing/export-timing-snapshot.ts) has separate step math and is referenced by `ExportClock`; the current production pipeline should be tested independently of that helper. Freeze a common timing revision for an entire export and verify frame/sample positions, range start away from zero, and parity after a live edit during export.

#### Meter, view and beats

Ruler and grid are tick-based, time readouts are converted, and beat/bar window helpers combine conversions with the project's single time signature. Keep musical ticks and quarter-note semantics stable in 6/8 and 4/4. Include automation-only content in viewport tests.

### SDK 2 and simulation

[TimingApi](../packages/plugin-sdk/src/timing.ts) already promises project-map conversions. Its six conversion methods, `Result` shape, capability gates, and `getTimeSignature()` signature can stay as published. [The plugin host](../src/core/scene/plugins/host-api/plugin-api.ts) uses `createTimingContext`; [definition-runtime](../src/core/scene/runtime/definition-runtime.ts) wraps it for SDK 2. A common host conversion fixes existing binaries without demanding new SDK methods. Keep beat ↔ tick conversion position-independent and keep note/CC timestamps in absolute timeline seconds. Audit built-ins that derive local timing with [scene-element-timing](../src/core/scene/built-ins/scene-element-timing.ts), and document that a converted duration needs an anchor in a variable-tempo project.

[Simulation inputs](../src/core/scene/runtime/simulation-inputs.ts) include the tempo map in authored identity and convert automation at historical sample times. Make interpolation part of semantic timing identity and ensure captured simulation views use the same revision as their note, CC, audio and timing queries. A hold-to-linear edit with the same keyframe ticks and values must invalidate timing-dependent caches and simulation checkpoints. Compare direct seek, sequential play, and strict export from the same scene and timing revision. Test with an existing SDK 2 element calling the host timing methods and querying notes during a ramp, including a conversion round-trip and a note crossing an endpoint.

### Authoring and scene persistence

Use an outgoing per-point mode such as `interpolation?: 'hold' | 'linear'`, with absent mode resolving to Hold. Show the mode on the segment from that point and make its editing scope clear for a group selection. Hide or disable the last point's segment control until a successor exists. Preserve the property on moves/BPM edits; current normalizers and some store actions rebuild points as `{tick, bpm}`. Define insertion/deletion behavior. For example, a deliberate split of a ramp at the sampled BPM should preserve its shape, while deleting an interior point reconnects its neighbors using the left point's mode. Test defaults after reset, import, and disable → enable.

[Document gateway](../src/persistence/document-gateway.ts) captures timeline timing and regenerates the derived map for enabled automation during restore. [The compatibility policy](../docs/current-state.md) requires a new exported schema version and fixture-backed migration for persisted fields. Check the active branch's version table, migration orchestration and tests at implementation time. Some internal migration modules already use later version numbers. Preserve all supported imports, default legacy points to Hold, preserve legacy master maps where applicable, and keep lane visibility and selection out of scene serialization. Update validation and export/import tests, and keep undo/redo and failed scene hydration rollback on the canonical snapshots.

### Numerical acceptance fixture

Use the example above as an independent oracle, with a note from beat 1 to beat 3 and a CC event at beat 2. Expected note-on is 0.4711321426 s, note-off is 1.2738149245 s, and CC is at 0.8925742053 s. Assert scalar and batch conversions, SDK windows, projected feature frames, preview, simulation and export against that fixture. Add descending ramps, near-flat/flat ramps, a one-tick interval, multi-hour arrangements with dense tempo maps, non-default PPQ, tempo-only edits during play, mixed hold/linear segments and exact-boundary cases. For pure converter tests, start with a round-trip tolerance well below one tick (for example, `1e-6` ticks for ordinary-size fixtures). Establish a separate audio sample and video frame budget for end-to-end assertions.

## Importing tempo maps from Ableton Live or FL Studio

### Ableton Live 13 beta

Ableton documents **Export Tempo and Time Signatures** in Export Audio/Video. It writes a MIDI tempo map for the rendered range. The ordinary MIDI clip export is a different path. [Live 13 beta release notes](https://www.ableton.com/en/release-notes/live-13-beta/)

Prefer SMF. Test both a whole song and an export starting mid-ramp. Verify whether the sidecar starts at file tick zero, includes the correct effective initial tempo, and how densely it samples curves. Name the tested Live version in product docs.

### Ableton Live 11/12 and earlier

Ableton's general support article documents tempo-map import and says Live cannot export a tempo map. Its ordinary export instructions describe a single MIDI clip. The Live 13 beta notes document the new sidecar separately. [Tempo map support](https://help.ableton.com/hc/en-us/articles/360003387979-Importing-a-tempo-map) · [MIDI clip export](https://help.ableton.com/hc/en-us/articles/209068169-Understanding-MIDI-files)

Accept a valid SMF produced by an external workflow. For a direct older-Live feature, prototype a narrow, read-only `.als` extractor using versioned fixtures.

### FL Studio

Image-Line documents project MIDI export via Prepare for MIDI export and warns that it replaces channel instruments. The manual does not promise arrangement tempo envelope export. An older forum thread reports missing changes during playback of an export, but the public thread does not establish what events the file contained. [Image-Line export manual](https://www.image-line.com/fl-studio-learning-content/fl-studio-online-manual/html/fformats_save_export.htm) · [Image-Line forum report](https://forum.image-line.com/viewtopic.php?p=1423489)

Inspect actual project-wide exports for successive Set Tempo events before documenting FL Studio as a supported source. Use a disposable project copy for the test. If the exporter omits changes, offer generic SMF input and assess a project-file extractor separately.

### Reuse the current SMF parser

[Standard MIDI Files](https://midi.org/standard-midi-files) carry discrete Set Tempo events (`FF 51`, integer microseconds per quarter note) and time signature events (`FF 58`). SMF contains no interpolation flag for a tempo curve. A dense imported step sequence therefore belongs in Hold mode by default. Guessing ramps from successive values can alter beat times.

The current [MIDI parser](../src/core/midi/midi-parser.ts) collects tempo events across tracks, seeds 120 BPM at tick zero, sorts events and keeps the last at each source tick. Its internal origin is currently song tick zero (`earliestNoteTime = 0`) despite legacy trim comments. It returns a seconds map through an untyped field and only exposes the first meter event as a time signature. [useMidiImport](../src/workspace/panels/timeline/hooks/useMidiImport.ts) prompts for tempo import when the seconds map has more than one entry, inverts it back to ticks, and then attempts to add MIDI tracks. The current track flow also applies first-MIDI BPM/meter eligibility separately. A singleton Set Tempo event and a synthetic fallback are indistinguishable in the map alone. A tempo-only path should use explicit tempo metadata and avoid creating an empty clip or invoking the first-MIDI heuristic.

I ran the current parser on conductor-only SMF 1 files at PPQ 480. No explicit event yielded one synthetic 120 BPM entry, an explicit 100 BPM event at zero also yielded exactly one entry, and explicit 100 → 120 BPM events one quarter note apart yielded two entries at 0 and 0.6 s. All three parsed successfully with zero playable tracks. The test isolates the existing UI routing and the lack of explicit-event metadata from basic parser capability.

- Return typed, absolute source-tick tempo events and source PPQ from the existing parser. Distinguish explicit events from the default. Convert each event directly with `round(sourceTick * CANONICAL_PPQ / sourcePPQ)`, without editor quantization or a seconds round-trip. For a first explicit event after tick zero, preserve the 120 BPM default up to that event when importing from file start. If there are no explicit events, show that no tempo map was found and leave the scene as it is.
- Support PPQ-based SMF 0 and 1 first, including a conductor-only track, no note tracks, and one explicit tempo at zero. Explain unsupported inputs without mutating timing. The parser treats SMPTE division as PPQ 24 for its existing clip workflow. The tempo-only entry point needs the real division type to reject that approximation, and SMF 2 has independent sequences that cannot be combined into one global map by default.
- Define duplicate policy for cross-track conflicts and canonical rounding collisions. Retain deterministic ordering and report discarded/conflicting values. Parser import has a BPM ceiling and the timing command clamps BPM to 1–999; surface unsupported events and avoid silently changing the file's intended timing. Render dense imports with a viewport-aware path and evaluate performance with thousands of points.
- Put **Import tempo map…** by the Tempo map header. Preview the file's explicit change count, initial BPM, range and any dropped events. Default to replacing from project start with an explicit confirmation on an existing map, including disabled points. Apply once through the timing command so undo restores the whole map. A tempo map edit can change the wall-clock alignment of existing tick-anchored media. For a bounce from a selected DAW range, require a clear placement anchor if supporting an offset; the sidecar's original arrangement position needs verification.
- Treat changing meter as a separate limitation. Import BPM values in quarter-note units regardless of meter. Explain that the project meter is static if meter changes are present in the file. If offering import of a single meter, make it explicit. Avoid embedding later meter events in tempo keyframes.
- Keep merge out of the initial tempo-only flow unless there is a clear use case. The existing combined MIDI import keeps existing points at colliding ticks. With ramps, inserting an imported point between two existing points can change the neighboring segment's shape. Define range anchors, collision precedence, and neighboring interpolation before adding a merge or paste-at-playhead mode. For combined note/map import, test cancel and partial failure handling, since the hook currently applies separate timing commands before track creation.

### Native file feasibility

- **Ableton `.als`** is the stronger direct-import candidate if older Live support matters. Community research shows gzip XML, a main/master track tempo parameter with a manual value, an automation-target ID and matching envelope, beat-positioned float events, a negative-time initialization sentinel, and optional curve control points. Find the envelope by target reference and test schema variation, default-only sets, automation override state and duplicates. Sample curved segments only after checking against an actual Live bounce or tempo sidecar. Limit file and decompressed size, parse locally, and read tempo data without loading samples, devices or MIDI clips. Treat the community parsers as format evidence and check licensing before reusing code. [dawtool Ableton parser](https://github.com/offlinemark/dawtool/blob/master/dawtool/daw/ableton.py) · [Live Set format notes](https://github.com/vividfeverdreams/ableton-warp-grid/blob/main/references/als-format.md)
- **FL Studio `.flp`** involves project PPQ, initial tempo and tempo-target links, automation clip values mapped through min/max and possibly custom formulas, and placement, trimming, overlaps and shapes in the chosen Playlist arrangement. Tempo can also be recorded as pattern event automation. Extracting points from the first automation channel would be insufficient. PyFLP and flpkit show that part of the data is readable, but neither reference establishes end-to-end extraction of an arrangement's effective tempo. Require actual versioned projects with known results before taking on a native importer. [FL Studio tempo controls](https://www.image-line.com/fl-studio-learning-content/fl-studio-online-manual/html/toolbar_panels.htm) · [Automation clips](https://www.image-line.com/fl-studio-learning-content/fl-studio-online-manual/html/playlist_automationclip.htm) · [PyFLP](https://github.com/demberto/PyFLP) · [flpkit](https://github.com/clarkipeng/flpkit)

### DAW fixture recipe

Create an original test arrangement with an initial 120 BPM, a jump to 90 BPM, a four-quarter-note rise to 150 BPM, and a meter change to 6/8. Put isolated click transients or MIDI note markers at known beats, including after the last tempo event. Export the full arrangement and a range starting inside the ramp. Record the DAW version and export mode, then inspect raw PPQ, track count, distinct Set Tempo and Time Signature events, origin and final event. Import the tempo sidecar by itself and compare predicted marker times against the unwarped audio bounce at each marker. Repeat on FL Studio with a tempo Automation Clip and with pattern event automation. Record exporter omissions distinctly from MVMNT parser errors. Use hand-written SMF fixtures for CI so tests can cover metadata-only input without a DAW installation.

## Suggested implementation order

1. Bulk select/delete/move with validation in the timing command path. Verify focus and history using existing holds.
2. Add typed SMF tempo events and a tempo-only import entry. Validate a Live 13 sidecar as soon as an export is available. Let measured FL Studio behavior drive the decision on whether its workflow needs a converter.
3. Unify timing conversions and lock step-map parity across store, SDK, transport, audio features and export. Add the analytic ramp fixture and benchmark large maps.
4. Add ramp authoring and the scene migration once the same fixture passes through all active timing consumers. Document interpolation and DAW version support alongside the shipped features.
