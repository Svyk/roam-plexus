import { createLifecycle, sweepExtensionDom } from "./lifecycle.js";
import { applyHotkeysToCommands, matchesSpec, parseCustomKeys, resolveKey } from "./model/keymap.js";
import { openShortcuts } from "./packs/shortcuts.js";
import { movedActions, parsePins } from "./model/selection-bar-tools.js";
import { defaultSelectionActions } from "./model/selection-actions.js";
import { HOTKEYS, SETTING_IDS, createSettingsPanel, hotkeyFor, initializeSettings, readSettings, setRefOverride, setRegionGallery, writeSetting } from "./settings.js";
import { createRoamHost } from "./host/roam.js";
import * as native from "./host/native.js";
import { createCropCache, cropKey, png2xKey } from "./host/cache.js";
import { createColdRenderer } from "./host/cold-render.js";
import { createWebImages } from "./host/web-images.js";
import { createToaster } from "./view/toast.js";
import { baseZIndex, createEditorToolbar, installBackKey } from "./view/toolbar.js";
import { PENS_CHANGE_EVENT } from "./model/pen-tools.js";
import { createEmbedOverlay, installEmbedF2, installNestedOpen } from "./view/embeds.js";
import { installRefLines } from "./view/ref-lines.js";
import { installRegionSync } from "./view/region-sync.js";
import { installConflictGuard } from "./host/conflict-guard.js";
import { cardTexts } from "./model/ref-lines.js";
import { createCanvasBacklinks } from "./view/backlinks.js";
import { createPresenter } from "./view/present.js";
import { installCanvasPaste } from "./view/canvas-paste.js";
import { installCanvasLinkPaste, matchingRegion, regionSpecFor, selectionShape } from "./view/paste.js";
import { createRegionRefRenderer, resolveRegionTarget } from "./view/regionref.js";
import { createRenderRef } from "./render-ref.js";
import { createDiscovery } from "./view/discover.js";
import { createRegionGalleryRenderer } from "./view/region-gallery.js";
import { createGalleryData } from "./host/region-gallery-data.js";
import { galleryString, matchRegions, parseGalleryFilter } from "./model/region-gallery.js";
import { createSketchLogRenderer } from "./view/sketch-log.js";
import { createSketchLogData } from "./host/sketch-log-data.js";
import { SKETCH_LOG_STRING, formatDailyTitle } from "./model/sketch-log.js";
import { createRegionDeck, prefillPageFilter } from "./view/region-deck.js";
import { openFormPrompt } from "./view/form-prompt.js";
import { startOutlineMarks } from "./view/outline-marks.js";
import { applyRegionGalleries } from "./view/gallery.js";
import { rawText } from "./model/raw-text.js";
import { createSettingsNotifier, settingKey } from "./settings-notify.js";
import { focusKeptIds, todoKeptIds, showFocusVeil, showTodoVeil, showSpotlight } from "./view/spotlight.js";
import { cardsFromQuery, cardsFromChildren } from "./query-cards.js";
import { relationPlan } from "./relations.js";
import { lockName, withLock } from "./host/locks.js";
import { createHoverPreview } from "./view/hover-preview.js";
import { clearLinkTooltip, installLinkInterception, linkClickDecision, navigateToTarget } from "./host/links.js";
import { API_EVENTS, createPublicApi, createSceneRegistry, installPublicApi, createSceneNotifier, uninstallPublicApi } from "./api.js";
import { createPlexusExtensionTools, installPlexusExtensionTools } from "./extension-tools.js";
import { createMindMap } from "./view/mindmap.js";
import { createMmWriter } from "./host/mmwrites.js";
import { roamTexOf } from "./host/roam-katex.js";
import { latexEngine } from "./model/latex-api.js";
import { createWriteGuard } from "./host/guard.js";
import { createPackEnv, createEditorEvents } from "./packs/env.js";
import { exportWithOptions } from "./packs/options.js";
import { clipFromHighlight } from "./packs/clip.js";
import { penControls } from "./packs/pens.js";
import { packCommands, packSetups } from "./packs/registry.js";
import { PALETTE_LABEL } from "./model/browse-anywhere.js";
import { createSnapshotScheduler, createSnapshotStore, planRestore } from "./host/snapshots.js";
import { removeOldVersions } from "./host/version-prune.js";
import { nestedDrawingUids } from "./host/nested.js";
import { openRestoreDialog } from "./view/restore-dialog.js";
import { openVersionDiff } from "./view/version-diff.js";
import { openChartDialog } from "./view/chart-dialog.js";
import { createOutlineActions } from "./actions-outline.js";
import { createTemplateActions } from "./actions-templates.js";
import { createArrangeActions } from "./actions-arrange.js";
import { createFlipCardActions } from "./actions-flip.js";
import { flipBackOf } from "./model/flip-draw.js";
import { createFlipLayer } from "./view/flip-layer.js";
import { createLaneRegionMaker } from "./lane-regions.js";
import * as camera from "./host/camera.js";
import { createRegionsLayer } from "./view/regions-layer.js";
import { createPinChipsLayer } from "./view/pin-chips-layer.js";
import { createHeatRunner } from "./view/heat-run.js";
import { mountMinimap } from "./view/minimap.js";
import { startFsSidebar } from "./host/fs-sidebar.js";
import { mountFsCorner, createSidebarRestore } from "./host/fs-corner.js";
import { inRightSidebar, SIDEBAR_SELECTOR } from "./model/fs-sidebar.js";
import { installRegionLanding } from "./view/landing.js";
import { auditOpenTarget, openAuditDialog } from "./view/audit-dialog.js";
import { createMeasurer } from "./host/measure.js";
import { createActions } from "./actions.js";
import { nameOfDrawing } from "./model/drawing-name.js";
import { paintDrawingName } from "./view/drawing-name.js";
import { clearImageMemo } from "./host/image-source.js";
import { createLinkSuggest, installSuggestAutoAttach } from "./view/link-suggest.js";
import { installCanvasMenu, installRoamMenus, plexusCanvasItems } from "./view/context-menus.js";
import { openCaptionPrompt } from "./view/caption-prompt.js";
import { openSettingsDialog } from "./view/settings-dialog.js";
import { openEmbedPicker } from "./view/embed-picker.js";
import { openCommandList } from "./view/command-list.js";
import { openDrawingGallery } from "./view/drawing-gallery.js";
import { openFrameList } from "./view/frame-list.js";
import { mountBreadcrumb } from "./view/tray.js";
import { showBackChip } from "./view/back-chip.js";
import { createCrumbController } from "./host/crumb-nav.js";
import { installRefPaste } from "./view/paste.js";
import { installNoteTool } from "./view/note-tool.js";
import { createHotkeyRunner, installHotkeyGuard } from "./view/hotkeys.js";
import { installCardKeys } from "./view/cardkeys.js";
import { createCropPopover } from "./view/crop-popover.js";
import { collectAnchors } from "./model/cardnav.js";
import { geometryKey, parseRegion, serializeRegion } from "./model/region.js";
import { createDock } from "./view/dock.js";
import { installRoamDrop } from "./view/drop.js";
import { dropModsOf, linkModsOf } from "./model/link-mods.js";
import { installTextLinks } from "./view/text-links.js";
import { decorateEmptyDrawing, removeEmptyDrawingCards } from "./view/empty-drawing.js";
import { isDrawingBlock } from "./model/ref-carrier.js";
import { parseEmbedRef } from "./model/embeds.js";
import { relinkElements } from "./model/embed-modes.js";
import { openLinkRef } from "./host/link-open.js";
import { taggedElementIds } from "./model/carry.js";
import { elementBounds, viewportToScene } from "./model/scene.js";
import { isHostDark, motionOk, resetThemeMemo } from "./host/theme.js";
import { LOCK_ACTION_NAMES, applyCanvasPrefs, captureView, copyText, diagnosticsText, restoreAutomaticView, runNamedAction, shouldReapplyTheme, syncGeneration } from "./host/canvas-prefs.js";
import { regionLabel, drawingTitleOf, imageAltAt, isImageKind } from "./model/label.js";
import { commandsWithCompass, compassApi, compassTarget } from "./model/compass.js";
import { selectionSummary } from "./model/command-rank.js";
import { healStaleTextEdit } from "./host/stale-edit.js";
import { registerBuiltinLibrary } from "./model/library-store.js";
import { adaptStarterModule } from "./model/starter-adapter.js";
import * as starterLibraryModule from "./model/starter-library.js";

let activeLifecycle = null;

const THUMB_WIDTHS = [160, 480];
const THUMB_WARM_DELAY_MS = 1500;
const REFRESH_DEBOUNCE_MS = 300;
// Settings an open drawing's flip layer reads for its badges and attribute chips.
const FLIP_REFRESH_KEYS = new Set(["flipBack", "cardAttribute"]);
export const FLIP_TO_DRAWING_LABEL = "Plexus: Flip note to drawing";
const LAYER_REFRESH_MS = 200;
const DOCK_SETTLE_MS = 150;
// Toolbar preset ids -> model/frames.js preset keys; toolbar layout kinds -> LAYOUTS keys.
const TOOLBAR_PRESETS = { a4: "A4", letter: "Letter", "16:9": "16:9", "4:3": "4:3", "1:1": "1:1", mobile: "Mobile" };
const presetOf = (id) => TOOLBAR_PRESETS[id] ?? id;
const LAYOUT_KINDS = { "2x2": "grid", strip: "strip" };

const EMIT_TYPES = new Set(API_EVENTS);

function createEmitter() {
  const listeners = new Map();
  return {
    on(type, cb) {
      if (!EMIT_TYPES.has(type) || typeof cb !== "function") return;
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(cb);
    },
    off(type, cb) { listeners.get(type)?.delete(cb); },
    has(type) { return (listeners.get(type)?.size ?? 0) > 0; },
    emit(detailOrType, maybeDetail) {
      const typed = typeof detailOrType === "string";
      const type = typed ? detailOrType : "change";
      const detail = typed ? maybeDetail : detailOrType;
      const results = [];
      for (const cb of [...(listeners.get(type) ?? [])]) {
        try { results.push(cb(detail)); }
        catch (error) { console.error("[plexus] listener failed", error); }
      }
      return results;
    },
    clear() { listeners.clear(); },
  };
}

function versionFlagTarget() {
  return globalThis.window ?? globalThis;
}

function isPaletteChord(event) {
  const key = event?.key;
  if (typeof key !== "string" || key.toLowerCase() !== "p") return false;
  return (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
}

function isAltShiftChord(event, code) {
  if (!event || event.isComposing || event.repeat) return false;
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return false;
  return event.code === code;
}

const isMindMapChord = (event) => isAltShiftChord(event, "KeyM");

// Roam clears the scene before unmount. Sync while the minimize click still has the elements, then let that click close.
export function holdMinimizeClose({ outer, sync, timeoutMs = 8000 } = {}) {
  if (!outer?.addEventListener) return () => {};
  let pass = false;
  let pending = null;
  let fired = false;
  const hitOf = (event) => {
    const hit = event?.target?.closest?.(".bp3-icon-minimize");
    if (!hit || !outer.contains?.(hit)) return null;
    return hit;
  };
  const onEvent = (event) => {
    const hit = hitOf(event);
    if (!hit) return;
    if (pass) return;
    if (fired) {
      const still = outer.isConnected !== false && outer.classList?.contains?.("full-screen");
      if (!(event.type === "pointerdown" && still)) {
        event.preventDefault?.();
        event.stopPropagation?.();
        return;
      }
      fired = false;
    }
    event.preventDefault?.();
    event.stopPropagation?.();
    if (pending) return;
    let timer;
    const cap = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); });
    const run = Promise.resolve().then(() => sync?.()).catch((error) => {
      console.warn("[plexus] close sync failed", error);
    });
    pending = Promise.race([run, cap]).finally(() => {
      clearTimeout(timer);
      fired = true;
      pass = true;
      try { hit.click?.(); }
      catch (error) { console.warn("[plexus] minimize failed", error); }
      pass = false;
      pending = null;
    });
  };
  for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) outer.addEventListener(type, onEvent, true);
  return () => {
    for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) outer.removeEventListener(type, onEvent, true);
  };
}

// Roam's keydown walk costs about 0.055 ms per palette entry. Register for the open palette, then drop.
// chords: [{ code, run(event) }] for more Alt+Shift keys that work while the palette entries are dropped; a run that
// returns false lets the key through.
export function attachLazyPalette({ doc, palette, lifecycle, commands, onMindMap, matchMindMap, chords = [] }) {
  if (!palette?.addCommand || !palette?.removeCommand) throw new TypeError("A command palette is required");
  let paletteOn = false;
  let activeCommands = [];
  const currentCommands = () => (typeof commands === "function" ? commands() : commands);
  const enable = () => {
    if (paletteOn || lifecycle.disposed) return [];
    paletteOn = true;
    activeCommands = currentCommands();
    return activeCommands.map((command) => {
      try {
        const added = palette.addCommand(command);
        if (added?.then) added.catch((error) => console.warn("[plexus] command", error));
        return added;
      } catch (error) {
        console.warn("[plexus] command", error);
        return null;
      }
    });
  };
  const disable = () => {
    if (!paletteOn) return;
    paletteOn = false;
    for (const command of activeCommands) {
      try { palette.removeCommand({ label: command.label }); } catch { /* already gone */ }
    }
    activeCommands = [];
  };
  const refresh = () => {
    if (!paletteOn || lifecycle.disposed) return;
    disable();
    enable();
  };
  const releaseIfClosed = () => {
    if (!paletteOn || doc?.querySelector?.(".rm-command-palette")) return;
    disable();
  };
  const first = enable();
  if (typeof doc?.addEventListener === "function") {
    lifecycle.event(doc, "keydown", (event) => {
      if (inRightSidebar(event.target)) return;
      if (isPaletteChord(event)) enable();
      else if ((matchMindMap ? matchMindMap(event) : isMindMapChord(event)) && onMindMap?.(event) !== false) {
        event.preventDefault?.();
        event.stopImmediatePropagation?.();
      } else {
        const chord = chords.find((c) => (c.match ? c.match(event) : isAltShiftChord(event, c.code)));
        if (chord && chord.run(event) !== false) {
          event.preventDefault?.();
          event.stopImmediatePropagation?.();
        }
      }
    }, true);
    lifecycle.event(doc, "keyup", () => { if (paletteOn) setTimeout(releaseIfClosed, 0); }, true);
    lifecycle.event(doc, "pointerup", () => { if (paletteOn) setTimeout(releaseIfClosed, 0); }, true);
    const timerBox = { id: 0 };
    let cancelled = false;
    lifecycle.add(() => { cancelled = true; clearTimeout(timerBox.id); });
    Promise.all(first.map((item) => Promise.resolve(item))).then(() => {
      if (cancelled || lifecycle.disposed) return;
      timerBox.id = setTimeout(releaseIfClosed, 0);
    });
  }
  lifecycle.add(disable);
  return { refresh };
}

export async function onload({ extensionAPI, extension, openCommandList: openList = openCommandList }) {
  if (!extensionAPI) throw new TypeError("Roam did not provide extensionAPI");
  if (activeLifecycle) await activeLifecycle.dispose();

  const lifecycle = createLifecycle();
  activeLifecycle = lifecycle;
  try {
    const flagTarget = versionFlagTarget();
    let installReady = null;
    flagTarget.__ROAM_PLEXUS_VERSION = extension?.version || "development";
    lifecycle.add(() => { delete flagTarget.__ROAM_PLEXUS_VERSION; });
    lifecycle.add(registerBuiltinLibrary({
      ...adaptStarterModule(starterLibraryModule),
      version: extension?.version || "development",
    }));

    await initializeSettings(extensionAPI);
    let refreshTimer = null;
    let refreshAll = () => {};
    let settingsNotifier = null;
    let minimapRefresh = () => {};
    let flipRefresh = () => {};
    const scheduleRefresh = () => {
      try { flipRefresh(); } catch (error) { console.warn("[plexus] flip refresh failed", error); }
      try { minimapRefresh(); } catch (error) { console.warn("[plexus] minimap refresh failed", error); }
      if (refreshTimer != null) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        try { refreshAll(); } catch (error) { console.warn("[plexus] refresh failed", error); }
      }, REFRESH_DEBOUNCE_MS);
    };
    lifecycle.add(() => { if (refreshTimer != null) clearTimeout(refreshTimer); refreshTimer = null; refreshAll = () => {}; });
    await lifecycle.settingsPanel(extensionAPI, createSettingsPanel({ onChange: () => { scheduleRefresh(); settingsNotifier?.(); } }));
    const getSettings = () => readSettings(extensionAPI);
    const getCustomKeys = () => parseCustomKeys(getSettings().customKeys);
    let toolbarRefresh = () => {};
    let settingsRefreshShortcuts = () => {};
    // Re-read on each use. Compass can load or unload while Plexus is already running.
    const compassReady = () => {
      if (getSettings().compass === false) return null;
      return compassApi(globalThis.window) || compassApi(globalThis.document?.defaultView) || null;
    };

    let actions = null;
    let packParts = null;
    let toolbarPens = null;
    let citeBacklinks = null;
    let audit = null;
    let toggleLayer = null;
    let backCommand = null;
    let showDockParent = null;
    let tools = null;
    let mountedApp = null;
    const packEditorEvents = createEditorEvents();
    const hotkeyHandlers = {};
    const runHotkey = createHotkeyRunner({ handlers: hotkeyHandlers, getApp: () => mountedApp?.() ?? null });
    let commandZ = () => 0;
    let openSettings = () => console.warn("[plexus] unavailable outside Roam: settings");
    let openGallery = () => console.warn("[plexus] unavailable outside Roam: drawingGallery");
    let openFrames = () => console.warn("[plexus] unavailable outside Roam: frameList");
    let galleryHandle = null;
    let frameListHandle = null;
    let showInCompass = () => console.warn("[plexus] unavailable outside Roam: showInCompass");
    let runFocusMode = () => console.warn("[plexus] unavailable outside Roam: focusMode");
    let runShowTag = () => console.warn("[plexus] unavailable outside Roam: showTag");
    let runTodoMode = () => console.warn("[plexus] unavailable outside Roam: todoMode");
    let runEmbedQuery = () => console.warn("[plexus] unavailable outside Roam: embedQuery");
    let runEmbedChildren = () => console.warn("[plexus] unavailable outside Roam: embedChildren");
    let runLinkSelected = () => console.warn("[plexus] unavailable outside Roam: linkSelected");
    let runFilterTag = () => console.warn("[plexus] unavailable outside Roam: filterTag");
    let runHeat = () => console.warn("[plexus] unavailable outside Roam: heat");
    let runHeatOff = () => console.warn("[plexus] unavailable outside Roam: heatOff");
    let runLockAction = () => console.warn("[plexus] unavailable outside Roam: lock");
    let runDiagnostics = () => console.warn("[plexus] unavailable outside Roam: diagnostics");
    let runInsertGallery = () => console.warn("[plexus] unavailable outside Roam: insertGallery");
    let runInsertSketchLog = () => console.warn("[plexus] unavailable outside Roam: insertSketchLog");
    let runPresentRegions = () => console.warn("[plexus] unavailable outside Roam: presentRegions");
    let clipHighlight = () => console.warn("[plexus] unavailable outside Roam: clipHighlight");
    const doc = globalThis.document;
    const api = globalThis.roamAlphaAPI;
    if (doc && api) {
      const host = createRoamHost({ api });
      const settings = getSettings();
      const generationState = syncGeneration(doc.defaultView?.localStorage, extension?.version || "development");
      const cache = createCropCache({
        graph: host.graphName(),
        persist: settings.cacheOnDisk && !host.isEncrypted(),
        limitBytes: settings.cacheLimitMb * 2 ** 20,
        maxAgeDays: settings.cacheRetentionDays,
        generation: generationState.generation,
      });
      lifecycle.add(() => cache.dispose());
      const cold = createColdRenderer({ api, doc, getDrawing: (uid) => host.drawing(uid), webImages: createWebImages() });
      lifecycle.add(() => cold.dispose());
      const toaster = createToaster({ doc });
      lifecycle.add(() => toaster.dispose());
      // Compass draws under the full-screen editor, so the same minimize click that link navigation uses has to finish first.
      const CLOSE_WAIT_MS = 3000;
      async function closeFullScreenEditor() {
        const editor = native.activeEditor(doc);
        if (!editor) return true;
        try { editor.outer?.querySelector?.(".bp3-icon-minimize")?.click?.(); }
        catch (error) { console.warn("[plexus] minimize failed", error); }
        const end = Date.now() + CLOSE_WAIT_MS;
        while (!lifecycle.disposed && native.activeEditor(doc)) {
          if (Date.now() >= end) return false;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return !lifecycle.disposed && !native.activeEditor(doc);
      }
      async function openUidInCompass(uid) {
        if (lifecycle.disposed) return false;
        if (getSettings().compass === false) {
          toaster.show("Compass is off in Plexus settings.");
          return false;
        }
        if (!uid) return false;
        if (!compassReady()) {
          toaster.show("Compass is not loaded");
          return false;
        }
        if (native.activeEditor(doc)) {
          const closed = await closeFullScreenEditor();
          if (!closed) {
            if (!lifecycle.disposed) toaster.show("Could not close the drawing");
            return false;
          }
        }
        if (lifecycle.disposed) return false;
        const compass = compassReady();
        if (!compass) {
          toaster.show("Compass is not loaded");
          return false;
        }
        try { compass.open(uid); return true; }
        catch (error) { console.warn("[plexus] compass open failed", error); return false; }
      }
      showInCompass = async (ctx) => {
        if (!compassReady()) return;
        const editor = native.activeEditor(doc);
        const drawingUid = editor?.drawingUid || null;
        const focusedUid = ctx?.focusedUid || null;
        let pageUid = null;
        if (!compassTarget({ drawingUid, focusedUid })) {
          try { pageUid = await host.openPageUid(); }
          catch (error) { console.warn("[plexus] compass page failed", error); pageUid = null; }
        }
        const uid = compassTarget({ drawingUid, focusedUid, pageUid });
        if (!uid) {
          toaster.show("Nothing to open in Compass");
          return;
        }
        await openUidInCompass(uid);
      };
      const emitter = createEmitter();
      lifecycle.add(() => emitter.clear());
      const toolbar = createEditorToolbar({
        doc,
        onAreaRegion: () => actions.createAreaRegion(),
        onImageRegion: () => actions.createImageRegion(),
        onEmbed: () => actions.insertEmbedFromClipboard(),
        onEmbedPicker: () => openPicker(),
        onNote: () => mounted?.noteTool?.arm(),
        onPresent: () => actions.presentDrawing(),
        canPresent: () => actions.hasFrames(),
        onAddFrame: (preset) => actions.addFrame({ preset: presetOf(preset) }),
        onReformatFrame: (preset) => actions.reformatFrame({ preset: presetOf(preset) }),
        canReformat: () => !!actions.selectedFrameId(),
        onMakeSlide: () => actions.makeSlide(),
        onLayout: (kind, preset) => actions.addFrameLayout({ kind: LAYOUT_KINDS[kind] ?? kind, preset: presetOf(preset) }),
        onMindMap: () => actions.startMindMap().catch((error) => console.warn("[plexus] mind map failed", error)),
        onToggleRegions: () => toggleRegionsLayer(),
        regionsVisible: () => !!mounted?.layer?.visible(),
        onToggleDock: () => toggleDock(),
        dockOpen: () => !!mounted?.dock?.isOpen(),
        dockInset: () => {
          const dock = mounted?.dock;
          return dock?.isOpen() && dock.mode() === "overlay" ? dock.el.getBoundingClientRect().width : 0;
        },
        onBack: () => goBack(),
        canBack: () => (mounted?.history?.size() ?? 0) > 0,
        settings: () => getSettings(),
        runCommand: (id) => commandList.find((c) => c.id === id)?.run({}),
        // A drawing open at load mounts the bar before the command list exists; Browse and Tools are core packs.
        hasCommand: (id) => {
          try { return commandList.some((c) => c.id === id); } catch { return true; }
        },
        onCommands: () => openCommandList(),
        penSlots: () => toolbarPens?.toolbarSlots() ?? [],
        activePen: () => {
          const ed = native.activeEditor(doc);
          return ed ? (toolbarPens?.active(ed) ?? null) : null;
        },
        onPenClick: (penId) => {
          const ed = native.activeEditor(doc);
          if (ed) toolbarPens?.apply(ed, penId);
        },
        onPenChange: (penId) => {
          const ed = native.activeEditor(doc);
          if (ed) return toolbarPens?.changeSlot(ed, penId);
        },
        onPenEdit: (penId) => {
          const ed = native.activeEditor(doc);
          if (ed) return toolbarPens?.editPen(ed, penId);
        },
        onPenRemove: (penId) => toolbarPens?.removeSlot(penId),
      });
      lifecycle.add(() => { toolbarRefresh = () => {}; toolbar.dispose(); });
      toolbarRefresh = () => toolbar.refresh();
      lifecycle.add(defaultSelectionActions.add((ctx) => movedActions({
        elements: ctx?.elements,
        edit: { can: () => actions?.canEditEmbed(), run: () => actions.editEmbed() },
        frame: { can: () => actions?.isFrameSelected(), run: () => actions.createFrameRegion() },
        crop: { can: () => actions?.hasCroppedImageSelected(), run: () => actions.regionFromCrop() },
      })));
      const guard = createWriteGuard({
        toaster,
        isActive: (app, uid) => {
          const editor = native.activeEditor(doc);
          return editor?.app === app && editor.drawingUid === uid;
        },
      });
      lifecycle.add(() => guard.dispose());
      const measurer = createMeasurer({ doc });
      packParts = { guard, toaster, measure: measurer.measure, host };
      // The snapshot store is created before the unmount lifecycle entry, so its dispose runs after the final unmount put.
      const snapshotStore = createSnapshotStore({
        idb: doc.defaultView?.indexedDB ?? globalThis.indexedDB,
        keyRange: doc.defaultView?.IDBKeyRange ?? globalThis.IDBKeyRange,
        graphName: host.graphName(),
        isEncrypted: host.isEncrypted(),
      });
      lifecycle.add(() => snapshotStore.dispose());
      packParts.saveVersion = (drawingUid, elements, label) => (snapshotStore.isEnabled() ? snapshotStore.put(drawingUid, elements, label) : false);
      let mounted = null;
      const scenes = createSceneRegistry({
        native,
        doc,
        guard,
        measure: measurer.measure,
        brackets: () => getSettings().linkBrackets,
        beforeBulk: (app, uid, label) => { if (mounted?.app === app && mounted.uid === uid) mounted.scheduler?.snapshotNow(label); },
      });
      lifecycle.add(() => scenes.dispose());
      mountedApp = () => mounted?.app ?? null;
      let layerOn = false;
      const toggleRegionsLayer = () => {
        layerOn = !layerOn;
        const layer = mounted?.layer;
        if (layer) { if (layerOn) layer.show(); else layer.hide(); }
        toolbar.refresh();
        return layerOn;
      };
      // The dock is remembered like layerOn: a new mount reopens it, the close button clears it, unmount keeps it.
      let dockOn = false;
      const placeToolbar = () => { toolbar.refresh(); toolbar.place(); later(() => toolbar.place(), DOCK_SETTLE_MS); };
      const openDock = () => {
        const current = mounted;
        if (!current?.uid || !current.outer || current.dock?.isOpen()) return null;
        const dock = createDock({
          doc, api, app: current.app, containerEl: current.el, outerEl: current.outer, drawingUid: current.uid, zIndex: current.z,
          width: getSettings().dockWidth,
          onWidth: (w) => { writeSetting(extensionAPI, SETTING_IDS.dockWidth, String(w)); placeToolbar(); },
          onClose: () => {
            if (current.dock === dock) current.dock = null;
            dockOn = false;
            placeToolbar();
          },
          parentOf: (uid) => host.parentOf(uid),
          onNavigate: ({ target, sidebar } = {}) => {
            if (!navigateToTarget({ api, containerEl: current.el, target, sidebar: !!sidebar })) return;
            if (!sidebar) navigatedAt = Date.now();
            hover.hide();
            if (sidebar) toaster.show("Opened in sidebar");
          },
          addBlock: (rootUid) => actions.addOutlineBlock(rootUid),
          toast: (message) => toaster.show(message, { kind: "error" }),
        });
        current.dock = dock;
        dockOn = true;
        placeToolbar();
        return dock;
      };
      const toggleDock = () => {
        const dock = mounted?.dock;
        if (dock?.isOpen()) { dock.close(); return false; }
        return !!openDock();
      };
      const goBack = async () => {
        const current = mounted;
        if (!current?.history) return false;
        return current.history.back(current.app, { animate: motionOk(doc, getSettings().animation), doc });
      };
      let regionref = null;
      const zIndexFor = (el) => {
        const outer = el?.closest?.(".excalidraw-outer-container");
        if (outer) return baseZIndex(doc, outer);
        const z = Number.parseInt(doc.defaultView?.getComputedStyle?.(el)?.zIndex, 10);
        return Number.isFinite(z) ? z : 1000;
      };
      commandZ = () => { const editor = native.activeEditor(doc); return editor ? zIndexFor(editor.el) : 0; };
      const presenter = createPresenter({ doc, api, host });
      lifecycle.add(() => presenter.dispose());
      const mmWriter = createMmWriter({ api, graph: host.graphName() });
      const createLaneRegions = createLaneRegionMaker({ host, emit: (detail) => emitter.emit(detail) });
      const mindmap = createMindMap({ doc, api, writer: mmWriter, measurer, native, toaster, guardedWrite: guard.guardedWrite, getTagColors: () => getSettings().mmTagColors, zIndexFor: (outer) => (outer ? baseZIndex(doc, outer) : 1000), createLaneRegions, getOverrides: getCustomKeys, getMathEngine: () => latexEngine(doc.defaultView, { roam: roamTexOf(doc.defaultView, api), choice: getSettings().texRenderer }), getSettings });
      lifecycle.add(() => mindmap.dispose());
      const flipCard = createFlipCardActions({
        doc, native, host, api, toaster, guard,
        getLayer: () => mounted?.flip ?? null,
        getBackTemplate: () => getSettings().cardBackTemplate,
      });
      const getFlipLayer = () => mounted?.flip ?? null;
      actions = createActions({
        host,
        native,
        flipCard,
        getFlipLayer,
        cache,
        cold,
        toaster,
        spotlight: showSpotlight,
        getSettings,
        doc,
        api,
        emit: (detail) => emitter.emit(detail),
        clipboard: globalThis.navigator?.clipboard,
        openPrompt: openCaptionPrompt,
        presenter,
        mindmap,
        getEmbedOverlay: () => mounted?.overlay ?? null,
        measure: measurer.measure,
        ensureFonts: measurer.ensureFonts,
        refreshRegion: (uid, opts) => regionref?.refreshRegion(uid, opts),
        guard,
        motionOk,
        viewHistory: (app) => (mounted?.app === app ? mounted.history : null),
        onDrawingName: (uid, value) => {
          if (mounted?.uid === uid) mounted.paintName?.(value);
        },
        exportRunner: () => exportWithOptions(packEnv),
        askForm: (spec) => packEnv.form(spec),
      });
      lifecycle.add(() => actions.dispose());
      const crumbs = createCrumbController({
        host, doc,
        getEditor: () => native.activeEditor(doc),
        closeEditor: () => closeFullScreenEditor(),
        openDrawing: (uid, opts) => actions.openDrawing(uid, opts),
        openPage: (uid, { sidebar = false } = {}) => host.openBlock(uid, { sidebar, page: true }),
        openBlock: (uid, { sidebar = false } = {}) => host.openBlock(uid, { sidebar }),
        captureView,
        titleOf: (uid) => actions.drawingTitle(uid),
        allDrawings: () => {
          const rows = globalThis.roamAlphaAPI?.data?.q?.(`[:find ?u ?pt ?t :where [?b :block/string ?s] (or [(clojure.string/starts-with? ?s "{{[[excalidraw]]}}")] [(clojure.string/starts-with? ?s "{{excalidraw}}")]) [?b :block/uid ?u] [?b :block/page ?p] [?p :node/title ?pt] [(get-else $ ?b :edit/time 0) ?t]]`) ?? [];
          return [...rows].sort((a, b) => (Number(b[2]) || 0) - (Number(a[2]) || 0)).map((r) => ({ uid: r[0], pageTitle: r[1] }));
        },
        showChip: (opts) => showBackChip({ doc, ...opts }),
        toast: (message) => toaster.show(message, { kind: "error" }),
      });
      actions.setCrumbHooks({ beforeOpen: (uid) => crumbs.beforeOpen(uid), failed: (entry) => crumbs.failed(entry) });
      lifecycle.add(() => crumbs.dismiss());
      const templates = createTemplateActions({
        doc, host, native, api, toaster,
        guardedWrite: guard.guardedWrite,
        beforeBulk: (app, uid, label) => scenes.beforeBulk(app, uid, label),
        measure: scenes.measure,
        openDrawing: (uid, opts) => actions.openDrawing(uid, opts),
        newDrawing: (opts) => actions.newDrawing(opts),
        thumbnail: (uid, opts) => actions.thumbnail(uid, opts),
        zIndexFor: (editor) => (editor ? zIndexFor(editor.el) + 2 : 1000),
      });
      lifecycle.add(() => templates.dispose());
      actions.setNewDrawingHook(({ uid, editor, name }) => templates.applyDefault({ uid, editor, name }));
      const arrange = createArrangeActions({ doc, native, toaster, guardedWrite: guard.guardedWrite, beforeBulk: (app, uid, label) => scenes.beforeBulk(app, uid, label) });
      const insertIntoRoamInput = (ta, text) => {
        if (!ta || ta.isConnected === false) return false;
        let ok = false;
        if (doc.activeElement === ta) {
          try { ok = doc.execCommand?.("insertText", false, text) === true; } catch { ok = false; }
        }
        if (ok) return true;
        const start = ta.selectionStart ?? ta.value.length;
        const end = ta.selectionEnd ?? start;
        const next = ta.value.slice(0, start) + text + ta.value.slice(end);
        const proto = doc.defaultView?.HTMLTextAreaElement?.prototype ?? Object.getPrototypeOf(ta);
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (setter) setter.call(ta, next); else ta.value = next;
        const caret = start + text.length;
        try { ta.setSelectionRange?.(caret, caret); } catch { /* not selectable */ }
        const Ev = doc.defaultView?.Event ?? globalThis.Event;
        ta.dispatchEvent?.(new Ev("input", { bubbles: true }));
        return true;
      };
      lifecycle.add(installCanvasLinkPaste({
        win: doc.defaultView,
        getSettings,
        toast: (message) => toaster.show(message),
        insertText: insertIntoRoamInput,
        linkFor: async (ids) => {
          const ed = native.activeEditor(doc);
          if (!ed?.drawingUid || !ed.app) return null;
          const all = ed.app.getSceneElementsIncludingDeleted?.() ?? [];
          const shape = selectionShape(all, ids);
          if (!shape) return null;
          const regions = host.regionsOf?.(ed.drawingUid) ?? [];
          const found = matchingRegion(regions, shape);
          if (found?.uid) return `((${found.uid}))`;
          const spec = regionSpecFor(ed.drawingUid, shape);
          if (!spec) return null;
          const created = await host.createRegion?.(ed.drawingUid, serializeRegion(spec));
          const uid = typeof created === "string" ? created : created?.uid;
          return uid ? `((${uid}))` : null;
        },
      }));
      lifecycle.add(installCanvasPaste({
        win: doc.defaultView,
        doc,
        toast: (message) => toaster.show(message),
        blockUid: (node) => host.blockUidFromNode(node),
        createSibling: async ({ uid, strings }) => {
          const info = host.blockInfo(uid);
          if (!info?.parentUid) { toaster.show("Could not add the remaining lines", { kind: "error" }); return; }
          for (let i = 0; i < strings.length; i += 1) {
            await host.createBlock({ parentUid: info.parentUid, order: info.order + 1 + i, string: strings[i] });
          }
        },
      }));

      const timers = new Set();
      let closed = false;
      lifecycle.add(() => { closed = true; for (const t of timers) clearTimeout(t); timers.clear(); });
      const later = (fn, ms) => {
        const t = setTimeout(() => { timers.delete(t); try { fn(); } catch (error) { console.warn("[plexus] timer failed", error); } }, ms);
        timers.add(t);
      };
      const sceneAt = (app, point) => (point ? viewportToScene({ x: point.x, y: point.y, appState: app.state }) : undefined);
      const refocus = (el) => { try { el?.focus?.({ preventScroll: true }); } catch { /* focus is best effort */ } };
      let pickerHandle = null;
      lifecycle.add(() => { pickerHandle?.close?.(); pickerHandle = null; });
      const openPicker = async (point) => {
        try {
          const editor = native.activeEditor(doc);
          if (!editor) return void toaster.show("Open a drawing first", { kind: "error" });
          const { app, el } = editor;
          let semantic = false;
          try { semantic = (await api.data?.semanticSearchEnabled?.()) === true; } catch { semantic = false; }
          if (closed || native.activeEditor(doc)?.app !== app) return;
          const rect = el.getBoundingClientRect?.() ?? { left: 100, top: 100, width: 0 };
          const anchorRect = point ? { left: point.x, top: point.y, bottom: point.y } : { left: rect.left + Math.max(0, (rect.width - 400) / 2), top: rect.top + 80, bottom: rect.top + 80 };
          const scenePoint = sceneAt(app, point);
          const finish = (out) => Promise.resolve(out).catch((error) => console.warn("[plexus] embed pick failed", error)).then(() => refocus(el));
          pickerHandle = openEmbedPicker({
            doc, api, anchorRect, zIndex: zIndexFor(el), semantic,
            onPick: ({ ref }) => finish(actions.embedFromPick({ ref, scenePoint, app })),
            onCreate: (title) => finish(actions.createPageAndEmbed(title, scenePoint, { app })),
            onClose: ({ picked }) => { if (!picked && (doc.activeElement == null || doc.activeElement === doc.body)) refocus(el); },
          });
        } catch (error) { console.warn("[plexus] embed picker failed", error); }
      };
      // Shift+Enter in a text edit: read the text box now, drop the embed just below it once Excalidraw has committed.
      const onEmbedPick = ({ ref, title, create }) => {
        const editor = native.activeEditor(doc);
        if (!editor) return;
        const { app, el } = editor;
        const text = app.state?.editingTextElement;
        if (!text) return;
        const elements = app.getSceneElementsIncludingDeleted?.() ?? [];
        const box = (text.containerId && elements.find((e) => e.id === text.containerId)) || text;
        const scenePoint = { x: (box.x ?? 0) + (box.width ?? 0) / 2, y: (box.y ?? 0) + (box.height ?? 0) + 124 };
        const started = Date.now();
        const run = () => {
          if (closed) return;
          if (app.state?.editingTextElement && Date.now() - started < 500) return later(run, 25);
          const out = create ? actions.createPageAndEmbed(title, scenePoint, { app }) : actions.embedFromPick({ ref, scenePoint, app });
          Promise.resolve(out).catch((error) => console.warn("[plexus] embed pick failed", error)).then(() => refocus(el));
        };
        later(run, 25);
      };
      const createPage = (title) => Promise.resolve().then(() => host.ensurePage(title)).catch((error) => {
        console.warn("[plexus] create page failed", error);
        toaster.show("Could not create the page", { kind: "error" });
      });
      const runAction = (name) => () => actions[name]();
      hotkeyHandlers.region = runAction("createAreaRegion");
      hotkeyHandlers.image = runAction("createImageRegion");
      hotkeyHandlers.present = runAction("presentDrawing");
      hotkeyHandlers.mindmap = () => (mounted
        ? actions.startMindMap()
        : actions.mindMapFromOutline(api.ui?.getFocusedBlock?.()?.["block-uid"]));
      hotkeyHandlers.embed = () => openPicker();
      hotkeyHandlers.dock = () => {
        if (!mounted?.uid) return void toaster.show("Open a drawing first", { kind: "error" });
        toggleDock();
      };
      showDockParent = () => {
        if (!mounted?.uid) return void toaster.show("Open a drawing first", { kind: "error" });
        const parent = host.parentOf(mounted.uid);
        if (!parent || parent.isPage) return void toaster.show("This drawing sits directly on its page", { kind: "error" });
        const dock = mounted.dock?.isOpen() ? mounted.dock : openDock();
        void Promise.resolve(dock?.setRoot("parent")).catch((error) => console.warn("[plexus] dock parent failed", error));
      };
      hotkeyHandlers.flip = () => actions.flip();
      hotkeyHandlers.note = () => {
        if (!mounted?.noteTool) return void toaster.show("Open a drawing first", { kind: "error" });
        mounted.noteTool.arm();
      };

      // Phase 12 dialogs and their commands. Each handle is closed on editor unmount and on unload.
      const mac = /mac|iphone|ipad/i.test(String(doc.defaultView?.navigator?.platform ?? ""));
      const outline = createOutlineActions({
        host, native, api, toaster, clipboard: globalThis.navigator?.clipboard, doc, getSettings,
        setSetting: (id, value) => writeSetting(extensionAPI, SETTING_IDS[id] ?? id, value),
      });
      lifecycle.add(() => outline.dispose());
      let restoreHandle = null;
      let compareHandle = null;
      let chartHandle = null;
      let compareConflict = null;
      const closeDialogs = () => {
        for (const handle of [restoreHandle, chartHandle, compareHandle]) {
          try { handle?.close?.(); } catch (error) { console.warn("[plexus] dialog close failed", error); }
        }
        restoreHandle = null;
        chartHandle = null;
        compareHandle = null;
        try { outline.closePreview(); } catch (error) { console.warn("[plexus] outline preview close failed", error); }
        try { templates.closeDialogs(); } catch (error) { console.warn("[plexus] template dialogs close failed", error); }
      };
      lifecycle.add(closeDialogs);
      const openEditor = () => {
        const editor = native.activeEditor(doc);
        if (!editor?.drawingUid) { toaster.show("Open a drawing full-screen first", { kind: "error" }); return null; }
        return editor;
      };
      const restoreEntry = async (editor, entry) => {
        const { app, drawingUid } = editor;
        const live = () => native.activeEditor(doc)?.app === app && native.activeEditor(doc)?.drawingUid === drawingUid;
        const st = app.state ?? {};
        if (st.editingTextElement || st.newElement || st.cursorButton === "down") return void toaster.show("Finish the current edit first", { kind: "error" });
        const scheduler = mounted?.app === app ? mounted.scheduler : null;
        if (entry.kind === "session") {
          scheduler?.snapshotNow("before restore");
          guard.restoreTo(app, drawingUid, entry.id !== undefined ? { id: entry.id } : entry.index);
          return;
        }
        const snapshot = await snapshotStore.get(entry.key);
        if (!snapshot) return void toaster.show("That version could not be read", { kind: "error" });
        if (!live()) return void toaster.show("Drawing is no longer open", { kind: "error" });
        scheduler?.snapshotNow("before restore");
        const plan = planRestore({ current: app.getSceneElementsIncludingDeleted?.() ?? [], snapshot, files: app.files ?? app.getFiles?.() });
        const ok = guard.guardedWrite(app, {
          drawingUid, label: "Restore", next: plan.next, captureUpdate: "IMMEDIATELY", force: true,
          appState: { selectedElementIds: {}, selectedGroupIds: {} },
        });
        if (!ok) return void toaster.show("Could not restore the drawing", { kind: "error" });
        toaster.show(`Restored \u00b7 ${mac ? "Cmd" : "Ctrl"}+Z brings the current version back${plan.missingFiles ? ` \u00b7 ${plan.missingFiles} images missing` : ""}`);
      };
      const restoreDialog = () => {
        const editor = openEditor();
        if (!editor) return null;
        closeDialogs();
        restoreHandle = openRestoreDialog({
          doc, zIndex: zIndexFor(editor.el), mac,
          session: guard.list(editor.drawingUid),
          loadSaved: () => (snapshotStore.isEnabled() ? snapshotStore.list(editor.drawingUid) : Promise.resolve(host.isEncrypted() ? { encrypted: true } : [])),
          onRestore: (entry) => restoreEntry(editor, entry).catch((error) => {
            console.warn("[plexus] restore failed", error);
            toaster.show("Could not restore the drawing", { kind: "error" });
          }),
          onCompare: (entry) => compareDialog(entry),
          onClose: () => { restoreHandle = null; refocus(editor.el); },
        });
        return restoreHandle;
      };
      const sameEntry = (a, b) => a.kind === b.kind && (a.kind === "saved" ? String(a.key) === String(b.key) : a.id !== undefined ? a.id === b.id : a.index === b.index);
      const compareDialog = async (entry) => {
        const editor = openEditor();
        if (!editor) return null;
        closeDialogs();
        const { app, drawingUid } = editor;
        const saved = snapshotStore.isEnabled() ? await snapshotStore.list(drawingUid).catch(() => []) : [];
        const versions = [
          ...guard.list(drawingUid).map((s) => ({ kind: "session", index: s.index, id: s.id, label: s.label, when: s.time })),
          ...(Array.isArray(saved) ? saved : []).map((s) => ({ kind: "saved", key: s.key, t: s.t, count: s.count, when: s.t })),
        ].sort((a, b) => b.when - a.when);
        if (!versions.length) return void toaster.show("No earlier versions yet");
        const current = app.getSceneElementsIncludingDeleted?.() ?? [];
        const found = entry ? versions.findIndex((v) => sameEntry(v, entry)) : -1;
        compareHandle = openVersionDiff({
          doc, container: editor.el?.closest?.(".excalidraw-outer-container") ?? editor.el, zIndex: zIndexFor(editor.el),
          versions, index: Math.max(found, 0), current,
          load: async (v) => (v.kind === "session" ? guard.sceneAt(drawingUid, v.id !== undefined ? { id: v.id } : v.index, current) ?? [] : snapshotStore.get(v.key)),
          onRestore: (v) => restoreEntry(editor, v).catch((error) => {
            console.warn("[plexus] restore failed", error);
            toaster.show("Could not restore the drawing", { kind: "error" });
          }),
          onFind: (id) => {
            const scene = scenes.sceneOf(drawingUid);
            try { scene?.zoomTo([id]); scene?.select([id]); } catch (error) { console.warn("[plexus] compare find failed", error); }
          },
          onClose: () => { compareHandle = null; refocus(editor.el); },
        });
        return compareHandle;
      };
      // The conflict banner's Compare: my copy before the other window's save against what is there now.
      compareConflict = ({ mine, theirs, drawingUid }) => {
        const editor = openEditor();
        if (!editor || editor.drawingUid !== drawingUid) return null;
        closeDialogs();
        compareHandle = openVersionDiff({
          doc, container: editor.el?.closest?.(".excalidraw-outer-container") ?? editor.el, zIndex: zIndexFor(editor.el),
          versions: [{ title: "Your copy and the other window's save" }], index: 0, current: theirs,
          load: async () => mine, labels: { then: "Mine", now: "Theirs" }, actions: [],
          onFind: (id) => {
            const scene = scenes.sceneOf(drawingUid);
            try { scene?.zoomTo([id]); scene?.select([id]); } catch (error) { console.warn("[plexus] compare find failed", error); }
          },
          onClose: () => { compareHandle = null; refocus(editor.el); },
        });
        return compareHandle;
      };
      const chartDialog = () => {
        const editor = openEditor();
        if (!editor) return null;
        closeDialogs();
        const { drawingUid } = editor;
        chartHandle = openChartDialog({
          doc, zIndex: zIndexFor(editor.el),
          onInsert: ({ text, layout }) => {
            const scene = scenes.sceneOf(drawingUid);
            if (!scene) throw new Error("Drawing is not open");
            const out = scene.addChart(text, { layout });
            toaster.show(`Chart inserted \u00b7 ${out.ids.length} elements${out.skipped ? ` \u00b7 ${out.skipped} skipped` : ""}`);
          },
          onClose: () => { chartHandle = null; refocus(editor.el); },
        });
        return chartHandle;
      };
      const outlineTarget = (ctx) => native.activeEditor(doc)?.drawingUid ?? ctx?.focusedUid ?? null;
      const withTarget = (ctx, fn) => {
        const uid = outlineTarget(ctx);
        if (!uid) return void toaster.show("Open a drawing full-screen first", { kind: "error" });
        return Promise.resolve(fn(uid)).catch((error) => console.warn("[plexus] outline failed", error));
      };
      const mmEditor = () => {
        const editor = openEditor();
        if (!editor) return null;
        if (!mindmap.mapOptions(editor.app)) { toaster.show("Select a mind-map node first", { kind: "error" }); return null; }
        return editor;
      };
      tools = {
        restore: restoreDialog,
        compare: compareDialog,
        removeVersions: () => removeOldVersions({ store: snapshotStore, drawingUid: native.activeEditor(doc)?.drawingUid ?? null, form: (spec) => packEnv.form(spec), toast: (message, opts) => toaster.show(message, opts), scripted: () => packEnv.scripted() }),
        chart: chartDialog,
        outline: (ctx) => withTarget(ctx, (uid) => outline.drawingToOutline(uid, { selection: !!native.activeEditor(doc) && native.selectedElementIds(native.activeEditor(doc).app).length > 0 })),
        copyMarkdown: (ctx) => withTarget(ctx, (uid) => outline.copyMarkdown(uid, { selection: !!native.activeEditor(doc) && native.selectedElementIds(native.activeEditor(doc).app).length > 0 })),
        insertTemplate: () => templates.insertTemplate(),
        newFromTemplate: (ctx) => templates.newFromTemplate(ctx),
        saveTemplate: () => templates.saveSelectionAsTemplate(),
        setLayout: (layout) => { const editor = mmEditor(); return editor ? mindmap.setLayout(editor.app, layout) : false; },
        cycleStyle: (kind) => { const editor = mmEditor(); return editor ? mindmap.cycleStyle(editor.app, kind) : false; },
        pasteOutline: () => { const editor = mmEditor(); return editor ? mindmap.pasteOutline(editor.app) : false; },
        openLinked: () => { const editor = mmEditor(); return editor ? mindmap.openLinked(editor.app) : false; },
        toggleAttrEdges: () => {
          const editor = mmEditor();
          if (!editor) return false;
          return mindmap.setAttrEdges(editor.app, !mindmap.mapOptions(editor.app).attrEdges);
        },
        pieSlice: () => commandList.find((c) => c.id === "pack.lines.pie-slice")?.run({}),
      };

      const publicApi = createPublicApi({
        renderRef: createRenderRef({ host, scenes, cold, doc, api }), host, actions, emitter,
        version: extension?.version || "development", scenes,
        getCommands: () => commandList, runScripted: (fn, answers, opts) => packEnv.runScripted(fn, answers, opts),
        measure: measurer.measure, openDrawing: (uid, opts) => actions.openDrawing(uid, opts),
        suggester: () => { try { return suggest; } catch { return null; } }, mindmapWriter: mmWriter,
      });
      packParts.publicApi = publicApi;
      installReady = () => installPublicApi(publicApi, { win: flagTarget });
      lifecycle.add(() => uninstallPublicApi(publicApi, { win: flagTarget }));
      lifecycle.add(
        installPlexusExtensionTools(
          flagTarget,
          createPlexusExtensionTools({ host, publicApi, api, scenes, guard, native, isScripted: () => packEnv.scripted(), mindMap: (args) => actions.buildMindMap(args), closeEditor: () => closeFullScreenEditor(), version: extension?.version || "development" }),
        ),
      );

      lifecycle.add(installRegionLanding({
        doc,
        api,
        host,
        getSettings,
        openRegion: (uid) => actions.openRegion(uid).catch((error) => console.warn("[plexus] open failed", error)),
      }));
      const labelOf = (region) => {
        try {
          const src = host.labelSource?.(region.drawingUid) ?? { string: "", pageTitle: null };
          return regionLabel({
            kind: region.kind,
            caption: region.caption ?? "",
            drawingTitle: drawingTitleOf(src.string, src.pageTitle),
            imageAlt: isImageKind(region.kind) ? imageAltAt(src.string, region.i) : null,
            resolveBlock: (u) => host.labelSource?.(u)?.string ?? "",
          });
        } catch { return "Region"; }
      };
      let auditHandle = null;
      lifecycle.add(() => auditHandle?.close?.());
      const openAudit = async (scope) => {
        const rows = await actions.auditRegions({ scope });
        if (!rows) return;
        const previous = auditHandle;
        auditHandle = openAuditDialog({
          doc,
          rows,
          dark: isHostDark(doc),
          onOpen: (row) => {
            const target = auditOpenTarget(row);
            return target.via === "region" ? actions.openRegion(target.uid) : host.openBlock(target.uid);
          },
          onRepair: (row) => actions.repairRegion(row.uid),
        });
        previous?.close?.();
      };
      audit = openAudit;
      toggleLayer = toggleRegionsLayer;
      backCommand = goBack;

      regionref = createRegionRefRenderer({
        host,
        cache,
        cold,
        getSettings,
        doc,
        onOpen: (uid, opts) => actions.openRegion(uid, opts).catch((error) => console.warn("[plexus] open failed", error)),
        onReveal: (uid) => actions.revealRegion?.(uid),
        setRefOverride: (blockUid, refUid, patch) => setRefOverride(extensionAPI, blockUid, refUid, patch),
        renderSharp: (uid, opts) => actions.renderSharp(uid, opts),
        toaster,
      });
      lifecycle.add(() => regionref.releaseAll());
      const galleryData = createGalleryData({ host, api });
      const openRegionFromList = (uid, e) => actions.openRegion(uid, { sidebar: !!getSettings().openInSidebar !== !!e?.shiftKey }).catch((error) => console.warn("[plexus] open failed", error));
      const regionDeck = createRegionDeck({
        doc,
        cropOf: (uid, opts) => regionref.cropOf(uid, opts),
        onOpen: openRegionFromList,
        initialLabel: (uid) => parseRegion(host.pullBlock(uid)?.string)?.caption || "",
      });
      lifecycle.add(() => regionDeck.dispose());
      const regionGallery = createRegionGalleryRenderer({
        host,
        doc,
        data: galleryData,
        cropOf: (uid, opts) => regionref.cropOf(uid, opts),
        onOpen: openRegionFromList,
        onPresent: (uids) => { if (uids?.length) regionDeck.open({ uids }); },
        onOpenComments: (uid, info) => Promise.resolve(host.openBlockComments(uid, info))
          .then(() => toaster.show("Opened comments in sidebar"))
          .catch((error) => console.warn("[plexus] open comments failed", error)),
        subscribeChange: (fn) => { emitter.on("change", fn); return () => emitter.off("change", fn); },
      });
      lifecycle.add(() => regionGallery.dispose());
      const sketchUrlApi = doc.defaultView?.URL ?? globalThis.URL;
      const sketchLog = createSketchLogRenderer({
        host,
        doc,
        data: createSketchLogData({ host, api }),
        thumbOf: async (uid, { alive } = {}) => {
          const blob = await actions.thumbnail(uid, { maxWidth: 320, render: true });
          if (alive && !alive()) return { gone: true };
          if (!blob) return { error: "Could not draw" };
          const url = sketchUrlApi?.createObjectURL?.(blob);
          if (!url) return { error: "Could not draw" };
          return { url, revoke: () => sketchUrlApi?.revokeObjectURL?.(url) };
        },
        onOpen: (uid, e) => actions.openDrawing(uid, { sidebar: !!getSettings().openInSidebar !== !!e?.shiftKey }).catch((error) => console.warn("[plexus] open failed", error)),
        subscribeChange: (fn) => { emitter.on("change", fn); return () => emitter.off("change", fn); },
      });
      lifecycle.add(() => sketchLog.dispose());
      runInsertSketchLog = async () => {
        try {
          const now = new Date();
          const title = api.util?.dateToPageTitle?.(now) || formatDailyTitle(now);
          const pageUid = await host.ensurePage(title);
          await host.createBlock({ parentUid: pageUid, order: "last", string: SKETCH_LOG_STRING });
          toaster.show("Added sketch log to today's page");
        } catch (error) {
          console.warn("[plexus] insert sketch log failed", error);
          toaster.show("Could not add sketch log", { kind: "error" });
        }
      };
      runPresentRegions = async (ctx) => {
        let pageTitle = "";
        try {
          const uid = focusedUid(ctx);
          pageTitle = (uid && host.blockInfo(uid)?.pageTitle) || "";
          if (!pageTitle) {
            const pUid = await host.openPageUid?.();
            pageTitle = (pUid && host.pageTitleOf?.(pUid)) || "";
          }
        } catch { pageTitle = ""; }
        openFormPrompt({
          doc,
          title: "Present regions",
          submitLabel: "Present",
          fields: [{ key: "filter", type: "text", label: "Filter", value: prefillPageFilter(pageTitle), placeholder: "[[Page]] or #tag", hint: "[[Page]], #tag, Name:: value, drawing ((uid)), or blank for this page. Add limit=N or sort=newest|drawing." }],
          onSubmit: async (values) => {
            const text = String(values?.filter ?? "").trim();
            const parsed = parseGalleryFilter(text);
            if (parsed.error) throw new Error(parsed.error);
            const scan = galleryData.scan();
            const herePage = parsed.kind === "here" ? await scan.herePage() : null;
            const { uids } = matchRegions(scan.rows(), parsed, { refsOf: scan.refsOf, attrsOf: scan.attrsOf, pageOf: scan.pageOf, timeOf: scan.timeOf, herePage });
            if (!uids.length) throw new Error("No regions match that filter");
            regionDeck.open({ uids });
          },
        });
      };
      runInsertGallery = (ctx) => {
        const uid = focusedUid(ctx);
        if (!uid) return void toaster.show("Click into a block first", { kind: "error" });
        const info = host.blockInfo(uid);
        if (!info?.parentUid) return void toaster.show("Could not find that block", { kind: "error" });
        openFormPrompt({
          doc,
          title: "Insert region gallery",
          submitLabel: "Insert",
          fields: [{ key: "filter", type: "text", label: "Filter", value: "", placeholder: "#finding", hint: "[[Page]], #tag, Name:: value, drawing ((uid)), or blank for this page. Add limit=N or sort=newest|drawing." }],
          onSubmit: async (values) => {
            const text = String(values?.filter ?? "").trim();
            const parsed = parseGalleryFilter(text);
            if (parsed.error) throw new Error(parsed.error);
            try { await host.createBlock({ parentUid: info.parentUid, order: info.order + 1, string: galleryString(text) }); }
            catch (error) {
              console.warn("[plexus] insert gallery failed", error);
              throw new Error("Could not add the block");
            }
          },
        });
      };
      refreshAll = () => regionref.refreshAll();
      const ThemeMO = doc.defaultView?.MutationObserver ?? globalThis.MutationObserver;
      if (ThemeMO && doc.documentElement && doc.body) {
        let wasDark = isHostDark(doc);
        const themeObserver = new ThemeMO(() => {
          try {
            resetThemeMemo();
            const now = isHostDark(doc);
            if (mounted?.dock?.isOpen()) mounted.dock.refreshTheme();
            if (now !== wasDark) { wasDark = now; scheduleRefresh(); }
          } catch (error) { console.warn("[plexus] theme observer failed", error); }
        });
        lifecycle.observer(themeObserver, doc.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
        themeObserver.observe(doc.body, { attributes: true, attributeFilter: ["class", "style"] });
      }
      let settingsHandle = null;
      lifecycle.add(() => settingsHandle?.close());
      openSettings = () => (settingsHandle = openSettingsDialog({
        doc,
        get: (id) => extensionAPI.settings.get(id),
        set: (id, value) => {
          const sent = packEnv.setSetting(settingKey(id), value);
          return sent === false ? writeSetting(extensionAPI, id, value) : sent;
        },
        onChanged: () => {
          try { regionref.refreshAll(); } catch (error) { console.warn("[plexus] settings refresh failed", error); }
          try { minimapRefresh(); } catch (error) { console.warn("[plexus] minimap refresh failed", error); }
        },
        onOpenShortcuts: () => openShortcuts(packEnv, { onSaved: () => settingsHandle?.refreshShortcuts?.() }),
        dark: isHostDark(doc),
      }));
      settingsRefreshShortcuts = () => settingsHandle?.refreshShortcuts?.();
      const paintGalleries = () => applyRegionGalleries(doc, getSettings().regionGalleries);
      lifecycle.add(installRoamMenus({
        api,
        host,
        actions,
        regionref,
        getSettings,
        setRefOverride: (blockUid, refUid, patch) => setRefOverride(extensionAPI, blockUid, refUid, patch),
        setRegionGallery: (uid, on) => setRegionGallery(extensionAPI, uid, on),
        applyGalleries: paintGalleries,
        openSettings,
        openUidInCompass,
        openPrompt: openCaptionPrompt,
        isEncrypted: () => host.isEncrypted(),
        native,
        hasEditor: () => !!native.activeEditor(doc),
        clipHighlight: (uid) => clipHighlight(uid),
        doc,
        toast: (message) => toaster.show(message),
      }));
      const suggest = createLinkSuggest({ doc, api, zIndexFor, createPage, onEmbedPick });
      lifecycle.add(() => suggest.dispose());
      lifecycle.add(installSuggestAutoAttach({ doc, suggest }));
      const hover = createHoverPreview({ doc, api, requireModifier: () => getSettings().previewModifier === true, keyTarget: doc });
      lifecycle.add(() => hover.dispose());
      // Compass reads thumbnails cache-only, so warm them once a visit ends (after Roam has saved the scene).
      const thumbTimers = new Set();
      let thumbsOff = false;
      lifecycle.add(() => { thumbsOff = true; for (const t of thumbTimers) clearTimeout(t); thumbTimers.clear(); });
      lifecycle.add(clearImageMemo);
      const warmThumbnails = (uid) => {
        if (thumbsOff) return;
        const timer = setTimeout(async () => {
          thumbTimers.delete(timer);
          for (const maxWidth of THUMB_WIDTHS) {
            if (thumbsOff) return;
            try { await actions.thumbnail(uid, { maxWidth, render: true }); } catch (error) { console.warn("[plexus] thumbnail warm failed", error); }
          }
        }, THUMB_WARM_DELAY_MS);
        thumbTimers.add(timer);
      };
      // Link interception and hover preview live only while an editor is mounted.
      let navigatedAt = -Infinity;
      let focusVeil = null;
      let focusIndex = -1;
      let todoVeil = null;
      const FOCUS_DEPTHS = [1, 2, 3, "all"];
      const sceneElements = (app) => {
        const list = app?.getSceneElementsIncludingDeleted?.();
        return Array.isArray(list) ? list : [];
      };
      const indexScene = (elements) => {
        const byId = new Map();
        for (const el of elements) {
          if (el && typeof el.id === "string" && !byId.has(el.id)) byId.set(el.id, el);
        }
        return byId;
      };
      const viewOrigin = (app) => {
        const st = app?.state || {};
        return viewportToScene({
          x: (st.offsetLeft || 0) + (st.width || 0) / 2,
          y: (st.offsetTop || 0) + (st.height || 0) / 2,
          appState: st,
        });
      };
      const holesFor = (app, ids) => {
        const byId = indexScene(sceneElements(app));
        const holes = [];
        for (const id of ids) {
          const el = byId.get(id);
          if (!el || el.isDeleted) continue;
          try {
            const rect = native.viewportRectOf(app, elementBounds(el));
            if (rect) holes.push(rect);
          } catch (error) { console.warn("[plexus] veil rect failed", error); }
        }
        return holes;
      };
      const subscribeViewport = (app, place) => {
        try { return native.subscribeViewport(app, place); }
        catch (error) { console.warn("[plexus] veil subscribe failed", error); return () => {}; }
      };
      function openVeil(show) {
        let alive = true;
        const orig = typeof doc.createElement === "function" ? doc.createElement : null;
        if (orig) {
          doc.createElement = (...args) => {
            const el = orig.apply(doc, args);
            if (el && typeof el.remove === "function") {
              const base = el.remove.bind(el);
              el.remove = () => { alive = false; base(); };
            }
            return el;
          };
        }
        try {
          const off = show();
          const close = typeof off === "function" ? off : () => {};
          return {
            get alive() { return alive; },
            close() {
              alive = false;
              try { close(); } catch (error) { console.warn("[plexus] veil close failed", error); }
            },
          };
        } finally {
          if (orig) {
            try { doc.createElement = orig; } catch (error) { console.warn("[plexus] veil restore failed", error); }
          }
        }
      }
      function endFocus() {
        focusIndex = -1;
        const cur = focusVeil;
        focusVeil = null;
        cur?.close();
      }
      function endTodo() {
        const cur = todoVeil;
        todoVeil = null;
        cur?.close();
      }
      function todoText(el) {
        const parsed = parseEmbedRef(el?.customData?.plexus?.embed);
        if (parsed?.kind === "block") {
          try {
            const block = host.pullBlock(parsed.uid);
            return typeof block?.string === "string" ? block.string : "";
          } catch (error) {
            console.warn("[plexus] todo text failed", error);
            return "";
          }
        }
        return rawText(el);
      }
      function cardUid(el) {
        if (!el || el.isDeleted) return "";
        const mm = el.customData?.plexus?.mm;
        if (mm && typeof mm === "object") {
          if (mm.edge || mm.boundary) return "";
          if (typeof mm.uid === "string" && mm.uid) return mm.uid;
        }
        const embed = parseEmbedRef(el.customData?.plexus?.embed);
        if (embed?.kind === "block" && embed.uid) return embed.uid;
        const link = parseEmbedRef(el.link);
        if (link?.kind === "block" && link.uid) return link.uid;
        return "";
      }
      function refUid(el, byId) {
        const own = cardUid(el);
        if (own) return own;
        const parent = el?.containerId ? byId.get(el.containerId) : null;
        return parent ? cardUid(parent) : "";
      }
      function relationStrings(uid) {
        let block = null;
        try { block = host.pullBlock(uid); } catch (error) { console.warn("[plexus] relation pull failed", error); }
        const strings = [];
        if (typeof block?.string === "string") strings.push(block.string);
        const children = Array.isArray(block?.children) ? block.children : [];
        for (const child of children) {
          if (typeof child?.string !== "string") continue;
          strings.push(child.string);
          if (child.string.trim() !== "relates to::" || !child.uid) continue;
          let attr = null;
          try { attr = host.pullBlock(child.uid); } catch (error) { console.warn("[plexus] relation pull failed", error); }
          const grands = Array.isArray(attr?.children) ? attr.children : [];
          for (const grand of grands) if (typeof grand?.string === "string") strings.push(grand.string);
        }
        return strings;
      }
      function tagIn(text) {
        const m = /#\[\[([^\]\n]+)\]\]|\[\[([^\]\n]+)\]\]|#([^\s#\[\](){}]+)/.exec(String(text ?? ""));
        if (!m) return "";
        return (m[1] || m[2] || m[3] || "").trim();
      }
      const focusedUid = (ctx) => ctx?.focusedUid || api.ui?.getFocusedBlock?.()?.["block-uid"] || "";
      function placeCards(app, drawingUid, cards, label) {
        if (!Array.isArray(cards) || cards.length === 0) return void toaster.show("Nothing new to place");
        const ok = guard.guardedWrite(app, {
          drawingUid,
          label,
          captureUpdate: "IMMEDIATELY",
          next: (current) => [...(Array.isArray(current) ? current : []), ...cards],
        });
        if (!ok) toaster.show("Could not place the cards", { kind: "error" });
      }
      runFocusMode = () => {
        if (typeof showFocusVeil !== "function" || typeof focusKeptIds !== "function") return void toaster.show("Focus mode is unavailable");
        const editor = native.activeEditor(doc);
        if (!editor?.app) return void toaster.show("Open a drawing first", { kind: "error" });
        if (!native.selectedElementIds(editor.app).length) return void toaster.show("Select some elements first", { kind: "error" });
        endTodo();
        const next = focusVeil?.alive === true ? focusIndex + 1 : 0;
        endFocus();
        if (next >= FOCUS_DEPTHS.length) return;
        const depth = FOCUS_DEPTHS[next];
        const app = editor.app;
        let veil = null;
        try {
          veil = openVeil(() => showFocusVeil({
            doc,
            getHoles: () => holesFor(app, focusKeptIds(sceneElements(app), native.selectedElementIds(app), depth)),
            subscribe: (place) => subscribeViewport(app, place),
          }));
        } catch (error) {
          console.warn("[plexus] focus mode failed", error);
          toaster.show("Focus mode is unavailable");
          return;
        }
        focusIndex = next;
        focusVeil = veil;
      };
      runShowTag = async () => {
        if (typeof showFocusVeil !== "function") return void toaster.show("Focus mode is unavailable");
        const editor = native.activeEditor(doc);
        if (!editor?.app) return void toaster.show("Open a drawing first", { kind: "error" });
        let raw = null;
        try {
          raw = await openCaptionPrompt({ doc, initial: "", select: true, escape: "cancel", rect: null });
        } catch (error) {
          console.warn("[plexus] tag prompt failed", error);
          return;
        }
        if (typeof raw !== "string" || !raw.trim()) return;
        const ids = taggedElementIds(sceneElements(editor.app), raw);
        if (!ids.length) return void toaster.show("No element has that tag");
        endTodo();
        endFocus();
        const app = editor.app;
        try {
          focusVeil = openVeil(() => showFocusVeil({
            doc,
            getHoles: () => holesFor(app, taggedElementIds(sceneElements(app), raw)),
            subscribe: (place) => subscribeViewport(app, place),
          }));
          focusIndex = -1;
        } catch (error) {
          console.warn("[plexus] tag veil failed", error);
          toaster.show("Could not show that tag", { kind: "error" });
        }
      };
      runTodoMode = () => {
        if (typeof showTodoVeil !== "function" || typeof todoKeptIds !== "function") return void toaster.show("Todo mode is unavailable");
        const editor = native.activeEditor(doc);
        if (!editor?.app) return void toaster.show("Open a drawing first", { kind: "error" });
        endFocus();
        endTodo();
        const app = editor.app;
        try {
          todoVeil = openVeil(() => showTodoVeil({
            doc,
            elements: sceneElements(app),
            textOf: todoText,
            rectOf: (id) => {
              const el = indexScene(sceneElements(app)).get(id);
              if (!el || el.isDeleted) return null;
              try { return native.viewportRectOf(app, elementBounds(el)); }
              catch (error) { console.warn("[plexus] veil rect failed", error); return null; }
            },
            subscribe: (place) => subscribeViewport(app, place),
          }));
        } catch (error) {
          console.warn("[plexus] todo mode failed", error);
          toaster.show("Todo mode is unavailable");
        }
      };
      runEmbedQuery = async (ctx) => {
        if (typeof cardsFromQuery !== "function") return void toaster.show("Embed query results is unavailable");
        const editor = native.activeEditor(doc);
        if (!editor?.app) return void toaster.show("Open a drawing first", { kind: "error" });
        const sourceUid = focusedUid(ctx);
        if (!sourceUid) return void toaster.show("Click into a block first", { kind: "error" });
        const app = editor.app;
        let cards = [];
        try {
          cards = await cardsFromQuery({ api, sourceUid, existing: sceneElements(app), origin: viewOrigin(app) });
        } catch (error) {
          console.warn("[plexus] embed query failed", error);
          toaster.show("Could not place the cards", { kind: "error" });
          return;
        }
        if (native.activeEditor(doc)?.app !== app) return void toaster.show("Drawing is no longer open", { kind: "error" });
        placeCards(app, editor.drawingUid, cards, "Embed query results");
      };
      runEmbedChildren = (ctx) => {
        if (typeof cardsFromChildren !== "function") return void toaster.show("Embed page children is unavailable");
        const editor = native.activeEditor(doc);
        if (!editor?.app) return void toaster.show("Open a drawing first", { kind: "error" });
        const uid = focusedUid(ctx);
        if (!uid) return void toaster.show("Click into a block first", { kind: "error" });
        const pageUid = host.blockInfo(uid)?.pageUid;
        if (!pageUid) return void toaster.show("Could not find that page", { kind: "error" });
        let children = [];
        try { children = host.pullBlock(pageUid)?.children ?? []; }
        catch (error) {
          console.warn("[plexus] embed children failed", error);
          toaster.show("Could not place the cards", { kind: "error" });
          return;
        }
        let cards = [];
        try { cards = cardsFromChildren({ children, sourceUid: pageUid, existing: sceneElements(editor.app), origin: viewOrigin(editor.app) }); }
        catch (error) {
          console.warn("[plexus] embed children failed", error);
          toaster.show("Could not place the cards", { kind: "error" });
          return;
        }
        placeCards(editor.app, editor.drawingUid, cards, "Embed page children");
      };
      runLinkSelected = async () => {
        if (typeof relationPlan !== "function" || typeof withLock !== "function" || typeof lockName !== "function") {
          toaster.show("Link selected is unavailable");
          return;
        }
        const editor = native.activeEditor(doc);
        if (!editor?.app) return void toaster.show("Open a drawing first", { kind: "error" });
        const byId = indexScene(sceneElements(editor.app));
        const selected = native.selectedElementIds(editor.app).map((id) => byId.get(id)).filter((el) => el && !el.isDeleted);
        const arrow = selected.find((el) => el.type === "arrow" && el.startBinding?.elementId && el.endBinding?.elementId);
        let sourceUid = "";
        let destUid = "";
        if (arrow) {
          sourceUid = refUid(byId.get(arrow.startBinding.elementId), byId);
          destUid = refUid(byId.get(arrow.endBinding.elementId), byId);
        } else {
          const ids = [];
          for (const el of selected) {
            const uid = refUid(el, byId);
            if (!uid || ids.includes(uid)) continue;
            ids.push(uid);
            if (ids.length === 2) break;
          }
          sourceUid = ids[0] || "";
          destUid = ids[1] || "";
        }
        if (!sourceUid || !destUid) return void toaster.show("Select two cards, or an arrow between them", { kind: "error" });
        const plan = relationPlan({ sourceUid, destUid, strings: relationStrings(sourceUid) });
        if (!plan) return void toaster.show("Already linked");
        try {
          const held = await withLock(lockName(host.graphName(), sourceUid), async () => {
            const attrUid = await host.createBlock({ parentUid: plan.parentUid, order: "last", string: plan.attribute });
            try {
              const childUid = await host.createBlock({ parentUid: attrUid, order: "last", string: plan.child });
              return { attrUid, childUid };
            } catch (error) {
              try { await host.deleteBlock(attrUid); } catch (cleanup) { console.warn("[plexus] link cleanup failed", cleanup); }
              throw error;
            }
          });
          if (!held?.acquired || !held.value) return void toaster.show("Could not link those cards", { kind: "error" });
          const { attrUid, childUid } = held.value;
          toaster.show("Linked", {
            action: {
              label: "Undo",
              run: () => {
                void (async () => {
                  try { await host.deleteBlock(childUid); } catch (error) { console.warn("[plexus] undo link failed", error); }
                  try { await host.deleteBlock(attrUid); } catch (error) { console.warn("[plexus] undo link failed", error); }
                })();
              },
            },
          });
        } catch (error) {
          console.warn("[plexus] link selected failed", error);
          toaster.show("Could not link those cards", { kind: "error" });
        }
      };
      runLockAction = (name) => {
        const app = mountedApp?.();
        if (!app) return void toaster.show("Open a drawing full-screen first", { kind: "error" });
        if (!runNamedAction(app, name)) toaster.show("That action is not in this Excalidraw build", { kind: "error" });
      };
      runDiagnostics = async () => {
        const app = mountedApp?.();
        const prefs = getSettings();
        const names = LOCK_ACTION_NAMES.filter((name) => app?.actionManager?.actions?.[name]);
        const text = diagnosticsText({
          version: extension?.version || "development",
          generation: generationState.generation,
          themeFollow: prefs.themeFollow,
          fitOnOpen: prefs.fitOnOpen,
          editorOpen: !!app,
          lockActions: names,
        });
        const how = await copyText(text, { clipboard: globalThis.navigator?.clipboard, doc });
        toaster.show(how === "none" ? "Could not copy diagnostics" : "Diagnostics copied", { kind: how === "none" ? "error" : undefined });
      };
      runFilterTag = (ctx) => {
        const uid = focusedUid(ctx);
        if (!uid) return void toaster.show("Click into a block first", { kind: "error" });
        const setTagFilter = mounted?.layer?.setTagFilter;
        if (typeof setTagFilter !== "function") return void toaster.show("Open a drawing first", { kind: "error" });
        let text = "";
        try { text = host.pullBlock(uid)?.string ?? ""; }
        catch (error) { console.warn("[plexus] tag filter failed", error); }
        const tag = tagIn(text);
        if (!tag) return void toaster.show("No tag in this block");
        try { setTagFilter(tag); }
        catch (error) {
          console.warn("[plexus] tag filter failed", error);
          toaster.show("Could not filter regions", { kind: "error" });
        }
      };
      const heatRunner = createHeatRunner({
        doc, api, host, toaster,
        getLayer: () => mounted?.layer ?? null,
        getDrawingUid: () => mounted?.uid ?? null,
        getZ: () => mounted?.z ?? 1000,
      });
      lifecycle.add(() => heatRunner.dispose());
      runHeat = () => heatRunner.run();
      runHeatOff = () => heatRunner.stop();
      const unmountEditor = ({ unloading = false } = {}) => {
        try { endFocus(); } catch (error) { console.warn("[plexus] focus veil failed", error); }
        try { endTodo(); } catch (error) { console.warn("[plexus] todo veil failed", error); }
        try { frameListHandle?.close?.(); } catch (error) { console.warn("[plexus] frame list close failed", error); }
        frameListHandle = null;
        const current = mounted;
        mounted = null;
        closeDialogs();
        if (!current) return Promise.resolve();
        try { actions.cancelDrawingTool(); } catch (error) { console.warn("[plexus] editor cleanup failed", error); }
        if (Date.now() - navigatedAt <= 2000) {
          clearLinkTooltip(doc);
          try {
            const view = current.app ? captureView(current.app) : null;
            if (current.uid && view && Number.isFinite(view.zoom)) crumbs.noteLeft(current.uid, { scrollX: view.scrollX, scrollY: view.scrollY, zoom: view.zoom });
          } catch (error) { console.warn("[plexus] back chip failed", error); }
        }
        // The dock and the other editor chrome leave before close sync. A remount during that sync must not release the new app.
        const pending = [];
        for (const dispose of current.disposers) {
          try {
            const out = dispose();
            if (out && typeof out.then === "function") pending.push(out.catch((error) => console.warn("[plexus] editor cleanup failed", error)));
          } catch (error) { console.warn("[plexus] editor cleanup failed", error); }
        }
        const finish = () => {
          if (current.app && mounted?.app !== current.app) scenes.release(current.app);
          try { emitter.emit("editor-close", { uid: current.uid ?? null }); }
          catch (error) { console.warn("[plexus] editor-close failed", error); }
          try { packEditorEvents.fireClose({ drawingUid: current.uid ?? null }); }
          catch (error) { console.warn("[plexus] pack editor-close failed", error); }
          if (current.uid) {
            emitter.emit({ uid: current.uid, kind: "drawing" });
            warmThumbnails(current.uid);
            if (!unloading) {
              Promise.resolve(actions.refreshAfterClose(current.uid, current.hash)).catch((error) => console.warn("[plexus] refresh after close failed", error));
            }
          }
          return Promise.all(pending).then(() => undefined);
        };
        if (!unloading && current.app && current.uid && typeof actions.syncOnClose === "function") {
          let timer;
          const cap = new Promise((resolve) => { timer = setTimeout(resolve, 8000); });
          // Minimize already started this sync while the scene was still on screen.
          const job = current.closeOnce || actions.syncOnClose(current.app, current.uid);
          const sync = Promise.resolve(job).catch((error) => {
            console.warn("[plexus] close sync failed", error);
          });
          return Promise.race([sync, cap]).then(() => { clearTimeout(timer); return finish(); });
        }
        return finish();
      };
      lifecycle.add(() => unmountEditor({ unloading: true }));
      const discovery = createDiscovery({
        root: doc.body,
        onRegionButton: (btn) => regionref.claim(btn),
        onGalleryButton: (btn) => regionGallery.claim(btn),
        onSketchLogButton: (btn) => sketchLog.claim(btn),
        onAlias: (a) => regionref.claimAlias(a),
        onScan: paintGalleries,
        // A drawing block with nothing in it shows "Empty drawing. Click to draw." instead of a blank area.
        onPreview: (outer) => {
          const uid = host.blockUidFromNode(outer);
          if (!uid) return;
          const drawing = host.drawing(uid);
          // A drawing block Roam has not saved a scene for yet is empty too.
          const elements = drawing ? drawing.elements : (isDrawingBlock(host.pullBlock(uid)?.string) ? [] : null);
          const card = decorateEmptyDrawing(outer, { doc, uid, elements, open: (u) => actions?.openDrawing(u) });
          outer.classList?.toggle?.("plexus-has-empty-card", !!card);
        },
        onEditorMount: (el) => {
          const outer = el.closest(".excalidraw-outer-container");
          // show() replaces any previous bar. The unmount below clears the previous editor and must leave this bar up.
          if (outer) toolbar.show(outer);
          unmountEditor();
          const app = native.findApp(el);
          if (!app) return;
          const mountUid = host.blockUidFromNode(el);
          let mountHash = "";
          try { mountHash = (mountUid && host.drawing(mountUid)?.hash) || ""; } catch (error) { console.warn("[plexus] mount hash failed", error); }
          const history = camera.createViewHistory({ onChange: () => toolbar.refresh() });
          const mountZ = outer ? baseZIndex(doc, outer) : 1000;
          mounted = { uid: mountUid, app, el, outer, z: mountZ, disposers: [], overlay: null, hash: mountHash, history, layer: null, dock: null };
          try { emitter.emit("editor-open", { uid: mountUid }); }
          catch (error) { console.warn("[plexus] editor-open failed", error); }
          try {
            const rows = actions?.breadcrumb?.(mountUid) || [];
            const full = !!mountUid && native.activeEditor(doc)?.el === el;
            const ready = full ? crumbs.onMount(mountUid) : null;
            if (rows.length) {
              const pageRow = rows.find((row) => row.page);
              const bar = mountBreadcrumb({
                doc,
                container: outer || el,
                rows,
                onOpen: (row, opts) => (full ? crumbs.open(row, opts) : actions.openCrumb(row)),
                nav: full ? {
                  canBack: () => crumbs.nav.canBack(),
                  canForward: () => crumbs.nav.canForward(),
                  onBack: () => crumbs.back(),
                  onForward: () => crumbs.forward(),
                  onRename: (value) => actions.renameDrawing(mountUid, value),
                  switcherRows: (query) => crumbs.switcherRows(query, pageRow?.uid || crumbs.nav.origin()?.uid || null),
                  onSwitch: (row) => actions.openDrawing(row.uid),
                } : undefined,
              });
              mounted.disposers.push(() => bar.close());
              Promise.resolve(ready).then(() => bar.refresh?.()).catch(() => {});
            }
          } catch (error) { console.warn("[plexus] breadcrumb failed", error); }
          try {
            const prefs = getSettings();
            const before = captureView(app);
            const box = {
              applied: applyCanvasPrefs(app, { themeFollow: prefs.themeFollow, hostDark: isHostDark(doc), fitOnOpen: false }),
            };
            box.after = captureView(app);
            const retry = setTimeout(() => {
              try {
                if (shouldReapplyTheme(before, captureView(app), box.applied)) {
                  const again = applyCanvasPrefs(app, { themeFollow: prefs.themeFollow, hostDark: isHostDark(doc), fitOnOpen: false });
                  if (again.theme) box.applied = { ...box.applied, theme: again.theme };
                }
                const landed = captureView(app);
                if (box.applied.fit && (landed.scrollX !== before.scrollX || landed.scrollY !== before.scrollY || landed.zoom !== before.zoom)) {
                  box.after = landed;
                } else if (box.applied.theme && landed.theme === box.applied.theme) {
                  box.after = landed;
                }
              } catch (error) { console.warn("[plexus] canvas prefs failed", error); }
            }, 400);
            mounted.disposers.push(() => clearTimeout(retry));
            const applied = box.applied;
            const after = () => box.after;
            if (outer && (applied.theme || applied.fit)) {
              const onClose = (event) => {
                const hit = event.target?.closest?.(".bp3-icon-minimize, .bp3-button");
                if (!hit || !outer.contains(hit)) return;
                const minimize = hit.classList?.contains("bp3-icon-minimize") || hit.querySelector?.(".bp3-icon-minimize");
                if (!minimize) return;
                try { restoreAutomaticView(app, { before, after: after(), applied: box.applied }); }
                catch (error) { console.warn("[plexus] canvas restore failed", error); }
              };
              outer.addEventListener("pointerdown", onClose, true);
              outer.addEventListener("mousedown", onClose, true);
              outer.addEventListener("click", onClose, true);
              mounted.disposers.push(() => {
                outer.removeEventListener("pointerdown", onClose, true);
                outer.removeEventListener("mousedown", onClose, true);
                outer.removeEventListener("click", onClose, true);
              });
            }
          } catch (error) { console.warn("[plexus] canvas prefs failed", error); }
          try { mounted.disposers.push(healStaleTextEdit(app, outer ?? el)); }
          catch (error) { console.warn("[plexus] stale text edit check failed", error); }
          try { packEditorEvents.fireOpen({ drawingUid: mountUid }); }
          catch (error) { console.warn("[plexus] pack editor-open failed", error); }
          if (outer && mountUid) {
            const releaseClose = holdMinimizeClose({
              outer,
              sync: () => {
                try { packEditorEvents.fireClosing({ drawingUid: mountUid }); }
                catch (error) { console.warn("[plexus] pack editor-closing failed", error); }
                const job = actions.syncOnClose(app, mountUid);
                if (mounted?.app === app) mounted.closeOnce = job;
                return job;
              },
            });
            mounted.disposers.push(releaseClose);
          }
          if (outer && mountUid) {
            try {
              paintDrawingName(outer, nameOfDrawing((u) => host.pullBlock(u), mountUid));
              mounted.paintName = (value) => { paintDrawingName(outer, value); };
              mounted.disposers.push(() => {
                for (const node of [...(outer.querySelectorAll?.(".plexus-drawing-name") ?? [])]) node.remove?.();
              });
            } catch (error) { console.warn("[plexus] drawing name failed", error); }
          }
          try {
            const off = app.onChangeEmitter?.on?.(() => toolbar.refresh());
            if (typeof off === "function") mounted.disposers.push(off);
          } catch (error) { console.warn("[plexus] toolbar refresh subscribe failed", error); }
          if (mountUid && getSettings().conflictGuard) {
            try {
              mounted.disposers.push(installConflictGuard({
                app, api, doc, container: outer ?? el, zIndex: outer ? baseZIndex(doc, outer) : 1000,
                drawingUid: mountUid, guard, toaster, mac, compare: () => compareConflict,
                autoMerge: () => getSettings().conflictAutoMerge,
              }));
            } catch (error) { console.warn("[plexus] conflict guard failed", error); }
          }
          const onScene = createSceneNotifier({ app, uid: mountUid, emitter });
          try {
            const offScene = app.onChangeEmitter?.on?.(onScene);
            if (typeof offScene === "function") mounted.disposers.push(offScene);
          } catch (error) { console.warn("[plexus] scene subscribe failed", error); }
          const onPasteNotify = () => {
            try { emitter.emit("paste", { uid: mountUid }); }
            catch (error) { console.warn("[plexus] paste emit failed", error); }
          };
          el.addEventListener("paste", onPasteNotify, true);
          mounted.disposers.push(() => el.removeEventListener("paste", onPasteNotify, true));
          toolbar.refresh();
          mounted.disposers.push(hover.attach({ app, containerEl: el }));
          const cardText = new Map();
          mounted.disposers.push(installRefLines({ doc, app, containerEl: el, texts: cardText }));
          mounted.disposers.push(installRegionSync({
            app,
            api,
            drawingUid: mountUid,
            regionsOf: (uid) => host.regionsOf(uid),
            nameRegion: (uid, text) => actions.nameRegion(uid, text),
          }));
          const overlay = createEmbedOverlay({
            doc, api, host, app, containerEl: el, zIndex: outer ? baseZIndex(doc, outer) : 1000,
            drawingUid: mountUid, nestedOf: (uid) => nestedDrawingUids(host, uid),
            toast: (message) => toaster.show(message, { kind: "error" }),
            onStateChange: () => toolbar.refresh(),
            onLoaded: (info) => {
              actions.scheduleEmbedLabels(app);
              if (info?.anchorId) cardText.set(info.anchorId, { ref: info.ref, texts: cardTexts(info.content) });
            },
            onToggleTask: (uid) => actions.toggleTask(uid),
            createPage: (title) => host.ensurePage(title),
            onAttrEdit: (row) => actions.setPageAttr(row),
            onOpen: ({ target, sidebar }) => {
              const out = openLinkRef({ api, host, doc, win: doc.defaultView }, target, { sidebar, containerEl: el });
              if (out === "missing" || out === "failed") toaster.show("Could not open that", { kind: "error" });
            },
            onRelink: ({ anchorId }) => {
              const rect = el.getBoundingClientRect?.() ?? { left: 100, top: 100, width: 0 };
              const anchorRect = { left: rect.left + Math.max(0, (rect.width - 400) / 2), top: rect.top + 80, bottom: rect.top + 80 };
              openEmbedPicker({
                doc, api, anchorRect, zIndex: zIndexFor(el), title: "Re-link embed", placeholder: "Page or block",
                onPick: ({ ref }) => {
                  const ok = guard.guardedWrite(app, { drawingUid: mountUid, label: "Re-link embed", captureUpdate: "IMMEDIATELY", next: (current) => relinkElements(current, anchorId, ref) ?? current });
                  if (!ok) toaster.show("Could not re-link that", { kind: "error" });
                },
              });
            },
          });
          mounted.overlay = overlay;
          mounted.disposers.push(() => overlay.dispose());
          try {
            const flip = createFlipLayer({
              doc, api, host, app, containerEl: el, zIndex: outer ? baseZIndex(doc, outer) : 1000,
              toast: (message) => toaster.show(message, { kind: "error" }),
              onOpenFull: ({ uid }) => { void host.openBlock(uid, { sidebar: true }).catch((error) => console.warn("[plexus] open note failed", error)); },
              onOpenDrawing: (uid) => { void actions?.openDrawing?.(uid); },
              drawingUid: mountUid,
              onOpenElement: (drawingUid, elementId) => actions?.openElement(drawingUid, elementId),
              onFlipBadge: (id) => actions?.flipElement(id),
              getAttrName: () => getSettings().cardAttribute,
              getFlipMode: () => flipBackOf(getSettings().flipBack),
              getBackTemplate: () => getSettings().cardBackTemplate,
              onOpenPage: (title, { sidebar = false } = {}) => {
                const pageUid = host.pageUidByTitle(title);
                if (!pageUid) return;
                const opened = sidebar ? host.openBlock(pageUid, { sidebar: true, page: true }) : api.ui.mainWindow.openPage({ page: { uid: pageUid } });
                Promise.resolve(opened).catch((error) => console.warn("[plexus] open page failed", error));
              },
            });
            mounted.flip = flip;
            const refreshFlip = () => flip.refresh();
            flipRefresh = refreshFlip;
            mounted.disposers.push(() => { if (mounted?.flip === flip) mounted.flip = null; if (flipRefresh === refreshFlip) flipRefresh = () => {}; flip.dispose(); });
          } catch (error) { console.warn("[plexus] flip layer failed", error); }
          mounted.disposers.push(installEmbedF2({ containerEl: el, app, canEdit: () => actions.canEditEmbed(), onEdit: () => actions.editEmbed(), getOverrides: getCustomKeys }));
          mounted.disposers.push(installNestedOpen({ containerEl: el, app, nestedUid: () => actions.selectedNestedDrawing(), open: (uid) => actions.openDrawing(uid), canEdit: () => actions.canQuickEditEmbed(), edit: () => actions.editEmbed() }));
          mounted.disposers.push(mindmap.mount({ app, containerEl: el, outerEl: outer, zIndex: outer ? baseZIndex(doc, outer) : 1000, drawingUid: mountUid }));
          if (outer?.classList?.contains("full-screen")) {
            try {
              const mini = mountMinimap({
                doc, app, outer,
                getEnabled: () => getSettings().minimap === true,
                subscribe: (cb) => native.subscribeViewport(app, cb),
                zIndex: baseZIndex(doc, outer) + 1,
              });
              minimapRefresh = () => mini.refresh();
              mounted.disposers.push(() => {
                mini.dispose();
                if (minimapRefresh === mini.refresh) minimapRefresh = () => {};
              });
            } catch (error) { console.warn("[plexus] minimap mount failed", error); }
          }
          if (outer?.classList?.contains("full-screen")) {
            try {
              let forced = false;
              let forcedSeen = false;
              let corner = null;
              const sidebarIsOpen = () => {
                const sidebarEl = doc.querySelector(SIDEBAR_SELECTOR);
                return !!sidebarEl && (sidebarEl.getBoundingClientRect?.().width ?? 0) > 0;
              };
              const room = startFsSidebar({
                doc, win: doc.defaultView ?? globalThis, outer,
                getEnabled: () => getSettings().fsSidebarRoom !== false || forced,
                onChange: () => {
                  if (forced) {
                    if (sidebarIsOpen()) forcedSeen = true;
                    else if (forcedSeen) { forced = false; forcedSeen = false; }
                  }
                  corner?.refresh();
                },
              });
              const settle = () => {
                room.refresh();
                corner?.refresh();
                setTimeout(() => { room.refresh(); corner?.refresh(); }, 50);
              };
              const sidebarCall = (name) => {
                try {
                  const result = window.roamAlphaAPI.ui.rightSidebar[name]();
                  if (typeof result?.then === "function") return result.catch((error) => console.warn(`[plexus] sidebar ${name} failed`, error));
                } catch (error) { console.warn(`[plexus] sidebar ${name} failed`, error); }
                return undefined;
              };
              const restore = createSidebarRestore({
                isOpen: sidebarIsOpen,
                open: () => { forced = true; forcedSeen = false; Promise.resolve(sidebarCall("open")).then(settle); },
                close: () => { forced = false; forcedSeen = false; Promise.resolve(sidebarCall("close")).then(settle); },
              });
              corner = mountFsCorner({
                doc, outer,
                isOpen: sidebarIsOpen,
                open: () => restore.open(),
                close: () => restore.close(),
                onChange: settle,
              });
              mounted.disposers.push(() => { restore.restore(); });
              mounted.disposers.push(() => room.stop());
              mounted.disposers.push(() => corner.dispose());
            } catch (error) { console.warn("[plexus] sidebar room failed", error); }
          }
          mounted.disposers.push(installBackKey({ containerEl: el, app, canBack: () => history.size() > 0, onBack: () => goBack(), getOverrides: getCustomKeys }));
          mounted.disposers.push(installHotkeyGuard({ containerEl: el, run: runHotkey, doc, getOverrides: getCustomKeys }));
          const cardPop = createCropPopover({ doc, delayMs: 0 });
          let lookDot = null;
          const dropLook = () => {
            try { lookDot?.remove(); } catch { /* ignore */ }
            lookDot = null;
          };
          mounted.disposers.push(() => { dropLook(); cardPop.dispose(); });
          const peekCardCrop = (anchor) => {
            if (!anchor?.regionUid) return null;
            try {
              const block = host.pullBlock(anchor.regionUid);
              const region = block ? parseRegion(block.string) : null;
              if (!region?.supported) return null;
              const target = resolveRegionTarget(host, region);
              if (!target || target.error || !target.hash) return null;
              const gk = geometryKey(region);
              const keys = [
                png2xKey({ regionUid: anchor.regionUid, geometryKey: gk, drawingHash: target.hash }),
                cropKey({ regionUid: anchor.regionUid, geometryKey: gk, drawingHash: target.hash, tier: "svg" }),
                cropKey({ regionUid: anchor.regionUid, geometryKey: gk, drawingHash: target.hash, tier: "png" }),
              ];
              for (const key of keys) {
                const entry = cache.peek(key);
                if (entry?.url) return entry;
              }
            } catch (error) { console.warn("[plexus] card crop peek failed", error); }
            return null;
          };
          const selectCard = (id) => {
            try {
              app.updateScene({ appState: { selectedElementIds: { [id]: true }, selectedGroupIds: {} }, captureUpdate: "NEVER" });
              const found = sceneElements(app).find((item) => item && item.id === id && !item.isDeleted);
              if (!found) return;
              const b = elementBounds(found);
              const st = app.state || {};
              const zoom = st.zoom?.value || 1;
              const vr = native.viewportRectOf(app, b);
              const left = st.offsetLeft || 0;
              const top = st.offsetTop || 0;
              const off = vr.left < left || vr.top < top || vr.left + vr.width > left + (st.width || 0) || vr.top + vr.height > top + (st.height || 0);
              if (!off) return;
              const cx = (b[0] + b[2]) / 2;
              const cy = (b[1] + b[3]) / 2;
              app.updateScene({ appState: { scrollX: (st.width || 0) / (2 * zoom) - cx, scrollY: (st.height || 0) / (2 * zoom) - cy }, captureUpdate: "NEVER" });
            } catch (error) { console.warn("[plexus] card select failed", error); }
          };
          mounted.disposers.push(installCardKeys({
            containerEl: el,
            doc,
            getApp: () => app,
            getAnchors: () => {
              try { return collectAnchors(sceneElements(app), mountUid ? host.regionsOf(mountUid) : []); }
              catch (error) { console.warn("[plexus] card anchors failed", error); return []; }
            },
            getElements: () => sceneElements(app),
            getSettings,
            onSelect: selectCard,
            onCopy: (text) => {
              const clip = globalThis.navigator?.clipboard;
              const write = () => {
                if (!clip?.writeText) throw new Error("[plexus] clipboard unavailable");
                return clip.writeText(text);
              };
              Promise.resolve(native.withClipboard(write)).then(
                () => toaster.show("Link copied"),
                (error) => { console.warn("[plexus] card copy failed", error); toaster.show("Clipboard access was blocked", { kind: "error" }); },
              );
            },
            onOpen: (uid) => {
              Promise.resolve(host.openBlock(uid, { sidebar: true })).catch((error) => {
                console.warn("[plexus] card sidebar failed", error);
                toaster.show("Could not open the sidebar");
              });
            },
            onQuickLook: (anchor) => {
              const entry = peekCardCrop(anchor);
              if (!entry?.url) return false;
              dropLook();
              const vr = native.viewportRectOf(app, [anchor.x, anchor.y, anchor.x + anchor.width, anchor.y + anchor.height]);
              const dot = doc.createElement("div");
              dot.style.position = "fixed";
              dot.style.pointerEvents = "none";
              dot.style.left = `${vr.left}px`;
              dot.style.top = `${vr.top}px`;
              dot.style.width = `${Math.max(1, vr.width)}px`;
              dot.style.height = `${Math.max(1, vr.height)}px`;
              doc.body.append(dot);
              lookDot = dot;
              cardPop.show(dot, () => entry);
              return true;
            },
          }));
          const refExists = (ref) => {
            const parsed = parseEmbedRef(ref);
            if (parsed?.kind === "block") return !!api.data.pull("[:db/id]", [":block/uid", parsed.uid]);
            if (parsed?.kind === "page") return !!api.data.pull("[:db/id]", [":node/title", parsed.title]);
            return false;
          };
          mounted.disposers.push(installRefPaste({
            doc, containerEl: el, app, getSettings, exists: refExists, uid: mountUid,
            onRef: ({ ref, scenePoint }) => {
              const out = getSettings().pasteRefs === "link"
                ? actions.placeBlocks([ref], { mode: "link", scenePoint, app })
                : actions.embedFromPick({ ref, scenePoint, app });
              Promise.resolve(out).catch((error) => console.warn("[plexus] ref paste failed", error));
            },
          }));
          const noteTool = installNoteTool({
            doc, containerEl: el, app,
            canArm: () => !!mountUid,
            onPlace: (scenePoint) => Promise.resolve(actions.newNoteCard(scenePoint)).catch((error) => console.warn("[plexus] note failed", error)),
          });
          mounted.noteTool = noteTool;
          mounted.disposers.push(() => noteTool.dispose());
          mounted.disposers.push(() => pickerHandle?.close?.());
          mounted.disposers.push(() => history.clear());
          let backlinks = null;
          if (mountUid && snapshotStore.isEnabled()) {
            const scheduler = createSnapshotScheduler({ store: snapshotStore, app, drawingUid: mountUid });
            mounted.scheduler = scheduler;
            mounted.disposers.push(() => scheduler.dispose({ final: true }));
          }
          if (mountUid) {
            const layer = createRegionsLayer({
              doc, app, containerEl: el, host, drawingUid: mountUid, native,
              zIndex: outer ? baseZIndex(doc, outer) : 1000,
              labelOf,
              debug: () => getSettings().debug,
              onSelect: (regionUid) => actions.selectRegionOnDrawing(regionUid),
              onOpenSidebar: (regionUid) => {
                Promise.resolve(host.openBlock(regionUid, { sidebar: true }))
                  .then(() => toaster.show("Opened in sidebar"))
                  .catch((error) => console.warn("[plexus] open in sidebar failed", error));
              },
              onOpenComments: (regionUid, info) => {
                Promise.resolve(host.openBlockComments(regionUid, info))
                  .then(() => toaster.show("Opened comments in sidebar"))
                  .catch((error) => console.warn("[plexus] open comments failed", error));
              },
              onCommentRegion: (regionUid) => {
                Promise.resolve(actions.commentOnRegion(regionUid))
                  .catch((error) => console.warn("[plexus] comment on region failed", error));
              },
            });
            mounted.layer = layer;
            mounted.disposers.push(() => { layer.dispose(); if (mounted?.layer === layer) mounted.layer = null; });
            if (layerOn) layer.show();
            const pinChips = createPinChipsLayer({
              doc, app, containerEl: el, host, native,
              zIndex: outer ? baseZIndex(doc, outer) : 1000,
              onOpenThread: (uid) => actions.openCommentThread(uid),
              onEditMeta: (uid) => Promise.resolve(actions.pinOwnerDue(uid)).catch((error) => console.warn("[plexus] pin owner and due failed", error)),
            });
            mounted.pinChips = pinChips;
            mounted.disposers.push(() => { pinChips.dispose(); if (mounted?.pinChips === pinChips) mounted.pinChips = null; });
            let layerTimer = null;
            const onChange = (detail) => {
              if (detail?.kind === "pin") {
                try { pinChips.refresh(); } catch (error) { console.warn("[plexus] pin chips refresh failed", error); }
                return;
              }
              if (detail?.kind !== "region") return;
              if (layerTimer != null) clearTimeout(layerTimer);
              layerTimer = setTimeout(() => {
                layerTimer = null;
                try { layer.refresh(); backlinks?.refresh(); } catch (error) { console.warn("[plexus] layer refresh failed", error); }
              }, LAYER_REFRESH_MS);
            };
            emitter.on("change", onChange);
            mounted.disposers.push(() => { emitter.off("change", onChange); if (layerTimer != null) clearTimeout(layerTimer); layerTimer = null; });
          }
          mounted.disposers.push(installRoamDrop({
            doc, containerEl: el, app, zIndex: mountZ,
            exclude: mountUid,
            getMods: () => dropModsOf(getSettings?.()),
            resolve: (uid) => {
              const raw = api.data.pull("[:node/title :block/string]", [":block/uid", uid]);
              if (raw?.[":node/title"] != null) return { kind: "page", title: raw[":node/title"] };
              return raw?.[":block/string"] != null ? { kind: "block" } : null;
            },
            toast: (message) => toaster.show(message, { kind: "error" }),
            onDrop: ({ items, mode, scenePoint }) => {
              try { emitter.emit("drop", { uid: mountUid, count: items?.length ?? 0 }); }
              catch (error) { console.warn("[plexus] drop emit failed", error); }
              Promise.resolve(actions.placeBlocks(items, { mode, scenePoint, app }))
                .catch((error) => console.warn("[plexus] drop failed", error));
            },
          }));
          // "link-click" listeners may take a link over (the Snip pack opens a region zoomed to it).
          const linkClickHook = (target, sidebar) => {
            const detail = {
              uid: target?.uid ?? null,
              title: target?.title ?? null,
              sidebar: !!sidebar,
              cancelled: false,
              preventDefault() { this.cancelled = true; },
            };
            let results = [];
            try { results = emitter.emit("link-click", detail) || []; }
            catch (error) { console.warn("[plexus] link-click failed", error); return undefined; }
            return linkClickDecision(results, detail);
          };
          mounted.disposers.push(installTextLinks({
            doc, api, app, containerEl: el, zIndex: mountZ,
            toast: (message) => toaster.show(message, { kind: "error" }),
            navigate: ({ target, sidebar } = {}) => {
              const go = () => {
                if (!navigateToTarget({ api, containerEl: el, target, sidebar: !!sidebar })) return;
                if (!sidebar) navigatedAt = Date.now();
                hover.hide();
                if (sidebar) toaster.show("Opened in sidebar");
              };
              // Same hook as a link click on the canvas: a ref to a region opens its drawing zoomed to it.
              const decision = linkClickHook(target, !!sidebar);
              if (decision === false) return;
              if (decision && typeof decision.then === "function") { decision.then((v) => { if (v !== false) go(); }, go); return; }
              go();
            },
            compassOn: () => !!compassReady(),
            openCompass: ({ uid } = {}) => openUidInCompass(uid),
            getMods: () => linkModsOf(getSettings?.()),
          }));
          // unmountEditor nulls `mounted` before it runs the disposers, so close over this mount's own record.
          const own = mounted;
          mounted.disposers.push(() => {
            const dock = own.dock;
            if (!dock) return undefined;
            own.dock = null;
            return dock.dispose();
          });
          if (dockOn && mountUid) {
            try { openDock(); } catch (error) { console.warn("[plexus] dock open failed", error); }
          }
          mounted.disposers.push(installCanvasMenu({
            doc, app, containerEl: el,
            getItems: (point) => plexusCanvasItems({
              app, native, actions, openSettings, drawingUid: mountUid, guard, point, tools, mindmap, arrange,
              openPicker: (p) => openPicker(p),
              noteAt: (p) => actions.newNoteCard(sceneAt(app, p)),
              toScene: (p) => sceneAt(app, p),
              showTag: () => runShowTag(),
              snip: commandList.some((c) => c.id === "pack.snip.snip") ? () => commandList.find((c) => c.id === "pack.snip.snip")?.run({}) : undefined,
              customKeys: getSettings().customKeys,
            }),
          }));
          if (mountUid) {
            try {
              const stopLeave = actions.installAnchorLeaveWatch(app, mountUid);
              mounted.disposers.push(() => stopLeave?.());
            } catch (error) { console.warn("[plexus] anchor leave watch failed", error); }
          }
          if (mounted.uid && getSettings().showBacklinks) {
            backlinks = createCanvasBacklinks({
              doc, api, host, app, containerEl: el, drawingUid: mounted.uid, zIndex: outer ? baseZIndex(doc, outer) : 1000, native,
              openTarget: (target, { sidebar } = {}) => {
                if (!navigateToTarget({ api, containerEl: el, target, sidebar: !!sidebar })) return;
                if (!sidebar) navigatedAt = Date.now();
                hover.hide();
                if (sidebar) toaster.show("Opened in sidebar");
              },
              onAddToCanvas: (payload) => {
                try { actions.addCitedEmbed(payload); }
                catch (error) { console.warn("[plexus] add to canvas failed", error); }
              },
            });
            citeBacklinks = backlinks;
            mounted.disposers.push(() => {
              if (citeBacklinks === backlinks) citeBacklinks = null;
              backlinks.dispose();
            });
          }
          mounted.disposers.push(installLinkInterception({
            app, containerEl: el, api, getSettings,
            getMods: () => linkModsOf(getSettings?.()),
            compassOn: () => !!compassReady(),
            openCompass: ({ uid } = {}) => openUidInCompass(uid),
            isRegion: (uid) => !!parseRegion(host.pullBlock(uid)?.string)?.supported,
            openRegion: (uid) => actions.openRegion(uid).catch((error) => console.warn("[plexus] open failed", error)),
            beforeNavigate: (target, { sidebar } = {}) => linkClickHook(target, sidebar),
            onNavigate: ({ sidebar } = {}) => {
              if (!sidebar) navigatedAt = Date.now();
              hover.hide();
              if (sidebar) toaster.show("Opened in sidebar");
            },
          }));
        },
        onEditorUnmount: () => {
          toolbar.hide();
          unmountEditor();
        },
      });
      lifecycle.add(() => discovery.dispose());
      lifecycle.add(() => {
        removeEmptyDrawingCards(doc);
        for (const outer of Array.from(doc.querySelectorAll?.(".plexus-has-empty-card") ?? [])) outer.classList?.remove?.("plexus-has-empty-card");
      });
      discovery.scanExisting();
      openGallery = () => {
        if (!actions) return console.warn("[plexus] unavailable outside Roam: drawingGallery");
        try {
          galleryHandle = openDrawingGallery({
            doc,
            api: { q: (query) => api.data.q(query) },
            hashOf: (uid) => {
              try { return host.drawing(uid)?.hash || ""; }
              catch (error) { console.warn("[plexus] gallery hash failed", error); return ""; }
            },
            lookup: (key) => cache.get(key),
            openDrawing: (uid) => actions.openDrawing(uid),
            toast: (message) => toaster.show(message),
            zIndex: commandZ(),
          });
        } catch (error) { console.warn("[plexus] drawing gallery failed", error); }
      };
      openFrames = () => {
        const app = mountedApp?.();
        if (!app) { toaster.show("Open a drawing first"); return; }
        try {
          frameListHandle = openFrameList({
            doc,
            app,
            container: mounted?.el || doc.body,
            toast: (message) => toaster.show(message),
            zIndex: commandZ(),
          });
        } catch (error) { console.warn("[plexus] frame list failed", error); }
      };
    }

    const unavailable = (name) => console.warn("[plexus] unavailable outside Roam:", name);
    const run = (name) => () => {
      if (!actions) return unavailable(name);
      return actions[name]().catch((error) => console.warn("[plexus]", name, "failed", error));
    };
    const guarded = (name, fn) => () => {
      if (!fn()) return unavailable(name);
      try {
        const out = fn()();
        if (out && typeof out.catch === "function") return out.catch((error) => console.warn("[plexus]", name, "failed", error));
        return out;
      } catch (error) { console.warn("[plexus]", name, "failed", error); }
    };
    const printMode = (ctx, mode) => {
      if (!actions) return unavailable("printFrames");
      const drawingUid = native.activeEditor(doc)?.drawingUid ?? ctx?.focusedUid;
      return Promise.resolve(actions.printFrames({ drawingUid, mode })).catch((error) => console.warn("[plexus] print failed", error));
    };
    const specOf = (id) => HOTKEYS.find((h) => h.id === id)?.spec;
    const newDrawing = (where, useFocus) => (ctx) => {
      if (!actions) return unavailable("newDrawing");
      const args = useFocus === false ? { where } : { where, uid: ctx?.focusedUid };
      Promise.resolve(actions.newDrawing(args)).catch((error) => console.warn("[plexus] new drawing failed", error));
    };
    // The palette holds six entries. They attach for Cmd/Ctrl+P and drop when it closes, so typing does not scan them.
    const isMac = /mac|iphone|ipad/i.test(String(doc?.defaultView?.navigator?.platform ?? ""));
    const hk = (id) => hotkeyFor(id, { mac: isMac });
    const coreCommands = [
      { id: "newDrawingHere", group: "Drawing", when: "any", hint: "Adds a drawing in this block", keywords: ["sketch", "create"], interactive: true, label: "New drawing here", run: newDrawing("here") },
      { id: "newDrawingBelow", group: "Drawing", when: "any", hint: "Adds a drawing in a new block below", keywords: ["sketch", "create"], interactive: true, label: "New drawing below", run: newDrawing("below") },
      { id: "newDrawingPage", group: "Drawing", when: "any", hint: "Adds a drawing at the end of this page", keywords: ["sketch", "create"], interactive: true, label: "New drawing on page", run: newDrawing("page") },
      { id: "newDrawingToday", group: "Drawing", when: "any", hint: "Adds a drawing to today's daily page", keywords: ["sketch", "create", "daily"], interactive: true, label: "New drawing on today", run: newDrawing("today", false) },
      { id: "region", group: "Regions", when: { min: 1 }, hint: "Makes a crop of the selection you can embed", keywords: ["crop", "embed"], interactive: true, label: "Create region from selection", hotkey: hk("region"), run: () => runHotkey("region") },
      { id: "image", group: "Regions", when: { min: 1 }, hint: "Makes an image block from the selection", keywords: ["crop", "picture"], interactive: true, label: "Create image region", hotkey: hk("image"), run: () => runHotkey("image") },
      { id: "framesRegions", group: "Regions", when: "any", hint: "Makes a region for every frame in the drawing", keywords: ["crop", "slides"], label: "Regions for all frames", run: guarded("regionsForAllFrames", () => actions && (() => actions.regionsForAllFrames())) },
      { id: "mindmap", group: "Mind map", when: "any", hint: "Starts a mind map from the selection or a new root", keywords: ["map", "branch", "tree"], interactive: true, label: "Mind map", hotkey: hk("mindmap"), run: () => runHotkey("mindmap") },
      {
        id: "mindMapFromOutline", group: "Mind map", when: "any", hint: "Turns the focused block and its children into a map", keywords: ["map", "outline", "import"],
        interactive: true,
        label: "Mind map from outline",
        run: (ctx) => {
          if (!actions) return unavailable("mindMapFromOutline");
          return actions.mindMapFromOutline(ctx?.focusedUid).catch((error) => console.warn("[plexus] mind map failed", error));
        },
      },
      { id: "embed", group: "Cards", when: "any", hint: "Embeds a page or block as a card", keywords: ["transclude", "reference"], interactive: true, label: "Embed page or block\u2026", hotkey: hk("embed"), run: () => runHotkey("embed") },
      { id: "note", group: "Cards", when: "any", hint: "Adds a note card for you to type in", keywords: ["sticky", "card"], interactive: true, label: "New note card", hotkey: hk("note"), run: () => runHotkey("note") },
      { id: "present", group: "Present", when: "any", hint: "Starts a slide show of the open drawing", keywords: ["slideshow", "slides"], interactive: true, label: "Present open drawing", hotkey: hk("present"), run: () => runHotkey("present") },
      {
        id: "presentHere", group: "Present", when: "any", hint: "Starts the slide show from the current slide", keywords: ["slideshow", "slides"],
        interactive: true,
        label: "Present from here",
        run: (ctx) => {
          if (!actions) return unavailable("presentHere");
          const out = native.activeEditor(doc) ? actions.presentDrawing({ from: "here" }) : actions.presentFromRegion(ctx?.focusedUid);
          return Promise.resolve(out).catch((error) => console.warn("[plexus] present failed", error));
        },
      },
      {
        id: "presentOutline", group: "Present", when: "any", hint: "Shows the focused block's children as slides", keywords: ["slideshow", "outline"],
        interactive: true,
        label: "Present this outline",
        run: (ctx) => {
          if (!actions) return unavailable("presentOutline");
          return Promise.resolve(actions.presentOutline(ctx?.focusedUid)).catch((error) => console.warn("[plexus] present outline failed", error));
        },
      },
      { id: "presentLive", group: "Present", when: "any", hint: "Shows the drawing live while you draw", keywords: ["slideshow", "laser"], interactive: true, label: "Present live", run: () => (actions ? Promise.resolve(actions.presentLive()).catch((error) => console.warn("[plexus] present live failed", error)) : unavailable("presentLive")) },
      { id: "presentRegions", group: "Present", when: "any", hint: "Shows the regions a gallery filter picks as slides", keywords: ["slides", "slideshow", "deck", "gallery", "query", "filter"], interactive: true, label: "Present regions\u2026", run: (ctx) => runPresentRegions(ctx) },
      { id: "exportDrawing", group: "Drawing", when: "any", hint: "Saves the drawing as an image or file", keywords: ["png", "svg", "save", "download"], interactive: true, label: "Export drawing\u2026", run: () => (actions ? Promise.resolve(actions.exportDrawing()).catch((error) => console.warn("[plexus] export failed", error)) : unavailable("exportDrawing")) },
      { id: "exportScene", group: "Drawing", when: "any", hint: "Saves the drawing data as a file", keywords: ["json", "save", "download", "backup"], interactive: true, label: "Export scene", run: (ctx) => (actions ? Promise.resolve(actions.exportScene(ctx?.focusedUid)).catch((error) => console.warn("[plexus] export scene failed", error)) : unavailable("exportScene")) },
      { id: "importScene", group: "Drawing", when: "any", hint: "Loads drawing data from a file into this drawing", keywords: ["json", "open", "upload"], interactive: true, label: "Import scene\u2026", run: (ctx) => (actions ? Promise.resolve(actions.importScene(ctx?.focusedUid)).catch((error) => console.warn("[plexus] import scene failed", error)) : unavailable("importScene")) },
      { id: "tagElements", group: "Select and view", when: { min: 1 }, hint: "Adds a tag to the selected shapes", keywords: ["label", "filter"], interactive: true, label: "Tag elements\u2026", run: () => (actions ? Promise.resolve(actions.tagElements()).catch((error) => console.warn("[plexus] tag failed", error)) : unavailable("tagElements")) },
      { id: "showTag", group: "Select and view", when: "any", hint: "Hides everything that does not carry the tag", keywords: ["filter", "focus"], interactive: true, label: "Show only tag\u2026", run: () => Promise.resolve(runShowTag()).catch((error) => console.warn("[plexus] show tag failed", error)) },
      { id: "keepExport", group: "Drawing", when: "any", hint: "Saves a picture of the drawing next to it in the graph", keywords: ["png", "image", "snapshot"], label: "Keep export image", run: () => (actions ? Promise.resolve(actions.keepExportImage()).catch((error) => console.warn("[plexus] export image failed", error)) : unavailable("keepExport")) },
      { id: "sendRegion", group: "Regions", when: "any", hint: "Adds the region to the bottom of a page", keywords: ["crop", "page", "relation", "link"], label: "Send region to page\u2026", run: (ctx) => {
        if (!actions) return unavailable("sendRegion");
        const uid = focusedUid(ctx);
        return Promise.resolve(actions.sendRegionToPage(uid)).catch((error) => console.warn("[plexus] send region failed", error));
      } },
      { id: "keepLinks", group: "Regions", when: "any", hint: "Keeps a copy of what links to this drawing", keywords: ["backlinks", "references"], label: "Keep linked references", run: (ctx) => (actions ? Promise.resolve(actions.keepLinkedReferences(ctx?.focusedUid)).catch((error) => console.warn("[plexus] linked references failed", error)) : unavailable("keepLinks")) },
      { id: "printFrames", group: "Drawing", when: "any", hint: "Prints each frame on its own page", keywords: ["pdf", "paper"], interactive: true, label: "Print frames\u2026", run: (ctx) => printMode(ctx, "print") },
      { id: "pngFrames", group: "Drawing", when: "any", hint: "Saves each frame as a separate PNG", keywords: ["export", "images", "slides"], interactive: true, label: "PNG per frame", run: (ctx) => printMode(ctx, "png") },
      { id: "makeSlide", group: "Present", when: { min: 1 }, hint: "Wraps the selection in a frame for the slide show", keywords: ["frame", "wrap"], label: "Make slide", run: () => (actions ? Promise.resolve(actions.makeSlide()).catch((error) => console.warn("[plexus] make slide failed", error)) : unavailable("makeSlide")) },
      { id: "back", group: "Present", when: "any", hint: "Returns to the view you had before the last jump", keywords: ["undo view", "previous"], interactive: true, label: "Back to previous view", run: guarded("back", () => backCommand && (() => backCommand())) },
      { id: "insertGallery", group: "Regions", when: "any", hint: "Adds a block that shows the regions a filter picks", keywords: ["list", "grid", "query", "crops"], interactive: true, label: "Insert region gallery\u2026", run: (ctx) => runInsertGallery(ctx) },
      { id: "insertSketchLog", group: "Drawing", when: "any", hint: "Adds today's sketch log block to today's daily page", keywords: ["daily", "log", "sketches", "today", "recent"], label: "Insert sketch log", run: () => runInsertSketchLog() },
      { id: "toggleLayer", group: "Regions", when: "any", hint: "Shows or hides region outlines on the page", keywords: ["overlay", "show", "hide"], label: "Toggle regions layer", run: guarded("toggleLayer", () => toggleLayer && (() => toggleLayer())) },
      { id: "dock", group: "Select and view", when: "any", hint: "Shows or hides the outline beside the drawing", keywords: ["sidebar", "panel"], interactive: true, label: "Toggle outline dock", hotkey: hk("dock"), run: () => runHotkey("dock") },
      { id: "dockParent", group: "Select and view", when: "any", hint: "Moves the outline dock up to the parent block", keywords: ["sidebar", "up"], interactive: true, label: "Outline dock: show parent", run: () => (showDockParent ? showDockParent() : unavailable("dockParent")) },
      { id: "refreshCrops", group: "Maintenance", when: "any", hint: "Redraws the crops of the open drawing", keywords: ["regions", "thumbnails"], label: "Refresh crops for open drawing", run: run("refreshCropsForOpenDrawing") },
      { id: "clearCache", group: "Maintenance", when: "any", hint: "Throws away cached crops so they draw fresh", keywords: ["regions", "thumbnails", "reset"], label: "Clear crop cache", run: run("clearCache") },
      { id: "auditPage", group: "Maintenance", when: "any", hint: "Checks this page for broken regions", keywords: ["regions", "check", "repair"], interactive: true, label: "Audit regions on this page", run: guarded("auditPage", () => audit && (() => audit("page"))) },
      { id: "auditGraph", group: "Maintenance", when: "any", hint: "Checks the whole graph for broken regions", keywords: ["regions", "check", "repair"], interactive: true, label: "Audit regions in graph", run: guarded("auditGraph", () => audit && (() => audit("graph"))) },
      { id: "restore", group: "Drawing", when: "any", hint: "Puts the drawing back as it was before Plexus changed it", keywords: ["undo", "revert", "history"], label: "Restore before last Plexus change", run: guarded("restore", () => actions && (() => actions.restoreBeforeLastPlexusChange())) },
      { id: "restoreVersion", group: "Drawing", when: "any", hint: "Pick an older saved version of this drawing", keywords: ["history", "revert", "undo"], interactive: true, label: "Restore an earlier version\u2026", run: () => (tools ? tools.restore() : unavailable("restoreVersion")) },
      { id: "compareVersion", group: "Drawing", when: "any", hint: "See what changed since an earlier version and step through versions", keywords: ["history", "diff", "changes", "time travel"], interactive: true, label: "Compare with an earlier version\u2026", run: () => (tools ? Promise.resolve(tools.compare()).catch((error) => console.warn("[plexus] compare failed", error)) : unavailable("compareVersion")) },
      { id: "removeOldVersions", group: "Maintenance", when: "any", hint: "Deletes older saved versions of this drawing", keywords: ["history", "clean", "prune", "snapshots"], label: "Remove old versions\u2026", run: () => (tools ? Promise.resolve(tools.removeVersions()).catch((error) => console.warn("[plexus] remove versions failed", error)) : unavailable("removeOldVersions")) },
      { id: "chartFromJson", group: "Mind map", when: "any", hint: "Builds a cause-and-effect chart from JSON you paste", keywords: ["fishbone", "import", "diagram"], interactive: true, label: "Cause-and-effect from JSON\u2026", run: () => (tools ? tools.chart() : unavailable("chartFromJson")) },
      { id: "drawingToOutline", group: "Drawing", when: "any", hint: "Writes the drawing's text into blocks on the page", keywords: ["export", "blocks", "text"], interactive: true, label: "Drawing to outline\u2026", run: (ctx) => (tools ? tools.outline(ctx) : unavailable("drawingToOutline")) },
      { id: "copyMarkdown", group: "Drawing", when: "any", hint: "Copies the drawing as Roam markdown", keywords: ["clipboard", "export", "text"], label: "Copy as Roam markdown", run: (ctx) => (tools ? tools.copyMarkdown(ctx) : unavailable("copyMarkdown")) },
      { id: "mmLayoutRight", group: "Mind map", when: "any", hint: "Lays the map out to the right of the root", keywords: ["direction"], label: "Mind map layout: Right", run: () => (tools ? tools.setLayout("right") : unavailable("mmLayout")) },
      { id: "mmLayoutCause", group: "Mind map", when: "any", hint: "Lays the map out as a cause-and-effect chart", keywords: ["fishbone", "direction"], label: "Mind map layout: Cause", run: () => (tools ? tools.setLayout("cause") : unavailable("mmLayout")) },
      { id: "mmLayoutFishbone", group: "Mind map", when: "any", hint: "Lays the map out as a fishbone", keywords: ["cause", "direction"], label: "Mind map layout: Fishbone", run: () => (tools ? tools.setLayout("fishbone") : unavailable("mmLayout")) },
      { id: "mmLayoutFlow", group: "Mind map", when: "any", hint: "Lays the map out as a left-to-right flow", keywords: ["direction", "process"], label: "Mind map layout: Flow", run: () => (tools ? tools.setLayout("flow") : unavailable("mmLayout")) },
      { id: "mmLayoutBoth", group: "Mind map", when: "any", hint: "Spreads branches on both sides of the root", keywords: ["direction", "balanced"], label: "Mind map layout: Both sides", run: () => (tools ? tools.setLayout("both") : unavailable("mmLayout")) },
      { id: "mmLayoutOrg", group: "Mind map", when: "any", hint: "Lays the map out top-down like an org chart", keywords: ["direction", "tree", "hierarchy"], label: "Mind map layout: Org chart", run: () => (tools ? tools.setLayout("org") : unavailable("mmLayout")) },
      { id: "insertTemplate", group: "Drawing", when: "any", hint: "Adds a saved template to this drawing", keywords: ["stencil", "snippet"], interactive: true, label: "Insert template\u2026", run: () => (tools ? tools.insertTemplate() : unavailable("insertTemplate")) },
      { id: "newFromTemplate", group: "Drawing", when: "any", hint: "Starts a new drawing from a saved template", keywords: ["stencil", "snippet", "create"], interactive: true, label: "New drawing from template\u2026", run: (ctx) => (tools ? tools.newFromTemplate(ctx) : unavailable("newFromTemplate")) },
      { id: "saveTemplate", group: "Drawing", when: { min: 1 }, hint: "Saves the selection so you can reuse it", keywords: ["stencil", "snippet"], interactive: true, label: "Save selection as template\u2026", run: () => (tools ? tools.saveTemplate() : unavailable("saveTemplate")) },
      { id: "mmAttrEdges", group: "Mind map", when: "any", hint: "Draws attribute blocks as labelled connections", keywords: ["relations", "labels"], label: "Mind map: attribute blocks as edges", run: () => (tools ? tools.toggleAttrEdges() : unavailable("mmAttrEdges")) },
      { id: "mmPasteOutline", group: "Mind map", when: "any", hint: "Pastes an indented list as a new branch", keywords: ["import", "outline", "clipboard"], interactive: true, label: "Paste outline as branch\u2026", run: () => (tools ? tools.pasteOutline() : unavailable("mmPasteOutline")) },
      { id: "mmSubmap", group: "Mind map", when: "any", hint: "Opens the map behind the selected node's link", keywords: ["child", "open", "link"], interactive: true, label: "Submap from link", run: () => (tools ? tools.openLinked() : unavailable("mmSubmap")) },
      { id: "mmShape", group: "Mind map", when: "any", hint: "Switches the node shape for the whole map", keywords: ["style", "cycle"], label: "Mind map shape", run: () => (tools ? tools.cycleStyle("shape") : unavailable("mmShape")) },
      { id: "mmConnector", group: "Mind map", when: "any", hint: "Switches the line style for the whole map", keywords: ["style", "cycle", "arrow"], label: "Mind map connector", run: () => (tools ? tools.cycleStyle("connector") : unavailable("mmConnector")) },
      { id: "mmPalette", group: "Mind map", when: "any", hint: "Switches the colour palette for the whole map", keywords: ["style", "cycle", "colour"], label: "Mind map palette", run: () => (tools ? tools.cycleStyle("palette") : unavailable("mmPalette")) },
      { id: "mmContrast", group: "Mind map", when: "any", hint: "Switches the contrast level for the whole map", keywords: ["style", "cycle", "colour"], label: "Mind map contrast", run: () => (tools ? tools.cycleStyle("contrast") : unavailable("mmContrast")) },
      { id: "captionCleanupDryRun", group: "Maintenance", when: "any", hint: "Lists placeholder captions it would clear, changes nothing", keywords: ["preview", "check"], interactive: true, label: "Clear placeholder captions (dry run)", run: run("captionCleanupDryRun") },
      { id: "undoCaptionCleanup", group: "Maintenance", when: "any", hint: "Puts back the captions the last cleanup cleared", keywords: ["revert", "restore"], label: "Undo caption cleanup", run: run("undoCaptionCleanup") },
      { id: "legacyDryRun", group: "Maintenance", when: "any", hint: "Lists old-format drawings it would convert, changes nothing", keywords: ["migrate", "preview", "check"], interactive: true, label: "Legacy drawings (dry run)", run: run("legacyDryRun") },
      { id: "focusMode", group: "Select and view", when: "any", hint: "Dims everything except the selected shapes", keywords: ["isolate", "zen"], interactive: true, label: "Focus mode", run: () => runFocusMode() },
      { id: "todoMode", group: "Select and view", when: "any", hint: "Shows TODO state on cards and lets you tick them", keywords: ["tasks", "checkbox"], interactive: true, label: "Todo mode", run: () => runTodoMode() },
      { id: "embedQuery", group: "Cards", when: "any", hint: "Embeds the results of a Roam query as a card", keywords: ["search", "results"], label: "Embed query results", run: (ctx) => runEmbedQuery(ctx) },
      { id: "embedChildren", group: "Cards", when: "any", hint: "Embeds the children of a page as cards", keywords: ["blocks", "outline"], label: "Embed page children", run: (ctx) => runEmbedChildren(ctx) },
      { id: "linkSelected", group: "Links", when: { min: 1 }, hint: "Links the blocks behind two shapes or one arrow", keywords: ["connect", "relation", "reference"], label: "Link selected", run: () => runLinkSelected() },
      { id: "filterRegions", group: "Regions", when: "any", hint: "Shows only regions that carry a tag", keywords: ["filter", "hide"], label: "Filter regions by tag", run: (ctx) => runFilterTag(ctx) },
      { id: "heatRegions", group: "Regions", when: "any", hint: "Colours regions by an attribute or by how many blocks reference them", keywords: ["heat", "colour", "color", "attribute", "references", "map"], interactive: true, label: "Colour regions by\u2026", run: () => runHeat() },
      { id: "heatRegionsOff", group: "Regions", when: "any", hint: "Removes the region colours and the legend", keywords: ["heat", "colour", "color", "clear"], interactive: true, label: "Stop colouring regions", run: () => runHeatOff() },
      { id: "lockSelection", group: "Select and view", when: { min: 1 }, hint: "Locks the selection, or unlocks it if locked", keywords: ["freeze", "protect"], label: "Lock or unlock selection", run: () => runLockAction("toggleElementLock") },
      { id: "unlockAll", group: "Select and view", when: "any", hint: "Unlocks every locked shape in the drawing", keywords: ["unfreeze"], label: "Unlock all", run: () => runLockAction("unlockAllElements") },
      { id: "copyDiagnostics", group: "Maintenance", when: "any", hint: "Copies version and setting details for a bug report", keywords: ["debug", "support", "info"], label: "Copy diagnostics", run: () => Promise.resolve(runDiagnostics()).catch((error) => console.warn("[plexus] diagnostics failed", error)) },
      { id: "whereCited", group: "Regions", when: { min: 1 }, hint: "Shows where the selected link or region is used", keywords: ["backlinks", "references", "usage"], interactive: true, label: "Where is this cited?", run: () => {
        const editor = native.activeEditor(doc);
        const ids = editor?.app ? native.selectedElementIds(editor.app) : [];
        if (citeBacklinks?.cite?.(ids)) return;
        toaster.show("Select a page link, region, or mind-map node");
      } },
      { id: "showInCompass", group: "Compass", when: "any", hint: "Opens the selection's page in Compass", keywords: ["navigate", "graph"], interactive: true, label: "Show in Compass", run: (ctx) => showInCompass(ctx) },
      { id: "turnIntoPage", group: "Cards", when: { min: 1, max: 1, types: ["text"] }, hint: "Creates a page from the text and embeds it", keywords: ["convert", "promote"], label: "Turn into page", run: () => {
        if (!actions) return unavailable("turnIntoPage");
        return Promise.resolve(actions.turnInto("page-embed")).catch((error) => console.warn("[plexus] turn into page failed", error));
      } },
      { id: "insertImage", group: "Drawing", when: "any", hint: "Adds an image or another drawing from your graph", keywords: ["picture", "upload", "paste"], interactive: true, label: "Insert image or drawing\u2026", run: run("insertImageOrDrawing") },
      { id: "drawingName", group: "Drawing", when: "any", hint: "Names this drawing so you can find it", keywords: ["title", "rename"], interactive: true, label: "Drawing name\u2026", run: (ctx) => {
        if (!actions) return unavailable("drawingName");
        return Promise.resolve(actions.setDrawingName(ctx?.focusedUid)).catch((error) => console.warn("[plexus] drawing name failed", error));
      } },
      { id: "taskCard", group: "Cards", when: "any", hint: "Adds a card for a TODO block", keywords: ["todo", "checkbox"], interactive: true, label: "Task card\u2026", run: (ctx) => {
        if (!actions) return unavailable("taskCard");
        return Promise.resolve(actions.taskCard(ctx?.focusedUid)).catch((error) => console.warn("[plexus] task card failed", error));
      } },
      { id: "pageCard", group: "Cards", when: "any", hint: "Adds a card that shows a page", keywords: ["embed", "reference"], interactive: true, label: "Page card\u2026", run: () => {
        if (!actions) return unavailable("pageCard");
        return Promise.resolve(actions.pageCard()).catch((error) => console.warn("[plexus] page card failed", error));
      } },
      { id: "liveQuery", group: "Cards", when: "any", hint: "Adds a card that keeps a Roam query up to date", keywords: ["search", "results"], interactive: true, label: "Live query\u2026", run: () => {
        if (!actions) return unavailable("liveQuery");
        return Promise.resolve(actions.liveQuery()).catch((error) => console.warn("[plexus] live query failed", error));
      } },
      { id: "stickyNote", group: "Cards", when: "any", hint: "Adds a coloured sticky note", keywords: ["note", "card"], label: "Sticky note", run: () => (actions ? Promise.resolve(actions.stickyNote()).catch((error) => console.warn("[plexus] sticky note failed", error)) : unavailable("stickyNote")) },
      { id: "numberStamp", group: "Cards", when: "any", hint: "Adds the next number in a circle", keywords: ["counter", "step"], label: "Number stamp", run: () => (actions ? Promise.resolve(actions.numberStamp()).catch((error) => console.warn("[plexus] number stamp failed", error)) : unavailable("numberStamp")) },
      { id: "stackSelection", group: "Arrange", when: { min: 1 }, hint: "Adds a copy of the selection behind it, offset", keywords: ["pile", "copy", "layer"], label: "Stack", run: () => (actions ? Promise.resolve(actions.stackSelection()).catch((error) => console.warn("[plexus] stack failed", error)) : unavailable("stackSelection")) },
      { id: "drawingGallery", group: "Drawing", when: "any", hint: "Browse every drawing in the graph", keywords: ["list", "open", "find"], interactive: true, label: "Drawing gallery", run: () => openGallery() },
      { id: "frameList", group: "Present", when: "any", hint: "Lists the frames of the open drawing and jumps to one", keywords: ["slides", "jump", "navigate"], interactive: true, label: "Frame list", run: () => openFrames() },
      { id: "exportMermaid", group: "Drawing", when: "any", hint: "Copies the drawing as Mermaid text", keywords: ["diagram", "flowchart", "clipboard"], label: "Export mermaid", run: (ctx) => (actions ? Promise.resolve(actions.exportMermaid(ctx?.focusedUid)).catch((error) => console.warn("[plexus] export mermaid failed", error)) : unavailable("exportMermaid")) },
      { id: "importMermaid", group: "Drawing", when: "any", hint: "Draws the focused Mermaid code block (scripts and agents: pack.mermaid.diagram with the text)", keywords: ["diagram", "flowchart", "paste"], label: "Import mermaid", run: (ctx) => (actions ? Promise.resolve(actions.importMermaid(ctx?.focusedUid)).catch((error) => console.warn("[plexus] import mermaid failed", error)) : unavailable("importMermaid")) },
      { id: "nestDrawing", group: "Drawing", when: "any", hint: "Puts another drawing inside this one", keywords: ["embed", "child"], interactive: true, label: "Nest drawing", run: () => (actions ? Promise.resolve(actions.nestDrawing()).catch((error) => console.warn("[plexus] nest drawing failed", error)) : unavailable("nestDrawing")) },
      { id: "inbox", group: "Cards", when: "any", hint: "Opens the tray of things waiting to be placed", keywords: ["queue", "drop"], interactive: true, label: "Inbox tray", run: () => (actions ? Promise.resolve(actions.openInbox()).catch((error) => console.warn("[plexus] inbox failed", error)) : unavailable("inbox")) },
      { id: "transclude", group: "Cards", when: "any", hint: "Shows a block live inside the drawing", keywords: ["embed", "reference"], label: "Transclude block", run: () => (actions ? Promise.resolve(actions.transcludeBlock()).catch((error) => console.warn("[plexus] transclude failed", error)) : unavailable("transclude")) },
      { id: "flipShape", group: "Cards", when: { min: 1 }, hint: "Turns the shape or card over to show its note", keywords: ["back", "turn", "note", "card", "reverse"], label: "Flip shape", run: () => (actions ? Promise.resolve(actions.flipSelection()).catch((error) => console.warn("[plexus] flip failed", error)) : unavailable("flipShape")) },
      { id: "flipAll", group: "Cards", when: "any", hint: "Turns over every card in view that has a block back, the nearest first", keywords: ["cards", "backs", "all", "show"], label: "Flip all", run: () => (actions ? Promise.resolve(actions.flipAll()).catch((error) => console.warn("[plexus] flip all failed", error)) : unavailable("flipAll")) },
      { id: "flipAllBack", group: "Cards", when: "any", hint: "Turns every flipped card back to its front", keywords: ["cards", "backs", "front", "hide"], label: "Flip all back", run: () => (actions ? Promise.resolve(actions.flipBackAll()).catch((error) => console.warn("[plexus] flip back failed", error)) : unavailable("flipAllBack")) },
      { id: "commentPin", group: "Cards", when: "any", hint: "Drops a pin you can type a comment into", keywords: ["note", "annotate"], interactive: true, label: "Comment pin", run: () => (actions ? Promise.resolve(actions.commentPin()).catch((error) => console.warn("[plexus] comment pin failed", error)) : unavailable("commentPin")) },
      { id: "pinOwnerDue", group: "Cards", when: { min: 1 }, hint: "Sets the owner and due date on a comment pin", keywords: ["comment", "pin", "owner", "due", "date", "assign"], interactive: true, label: "Pin owner and due\u2026", run: () => (actions ? Promise.resolve(actions.pinOwnerDue()).catch((error) => console.warn("[plexus] pin owner and due failed", error)) : unavailable("pinOwnerDue")) },
      { id: "commentRegion", group: "Regions", when: "any", hint: "Adds a Roam comment to the selected region", keywords: ["region", "comment", "thread", "discuss"], interactive: true, label: "Comment on region\u2026", run: (ctx) => (actions ? Promise.resolve(actions.commentOnRegion(undefined, undefined, ctx?.focusedUid)).catch((error) => console.warn("[plexus] comment on region failed", error)) : unavailable("commentRegion")) },
      { id: "settings", group: "Regions", when: "any", hint: "Opens the Plexus settings", keywords: ["preferences", "options", "config"], interactive: true, label: "Region settings", run: () => openSettings() },
    ];
    const packEnv = createPackEnv({
      doc, native, api, getSettings,
      guard: packParts?.guard, saveVersion: packParts?.saveVersion, toaster: packParts?.toaster, measure: packParts?.measure, host: packParts?.host,
      getPublicApi: () => packParts?.publicApi ?? null,
      openList, editorEvents: packEditorEvents, zIndex: () => Math.max(commandZ() + 2, 100003),
      setSetting: (id, value) => writeSetting(extensionAPI, id, value),
      getCommands: () => applyHotkeysToCommands(commandList, getCustomKeys(), { mac: isMac }),
      openCommands: () => openCommandList(),
      getFlip: () => (actions ? { flipSelection: () => actions.flipSelection(), layer: actions.flipLayer?.() ?? null } : null),
    });
    clipHighlight = (uid) => clipFromHighlight(packEnv, uid);
    toolbarPens = penControls(packEnv);
    // A drawing that was already open got its toolbar before the pens existed; tell it to add the pen slots now.
    try { doc.dispatchEvent?.(new (doc.defaultView?.CustomEvent ?? globalThis.CustomEvent)(PENS_CHANGE_EVENT)); } catch { /* no event target */ }
    settingsNotifier = createSettingsNotifier({ read: getSettings, notify: (key, value) => packEnv.setSetting(key, value) });
    lifecycle.add(() => { settingsNotifier = null; });
    const commandList = [...coreCommands, ...packCommands(packEnv, { taken: coreCommands.map((c) => c.label.toLowerCase()) })];
    installReady?.();
    lifecycle.add(packSetups(packEnv));
    lifecycle.add(startOutlineMarks({ doc, host: packParts?.host, api, getSettings, openAt: (row) => actions?.openElement(row.drawingUid, row.elementId), openBack: (row) => actions?.openElement(row.drawingUid, row.elementId, { flip: true }), openNotes: (row, uid) => actions?.openNotesBlock(uid), onEditorClose: packEnv.onEditorClose, onSettingChange: packEnv.onSettingChange }));
    lifecycle.add(() => packEditorEvents.clear());
    let commandListHandle = null;
    lifecycle.add(() => { commandListHandle?.close?.(); commandListHandle = null; });
    lifecycle.add(() => {
      try { galleryHandle?.close?.(); } catch (error) { console.warn("[plexus] gallery close failed", error); }
      try { frameListHandle?.close?.(); } catch (error) { console.warn("[plexus] frame list close failed", error); }
      galleryHandle = null;
      frameListHandle = null;
    });
    const openCommandList = () => {
      try {
        const focusedUid = globalThis.roamAlphaAPI?.ui?.getFocusedBlock?.()?.["block-uid"];
        const commands = applyHotkeysToCommands(commandsWithCompass(commandList, !!compassReady()), getCustomKeys(), { mac: isMac });
        const app = native.activeEditor(doc)?.app;
        let selection = { open: false, count: 0, byType: {} };
        if (app) {
          selection = selectionSummary(app.getSceneElementsIncludingDeleted?.() ?? [], new Set(native.selectedElementIds(app)));
        }
        let pinned = parsePins(getSettings().toolbarPins);
        if (!pinned.length) pinned = parsePins(extensionAPI.settings.get("toolbarPins"));
        const onPin = (id, nowPinned) => {
          try {
            const next = pinned.filter((x) => x !== id);
            if (nowPinned) next.push(id);
            pinned = next.slice(-12);
            packEnv.setSetting("toolbarPins", JSON.stringify(pinned));
          } catch (error) { console.warn("[plexus] pin failed", error); }
        };
        const groupOrder = [
          "Drawing", "Regions", "Cards", "Mind map", "Present", "Select and view", "Arrange", "Layout", "Style", "Text",
          "Lines", "Arrows", "Shapes", "Frames", "Links", "Images", "Pens", "Paste", "Import", "Files", "Generate",
          "Sketch", "Mermaid", "Slides", "Shape library", "Frameworks", "Boards", "Compass", "Canvas", "Viewer", "Clippings",
          "Browse", "Options", "Agent", "Maintenance",
        ];
        commandListHandle = openList({ doc, commands, ctx: { focusedUid }, zIndex: commandZ(), mac: isMac, selection, pinned, onPin, groupOrder });
      } catch (error) { console.warn("[plexus] command list failed", error); }
    };
    // A pack command by its id, run as the command list would run it.
    const runPackCommand = (id) => {
      const row = commandList.find((c) => c.id === id);
      if (!row) return unavailable(id);
      const focusedUid = globalThis.roamAlphaAPI?.ui?.getFocusedBlock?.()?.["block-uid"];
      return Promise.resolve(row.run({ focusedUid })).catch((error) => console.warn("[plexus]", id, "failed", error));
    };
    // Typing in a drawing's text or a Plexus panel keeps the key.
    const typingInDrawing = (event) => {
      const app = mountedApp?.();
      const target = event?.target;
      const tag = String(target?.tagName ?? "").toLowerCase();
      const typing = tag === "textarea" || tag === "input" || target?.isContentEditable === true;
      return !!(app && (app.state?.editingTextElement || (typing && target.closest?.(".excalidraw-outer-container, .plexus-portal"))));
    };
    const paletteSpecOf = (id) => {
      const s = resolveKey(id, getCustomKeys());
      return s || undefined;
    };
    const paletteHandle = attachLazyPalette({
      doc,
      palette: extensionAPI.ui.commandPalette,
      lifecycle,
      matchMindMap: (event) => {
        const s = resolveKey("mindmap", getCustomKeys());
        return !!s && !event.repeat && matchesSpec(event, s);
      },
      onMindMap: (event) => {
        if (typingInDrawing(event)) return false;
        runHotkey("mindmap");
        return true;
      },
      chords: [{
        code: "KeyC",
        match: (event) => {
          const s = resolveKey("capture", getCustomKeys());
          return !!s && !event.repeat && matchesSpec(event, s);
        },
        run: (event) => {
          // Inside a drawing, default Shift+Alt+C stays Excalidraw's "Copy as PNG"; Capture note is in the command list there.
          const s = resolveKey("capture", getCustomKeys());
          if (typingInDrawing(event) || (s === "alt-shift-c" && event?.target?.closest?.(".excalidraw"))) return false;
          void runPackCommand("pack.capture.capture");
          return true;
        },
      }],
      commands: () => {
        const mmKey = paletteSpecOf("mindmap");
        const capKey = paletteSpecOf("capture");
        return [
          {
            label: "Plexus: Commands\u2026",
            callback: openCommandList,
          },
          { label: "Plexus: Mind map", callback: () => runHotkey("mindmap"), ...(mmKey ? { "default-hotkey": mmKey } : {}) },
          { label: "Plexus: Capture note\u2026", callback: () => { void runPackCommand("pack.capture.capture"); }, ...(capKey ? { "default-hotkey": capKey } : {}) },
          { label: PALETTE_LABEL, callback: () => { void runPackCommand("pack.browser.drawings"); } },
          { label: "Plexus: Upgrade library storage", callback: () => { void runPackCommand("pack.library.upgradeLibrary"); } },
          // Works from a plain text block with no drawing open: opens or makes the block's drawing.
          { label: FLIP_TO_DRAWING_LABEL, callback: () => { void runPackCommand("pack.flip.flip-to-drawing"); } },
        ];
      },
    });
    lifecycle.add(packEnv.onSettingChange((key) => {
      // Plexus's own dialog and pack writes land here; the Depot panel also calls scheduleRefresh itself.
      if (!key || FLIP_REFRESH_KEYS.has(key)) {
        try { flipRefresh(); } catch (error) { console.warn("[plexus] flip refresh failed", error); }
      }
      if (!key || key === "customKeys") {
        toolbarRefresh();
        paletteHandle?.refresh?.();
        settingsRefreshShortcuts();
      }
    }));
    try {
      const slash = extensionAPI.ui?.slashCommand ?? globalThis.roamAlphaAPI?.ui?.slashCommand;
      await lifecycle.command(slash, {
        label: "Sketch here",
        callback: (ctx) => {
          const uid = ctx?.["block-uid"] ?? globalThis.roamAlphaAPI?.ui?.getFocusedBlock?.()?.["block-uid"];
          if (!actions) { unavailable("newDrawing"); return ""; }
          Promise.resolve(actions.newDrawing({ where: "here", uid })).catch((error) => console.warn("[plexus] new drawing failed", error));
          return "";
        },
      });
    } catch (error) { console.warn("[plexus] slash command unavailable", error); }
    console.info(`[plexus] Loaded v${extension?.version || "development"}`);
  } catch (error) {
    if (activeLifecycle === lifecycle) activeLifecycle = null;
    await lifecycle.dispose().catch((cleanupError) => console.error(cleanupError));
    throw error;
  }

  // Roam invokes this cleanup immediately before onunload.
  return async () => {
    if (activeLifecycle === lifecycle) activeLifecycle = null;
    await lifecycle.dispose();
    await new Promise((r) => setTimeout(r, 0));
    sweepExtensionDom(globalThis.document);
  };
}

export async function onunload() {
  const lifecycle = activeLifecycle;
  activeLifecycle = null;
  if (lifecycle) await lifecycle.dispose();
  await new Promise((r) => setTimeout(r, 0));
  sweepExtensionDom(globalThis.document);
  console.info("[plexus] Unloaded");
}

export default { onload, onunload };
