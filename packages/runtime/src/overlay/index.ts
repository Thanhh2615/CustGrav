/** Entry point for the sandboxed custom-model renderer preload. */
import { createPreloadState } from './types';
import { initUiLocale } from './i18n';
import { readUiPrefs, setActionBusyGuard } from './theme-and-dom';
import { createGoogleFleetPanel } from './google-fleet-panel';
import { createModelManagerPanel } from './model-manager-panel';
import { createPickerObserver } from './picker-observer';

window.addEventListener('DOMContentLoaded', () => {
  initUiLocale(readUiPrefs().language ?? 'auto');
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
  state.onOpenOrchestratorRoles = modelManager.openOrchestratorRoles;
  state.onFindSettingsMount = pickerObserver.findSettingsMount;
  state.onSyncModelTriggerEffort = pickerObserver.syncModelTriggerEffort;
  state.onNotifyConfigChange = pickerObserver.notifyConfigChange;
  state.onRequestRestart = pickerObserver.requestRestart;

  pickerObserver.setupInjectionObserver();
});
