/** Entry point for the sandboxed custom-model renderer preload. */
import { createPreloadState } from './types';
import { setActionBusyGuard } from './themeAndDom';
import { createGoogleFleetPanel } from './googleFleetPanel';
import { createModelManagerPanel } from './modelManagerPanel';
import { createPickerObserver } from './pickerObserver';

window.addEventListener('DOMContentLoaded', () => {
  const state = createPreloadState();
  setActionBusyGuard(() => state.fleetBusy);
  const googleFleet = createGoogleFleetPanel(state);
  const modelManager = createModelManagerPanel(state, googleFleet);
  const pickerObserver = createPickerObserver(state);

  state.onRenderGoogleFleet = googleFleet.renderGoogleFleet;
  state.onRefreshFleetQuotas = googleFleet.refreshFleetQuotas;
  state.onModelsChanged = modelManager.modelsChanged;
  state.onRenderCustomModelsList = modelManager.renderCustomModelsList;
  state.onOpenModelModal = modelManager.openModelModal;
  state.onOpenImportExport = modelManager.openImportExport;
  state.onDiscoverLocal = modelManager.discoverLocal;
  state.onOpenGateway = modelManager.openGateway;
  state.onOpenDiagnostics = modelManager.openDiagnostics;
  state.onFindSettingsMount = pickerObserver.findSettingsMount;
  state.onSyncModelTriggerEffort = pickerObserver.syncModelTriggerEffort;

  pickerObserver.setupInjectionObserver();
});
