/** Google Cloud Code account manager panel and multi-account quota fleet view. */
import { ipcRenderer } from 'electron';
import {
  AccountQuota,
  ActionResult,
  CustomModelEntry,
  GoogleAccountEntry,
  GoogleFleetPanel,
  PreloadState,
  QuotaBucket,
  QuotaCacheEntry,
  requireSuccess,
  storageAPI,
} from './types';
import {
  button,
  captureScrollPosition,
  element,
  field,
  isMaskedSecret,
  jsonField,
  openModal,
  readNumber,
  selectField,
  setStatus,
  statusNode,
} from './theme-and-dom';

export function createGoogleAccountPanel(
  state: PreloadState,
  parent: HTMLElement,
  initialAccounts: GoogleAccountEntry[],
  modelName?: string,
): () => GoogleAccountEntry[] {
  let accounts = initialAccounts.map((account) => ({ ...account }));
  const locallyEdited = new Set<string>();
  let accountOperationAttempt = 0;
  let accountOperationPending = false;
  const panel = element('details');
  panel.open = true;
  panel.append(element('summary', '', 'Google accounts'));
  panel.append(
    element(
      'p',
      'agy-muted',
      'Add up to 50 accounts you own using Antigravity sign-in, your Desktop OAuth client, or a credential file. Save the model to retain changes. Existing secrets stay masked. Prepare account checks the Cloud Code project and may activate the available free tier.',
    ),
  );
  const list = element('div');
  list.id = 'agy-google-accounts-list';
  const editor = element('div');
  const status = statusNode();
  const randomId = () => `account-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const addAccount = (account: GoogleAccountEntry) => {
    if (!account.id || (!account.refreshToken && !account.accessToken))
      throw new Error('An account needs an ID and a refresh token or access token.');
    if (account.refreshToken && !account.clientId)
      throw new Error('An OAuth client ID is required with a refresh token.');
    const index = accounts.findIndex((value) => value.id === account.id);
    if (index < 0) {
      if (accounts.length >= 50) throw new Error('A model can contain at most 50 Google accounts.');
      accounts.push(account);
    } else accounts[index] = account;
    locallyEdited.add(account.id);
    renderAccounts();
  };
  function editAccount(account?: GoogleAccountEntry): void {
    editor.replaceChildren();
    editor.append(element('h3', '', account ? 'Edit account' : 'Add account credentials'));
    const accountGrid = element('div', 'agy-grid');
    const id = field(accountGrid, 'Account ID', 'agy-account-id', account?.id || randomId());
    const label = field(accountGrid, 'Label', 'agy-account-label', account?.label || '');
    const clientId = field(accountGrid, 'Desktop OAuth client ID', 'agy-account-client-id', account?.clientId || '');
    const clientSecret = field(
      accountGrid,
      'OAuth client secret (if required)',
      'agy-account-client-secret',
      account?.clientSecret || '',
      'password',
    );
    const refresh = field(
      accountGrid,
      'Refresh token',
      'agy-account-refresh-token',
      account?.refreshToken || '',
      'password',
    );
    const access = field(
      accountGrid,
      'Access token (optional with refresh token)',
      'agy-account-access-token',
      account?.accessToken || '',
      'password',
    );
    const expires = field(
      accountGrid,
      'Access token expiry (Unix milliseconds)',
      'agy-account-expires-at',
      account?.expiresAt != null ? String(account.expiresAt) : '',
      'number',
    );
    const project = field(accountGrid, 'Cloud project (optional)', 'agy-account-project', account?.project || '');
    editor.append(accountGrid);
    const actions = element('div', 'agy-actions');
    actions.append(
      button(
        'Apply account',
        () => {
          const accountId = id.value.trim();
          if (account && accountId !== account.id && accounts.some((value) => value.id === accountId))
            throw new Error('That account ID already exists.');
          const updated: GoogleAccountEntry = {
            id: accountId,
            label: label.value.trim(),
            clientId: clientId.value.trim(),
            clientSecret: clientSecret.value.trim(),
            refreshToken: refresh.value.trim(),
            accessToken: access.value.trim(),
            expiresAt: readNumber(expires, 'Token expiry', 1),
            project: project.value.trim(),
            authMode: account?.authMode,
            cloudCodeEndpoint: account?.cloudCodeEndpoint,
            enabled: account?.enabled !== false,
          };
          // IDs bind masked secrets to their stored record, so changing an existing ID requires fresh credentials.
          if (
            account &&
            accountId !== account.id &&
            [updated.refreshToken, updated.accessToken, updated.clientSecret].some(isMaskedSecret)
          )
            throw new Error('Keep the account ID unchanged when using masked credentials.');
          addAccount(updated);
          if (account && accountId !== account.id) accounts = accounts.filter((value) => value.id !== account.id);
          editor.replaceChildren();
          renderAccounts();
          setStatus(status, 'Account updated. Save the model to keep these changes.');
        },
        status,
      ),
      button('Cancel account edit', () => editor.replaceChildren(), status),
    );
    editor.append(actions);
  }
  function renderAccounts(): void {
    list.replaceChildren();
    if (!accounts.length) list.append(element('p', 'agy-muted', 'No Google accounts configured.'));
    for (const account of accounts) {
      const row = element('div', 'agy-row');
      const info = element('div', 'agy-row-info');
      info.append(
        element('strong', '', account.label || account.id),
        element(
          'div',
          'agy-muted',
          `${account.id} · ${account.enabled === false ? 'Disabled' : 'Enabled'}${account.project ? ` · ${account.project}` : ''}`,
        ),
      );
      const actions = element('div', 'agy-actions');
      actions.append(
        button('Edit account', () => editAccount(account), status),
        button(
          account.enabled === false ? 'Enable account' : 'Disable account',
          () => {
            account.enabled = account.enabled === false;
            renderAccounts();
          },
          status,
        ),
        button(
          'Test account',
          async () => {
            setStatus(status, 'Checking account access and quota…');
            const result = await ipcRenderer.invoke(
              'storage:google-test-account',
              modelName && !locallyEdited.has(account.id)
                ? { modelName, accountId: account.id }
                : { account, ...(modelName ? { modelName } : {}) },
            );
            requireSuccess(result);
            setStatus(
              status,
              result.message ||
                (result.quota
                  ? `Account verified. Quota: ${JSON.stringify(result.quota)}`
                  : 'Account verified. Generation was not tested.'),
            );
          },
          status,
        ),
        button(
          'Prepare account',
          async () => {
            if (accountOperationPending) throw new Error('Wait for the current Google account operation or cancel it.');
            accountOperationPending = true;
            const attempt = ++accountOperationAttempt;
            const cancel = () => {
              accountOperationAttempt++;
              void ipcRenderer.invoke('storage:google-login-cancel').catch(() => {});
            };
            state.cancelModalOperation = cancel;
            try {
              setStatus(status, 'Preparing account access and Cloud Code project…');
              const result = await ipcRenderer.invoke('storage:google-account-prepare', {
                ...(modelName && !locallyEdited.has(account.id)
                  ? { modelName, accountId: account.id }
                  : { account, ...(modelName ? { modelName } : {}) }),
                allowOnboard: true,
              });
              if (!panel.isConnected || accountOperationAttempt !== attempt) return;
              requireSuccess(result);
              if (!accounts.some((value) => value.id === account.id)) return;
              if (!result.account || result.account.id !== account.id)
                throw new Error('Account preparation did not return the selected account.');
              addAccount({ ...account, ...(result.account as GoogleAccountEntry) });
              setStatus(
                status,
                result.message || 'Account prepared. Save the model to retain the project. Generation was not tested.',
              );
            } finally {
              accountOperationPending = false;
              if (state.cancelModalOperation === cancel) state.cancelModalOperation = undefined;
            }
          },
          status,
        ),
        button(
          'Remove account',
          () => {
            accounts = accounts.filter((value) => value.id !== account.id);
            locallyEdited.delete(account.id);
            renderAccounts();
          },
          status,
        ),
      );
      row.append(info, actions);
      list.append(row);
    }
  }
  const actions = element('div', 'agy-actions');
  actions.append(
    button('Add account', () => editAccount(), status),
    button(
      'Pool status',
      async () => {
        const result = await ipcRenderer.invoke('storage:google-pool-status');
        if (result?.success === false) requireSuccess(result);
        setStatus(status, JSON.stringify(result, null, 2));
      },
      status,
    ),
  );
  const login = element('details');
  login.append(element('summary', '', 'Sign in with Google'));
  const loginMode = selectField(
    login,
    'Sign-in method',
    'agy-google-login-auth-mode',
    [
      ['antigravity', 'Antigravity account'],
      ['custom', 'My Desktop OAuth client'],
    ],
    'antigravity',
  );
  const loginHelp = element('p', 'agy-muted');
  login.append(loginHelp);
  const loginLabel = field(login, 'Account label', 'agy-google-login-label');
  const loginClient = field(login, 'Desktop OAuth client ID', 'agy-google-login-client-id');
  const loginSecret = field(
    login,
    'OAuth client secret (if required)',
    'agy-google-login-client-secret',
    '',
    'password',
  );
  const updateLoginMode = () => {
    const native = loginMode.value === 'antigravity';
    loginClient.closest('label')!.hidden = native;
    loginSecret.closest('label')!.hidden = native;
    loginHelp.textContent = native
      ? 'Sign in through your browser using the installed Antigravity app’s OAuth client. This prepares your Cloud Code project and may activate the available free tier. A recognized Antigravity installation is required. Repeat for each account, then save the model. Generation must be tested separately.'
      : 'Enter a Desktop OAuth client from your Google Cloud project. Your project and account must have access to the configured Cloud Code service. Repeat Sign in with Google for each account, then save the model.';
  };
  loginMode.addEventListener('change', updateLoginMode);
  updateLoginMode();
  const loginActions = element('div', 'agy-actions');
  loginActions.append(
    button(
      'Sign in with Google',
      async () => {
        const authMode = loginMode.value === 'custom' ? 'custom' : 'antigravity';
        if (authMode === 'custom' && !loginClient.value.trim()) throw new Error('Enter your Desktop OAuth client ID.');
        if (accountOperationPending) throw new Error('Wait for the current Google account operation or cancel it.');
        accountOperationPending = true;
        const attempt = ++accountOperationAttempt;
        const cancel = () => {
          accountOperationAttempt++;
          void ipcRenderer.invoke('storage:google-login-cancel').catch(() => {});
        };
        state.cancelModalOperation = cancel;
        for (const input of [loginMode, loginLabel, loginClient, loginSecret]) input.disabled = true;
        setStatus(
          status,
          authMode === 'antigravity'
            ? 'Complete consent in your browser, then wait for account preparation. Browser login expires after two minutes.'
            : 'Complete consent in your browser. This login expires after two minutes.',
        );
        try {
          const result = await ipcRenderer.invoke('storage:google-login', {
            authMode,
            ...(authMode === 'custom'
              ? { clientId: loginClient.value.trim(), clientSecret: loginSecret.value.trim() || undefined }
              : {}),
            label: loginLabel.value.trim() || undefined,
          });
          if (!panel.isConnected || accountOperationAttempt !== attempt) return;
          requireSuccess(result);
          if (!result.account) throw new Error('Google login did not return an account.');
          addAccount(result.account as GoogleAccountEntry);
          loginSecret.value = '';
          setStatus(
            status,
            'Account authorized. Save the model within 10 minutes to retain it; otherwise sign in again. Use Test account to check service access and quota, then Test generation to verify a model response.',
          );
        } finally {
          accountOperationPending = false;
          for (const input of [loginMode, loginLabel, loginClient, loginSecret]) input.disabled = false;
          if (state.cancelModalOperation === cancel) state.cancelModalOperation = undefined;
        }
      },
      status,
    ),
    button(
      'Cancel Google login',
      async () => {
        accountOperationAttempt++;
        requireSuccess(await ipcRenderer.invoke('storage:google-login-cancel'));
        state.cancelModalOperation = undefined;
        setStatus(status, 'Google login cancelled.');
      },
      status,
    ),
  );
  login.append(loginActions);
  const importer = element('details');
  importer.append(element('summary', '', 'Import account credentials'));
  importer.append(
    element(
      'p',
      'agy-muted',
      'Import your own authorized_user JSON, an account object, or an accounts array. Importing does not open a browser or make network requests.',
    ),
  );
  const accountJson = jsonField(importer, 'Account JSON', 'agy-google-account-json', undefined);
  const file = field(importer, 'Credential JSON file', 'agy-google-account-file', '', 'file');
  file.accept = '.json,application/json';
  file.addEventListener('change', async () => {
    try {
      const selected = file.files?.[0];
      if (!selected) return;
      if (selected.size > 512 * 1024) throw new Error('Account files must be smaller than 512 KB.');
      accountJson.value = await selected.text();
    } catch (error) {
      setStatus(status, String(error), true);
    }
  });
  importer.append(
    button(
      'Import accounts',
      () => {
        let data: unknown;
        try {
          data = JSON.parse(accountJson.value);
        } catch {
          throw new Error('Account credentials must be valid JSON.');
        }
        const root = data as { accounts?: unknown[]; googleAccounts?: unknown[] };
        const values = Array.isArray(data) ? data : root?.accounts || root?.googleAccounts || [data];
        if (!Array.isArray(values) || !values.length || values.length + accounts.length > 50)
          throw new Error('Import between 1 and 50 accounts.');
        const incoming = values.map((value) => {
          if (!value || typeof value !== 'object' || Array.isArray(value))
            throw new Error('Each account must be a JSON object.');
          const entry = value as Record<string, unknown>;
          const text = (key: string, alternate = key): string => String(entry[key] || entry[alternate] || '');
          const account: GoogleAccountEntry = {
            id: text('id') || randomId(),
            label: text('label', 'accountEmail') || 'Imported account',
            refreshToken: text('refreshToken', 'refresh_token'),
            accessToken: text('accessToken', 'access_token'),
            clientId: text('clientId', 'client_id'),
            clientSecret: text('clientSecret', 'client_secret'),
            project: text('project', 'quota_project_id'),
            ...(entry.authMode === 'custom' || entry.authMode === 'antigravity' ? { authMode: entry.authMode } : {}),
            ...(entry.cloudCodeEndpoint ? { cloudCodeEndpoint: text('cloudCodeEndpoint') } : {}),
            enabled: entry.enabled !== false,
            ...(entry.expiresAt != null ? { expiresAt: Number(entry.expiresAt) } : {}),
          };
          if (!account.refreshToken && !account.accessToken)
            throw new Error('An imported account must contain a refresh token or access token.');
          if (account.refreshToken && !account.clientId)
            throw new Error('An imported refresh token requires its OAuth client ID.');
          return account;
        });
        for (const account of incoming) addAccount(account);
        accountJson.value = '';
        file.value = '';
        setStatus(status, `Imported ${incoming.length} accounts. Save the model to encrypt and retain them.`);
      },
      status,
    ),
  );
  panel.append(list, actions, editor, login, importer, status);
  parent.append(panel);
  renderAccounts();
  return () => accounts.map((account) => ({ ...account }));
}

export function createGoogleFleetPanel(state: PreloadState): GoogleFleetPanel {
  const quotaCache = new Map<string, QuotaCacheEntry>();
  let fleetEpoch = 0;
  let fleetError = '';
  let fleetCollapsed = false;
  let fleetTargetPool = '';
  try {
    fleetCollapsed = localStorage.getItem('agy_google_fleet_collapsed') === 'true';
  } catch {}
  let fleetRefreshing = false;
  function fleetMembers(models: CustomModelEntry[]) {
    const members: { account: GoogleAccountEntry; owner: CustomModelEntry }[] = [];
    for (const model of models) {
      if (model.provider !== 'google-cloudcode' || !Array.isArray(model.googleAccounts)) continue;
      for (const account of model.googleAccounts as GoogleAccountEntry[]) {
        if (!account?.id) continue;
        members.push({ account, owner: model });
      }
    }
    return members;
  }
  function fleetAccounts(models: CustomModelEntry[]) {
    const rows = new Map<string, { identity: string; members: ReturnType<typeof fleetMembers> }>();
    for (const member of fleetMembers(models)) {
      const { owner, account } = member;
      const email = (account.email || quotaCache.get(quotaKey(owner, account))?.quota?.email)?.trim();
      // Only a known email identifies a shared account. Unknown memberships stay
      // separate, and grouping never replaces the original owner/account used by actions.
      const key = email ? `email:${email.toLowerCase()}` : `member:${owner.name}:${account.id}`;
      const row = rows.get(key);
      if (row) row.members.push(member);
      else rows.set(key, { identity: email || account.label || account.id, members: [member] });
    }
    return [...rows.values()];
  }
  function quotaKey(model: CustomModelEntry, account: GoogleAccountEntry) {
    return JSON.stringify([
      model.name,
      model.apiUrl,
      model.externalModelName,
      account.id,
      account.email,
      account.clientId,
      account.project,
      account.authMode,
      account.cloudCodeEndpoint,
    ]);
  }
  async function connectFleetAccount(modelName: string, replaceAccountId?: string): Promise<void> {
    const { body, status, close } = openModal(
      state,
      replaceAccountId ? 'Reconnect Google account' : 'Add Google account',
    );
    body.append(
      element('p', 'agy-muted', `Complete Google sign-in in your browser. The account is saved to ${modelName}.`),
    );
    state.cancelModalOperation = () => {
      void ipcRenderer.invoke('storage:google-login-cancel');
    };
    setStatus(status, 'Waiting for Google sign-in…');
    try {
      const result = (await ipcRenderer.invoke('storage:google-login', { authMode: 'antigravity' })) as ActionResult & {
        account?: GoogleAccountEntry;
      };
      if (!body.isConnected) return;
      requireSuccess(result);
      if (!result.account) throw new Error('Google did not return an account.');
      requireSuccess(
        await ipcRenderer.invoke('storage:google-link-account', {
          modelName,
          accountId: result.account.id,
          ...(replaceAccountId ? { replaceAccountId } : {}),
        }),
      );
      quotaCache.clear();
      state.cancelModalOperation = undefined;
      close();
      await state.onModelsChanged();
    } catch (error) {
      if (body.isConnected) setStatus(status, error instanceof Error ? error.message : String(error), true);
    }
  }
  function removeFleetAccount(account: GoogleAccountEntry, modelName: string) {
    const { body, status, close } = openModal(state, 'Remove Google account');
    body.append(
      element(
        'p',
        '',
        `Remove ${account.email || account.label || account.id} from ${modelName}? This model will be disabled if no enabled account remains. Other model pools and your IDE login are preserved.`,
      ),
    );
    body.append(
      button(
        'Remove account',
        async () => {
          requireSuccess(
            await ipcRenderer.invoke('storage:google-remove-account', { modelName, accountId: account.id }),
          );
          quotaCache.clear();
          close();
          await state.onModelsChanged();
        },
        status,
      ),
      button('Cancel', close),
    );
  }
  async function runFleetAction(action: () => Promise<void>): Promise<void> {
    if (state.fleetBusy) throw new Error('Wait for the current account change to finish.');
    state.fleetBusy = true;
    fleetError = '';
    renderGoogleFleet();
    const disabledStates = new Map<
      HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
      boolean
    >();
    const roots = document.querySelectorAll<HTMLElement>('#agy-custom-models-section, #agy-modal-overlay');
    for (const root of roots) {
      for (const control of root.querySelectorAll<
        HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      >('button,input,select,textarea')) {
        disabledStates.set(control, control.disabled);
        control.disabled = true;
      }
    }
    try {
      await action();
    } catch (error) {
      fleetError = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      // Keep the lock until fresh records replace the old model/group closures.
      // The button helper also guards controls created during an async rerender.
      try {
        await state.onModelsChanged();
      } finally {
        state.fleetBusy = false;
        for (const [control, wasDisabled] of disabledStates) {
          if (control.isConnected) control.disabled = wasDisabled;
        }
        renderGoogleFleet();
        void refreshFleetQuotas();
      }
    }
  }
  async function updateFleetAccounts(
    members: ReturnType<typeof fleetMembers>,
    update: (account: GoogleAccountEntry) => GoogleAccountEntry,
    updateAvailability = false,
  ): Promise<void> {
    // Read current records and save each owner once. A card is a display grouping;
    // its members retain their original IDs, credentials, projects and endpoints.
    const current = await storageAPI.getCustomModels();
    for (const owner of current) {
      const selected = new Set(members.filter((m) => m.owner.name === owner.name).map((m) => m.account.id));
      if (!selected.size || !Array.isArray(owner.googleAccounts)) continue;
      const accounts = owner.googleAccounts as GoogleAccountEntry[];
      const updated = accounts.map((account) => (selected.has(account.id) ? update(account) : account));
      const hadEnabled = accounts.some((account) => account.enabled !== false);
      const hasEnabled = updated.some((account) => account.enabled !== false);
      requireSuccess(
        await storageAPI.saveCustomModel({
          ...owner,
          googleAccounts: updated,
          ...(updateAvailability ? { enabled: hasEnabled ? (hadEnabled ? owner.enabled : true) : false } : {}),
        }),
      );
    }
  }
  function editFleetLabel(identity: string, members: ReturnType<typeof fleetMembers>): void {
    const { body, status, close } = openModal(state, 'Edit account label');
    body.append(
      element(
        'p',
        'agy-muted',
        `Update the label for ${identity}. Use a model pool's account editor to change its credentials or project.`,
      ),
    );
    const label = field(body, 'Account label', 'agy-fleet-account-label', members[0]?.account.label || '');
    body.append(
      button(
        'Save account label',
        async () => {
          await runFleetAction(() =>
            updateFleetAccounts(members, (account) => ({ ...account, label: label.value.trim() })),
          );
          close();
        },
        status,
        true,
      ),
      button('Cancel', close),
    );
  }
  function removeFleetMemberships(identity: string, members: ReturnType<typeof fleetMembers>): void {
    const { body, status, close } = openModal(state, 'Remove account from fleet');
    body.append(
      element(
        'p',
        '',
        `Remove ${identity} from ${members.length} assigned model pool${members.length === 1 ? '' : 's'}?`,
      ),
      element(
        'p',
        'agy-muted',
        'Model definitions and other accounts are preserved. Pools without enabled accounts will be disabled.',
      ),
    );
    body.append(
      button(
        'Remove from all pools',
        async () => {
          await runFleetAction(async () => {
            for (const { owner, account } of members) {
              requireSuccess(
                await ipcRenderer.invoke('storage:google-remove-account', {
                  modelName: owner.name,
                  accountId: account.id,
                }),
              );
            }
          });
          close();
        },
        status,
      ),
      button('Cancel', close),
    );
  }
  function relativeQuotaReset(value: string): string {
    const diff = Date.parse(value) - Date.now();
    if (!Number.isFinite(diff)) return '';
    if (diff <= 0) return 'Reset due · refresh quota';
    const minutes = Math.ceil(diff / 60_000);
    if (minutes >= 1440) return `Resets in ${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`;
    if (minutes >= 60) return `Resets in ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
    return `Resets in ${minutes}m`;
  }
  function renderPoolQuota(quota: HTMLElement, cached: ReturnType<typeof quotaCache.get>): void {
    if (cached?.quota?.planTier) {
      const tier = cached.quota.planTier;
      quota.append(element('span', `agy-pool-badge${/\bpro\b/i.test(tier) ? ' agy-plan-pro' : ''}`, tier));
    }
    if (cached?.error) {
      quota.append(element('div', 'agy-status agy-error', cached.error));
      return;
    }
    if (!cached) {
      quota.append(element('span', 'agy-muted', 'Loading quota…'));
      return;
    }
    // The flat snapshot contains every parsed bucket, including groups. Never
    // deduplicate across projects, model pools, or distinct model buckets.
    const buckets = cached.quota?.buckets || [];
    if (!buckets.length) {
      quota.append(element('span', 'agy-muted', 'Quota unavailable — Google returned no buckets.'));
      return;
    }
    const groups = new Map<string, QuotaBucket[]>();
    for (const bucket of buckets) {
      const title = bucket.groupName || 'Reported quota';
      groups.set(title, [...(groups.get(title) || []), bucket]);
    }
    for (const [title, buckets] of groups) {
      const group = element('div', 'agy-quota-group');
      group.append(element('div', 'agy-quota-group-title', title));
      for (const bucket of buckets) {
        const block = element('div', 'agy-quota-bucket');
        const fraction = bucket.remainingFraction;
        const known = typeof fraction === 'number' && Number.isFinite(fraction);
        block.dataset.exhausted = String(known && fraction <= 0);
        const title =
          bucket.displayName ||
          ({ weekly: 'Weekly limit', five_hour: 'Five-hour limit', daily: 'Daily limit' } as Record<string, string>)[
            bucket.id
          ] ||
          bucket.id;
        const heading = element('div', 'agy-quota-heading');
        heading.append(
          element('span', 'agy-muted', title),
          element(
            'span',
            'agy-quota-value',
            known ? `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}% remaining` : 'Remaining quota unknown',
          ),
        );
        block.append(heading);
        if (known) {
          const progress = element('progress');
          progress.max = 1;
          progress.value = Math.max(0, Math.min(1, fraction));
          progress.setAttribute('aria-label', `${bucket.groupName || ''} ${title} remaining quota`.trim());
          block.append(progress);
        }
        if (bucket.resetTime) {
          const text = relativeQuotaReset(bucket.resetTime);
          if (text) {
            const reset = element('div', 'agy-quota-reset', text);
            reset.title = new Date(bucket.resetTime).toLocaleString();
            block.append(reset);
          }
        }
        group.append(block);
      }
      quota.append(group);
    }
  }
  async function refreshFleetQuotas(force = false): Promise<void> {
    if (fleetRefreshing || state.fleetBusy) return;
    const container = document.getElementById('agy-google-account-pool-section');
    if (!container?.isConnected || container.hidden) return;
    const members = fleetMembers(state.modelList).filter(
      ({ owner, account }) => force || Date.now() - (quotaCache.get(quotaKey(owner, account))?.at || 0) >= 120_000,
    );
    if (!members.length) return;
    const epoch = fleetEpoch;
    fleetRefreshing = true;
    renderGoogleFleet();
    try {
      // A small sequential queue avoids a login or quota request burst on large fleets.
      for (const { account, owner } of members) {
        if (!container.isConnected || fleetEpoch !== epoch || state.fleetBusy) break;
        const key = quotaKey(owner, account);
        if (!force && Date.now() - (quotaCache.get(key)?.at || 0) < 120_000) continue;
        try {
          const result = (await ipcRenderer.invoke('storage:google-test-account', {
            modelName: owner.name,
            accountId: account.id,
          })) as ActionResult & { quota?: AccountQuota };
          requireSuccess(result);
          if (fleetEpoch === epoch) quotaCache.set(key, { quota: result.quota, at: Date.now() });
        } catch (error) {
          if (fleetEpoch === epoch)
            quotaCache.set(key, { error: error instanceof Error ? error.message : String(error), at: Date.now() });
        }
      }
    } finally {
      fleetRefreshing = false;
      if (container.isConnected) renderGoogleFleet();
      if (fleetEpoch !== epoch) void refreshFleetQuotas();
    }
  }
  function renderGoogleFleet(): void {
    const container = document.getElementById('agy-google-account-pool-section');
    if (!container) return;
    const restoreScroll = captureScrollPosition(container);
    const rows = fleetAccounts(state.modelList);
    const hasGoogleModels = state.modelList.some((model) => model.provider === 'google-cloudcode');
    container.hidden = !hasGoogleModels;
    if (!hasGoogleModels) {
      container.replaceChildren();
      restoreScroll();
      return;
    }
    const keys = new Set(fleetMembers(state.modelList).map(({ account, owner }) => quotaKey(owner, account)));
    for (const key of quotaCache.keys()) if (!keys.has(key)) quotaCache.delete(key);
    const header = element('div', 'agy-toolbar');
    const collapse = button(
      `${fleetCollapsed ? '▸' : '▾'} Google account fleet · ${rows.length} account${rows.length === 1 ? '' : 's'}`,
      () => {
        fleetCollapsed = !fleetCollapsed;
        try {
          localStorage.setItem('agy_google_fleet_collapsed', String(fleetCollapsed));
        } catch {}
        renderGoogleFleet();
        document.getElementById('agy-fleet-collapse')?.focus({ preventScroll: true });
      },
    );
    collapse.id = 'agy-fleet-collapse';
    collapse.setAttribute('aria-expanded', String(!fleetCollapsed));
    collapse.setAttribute('aria-controls', 'agy-fleet-details');
    header.append(collapse);
    const actions = element('div', 'agy-actions');
    const targetPool = element('select', 'no-focus-ring');
    targetPool.id = 'agy-fleet-target-pool';
    targetPool.setAttribute('aria-label', 'Pool for new Google account');
    for (const model of state.modelList.filter((model) => model.provider === 'google-cloudcode')) {
      const option = element('option', '', model.displayName || model.name);
      option.value = model.name;
      targetPool.append(option);
    }
    if (Array.from(targetPool.options).some((option) => option.value === fleetTargetPool))
      targetPool.value = fleetTargetPool;
    targetPool.onchange = () => {
      fleetTargetPool = targetPool.value;
    };
    actions.append(targetPool);
    const add = button('+ Add Account', () => connectFleetAccount(targetPool.value));
    add.id = 'agy-pool-add-account-btn';
    const refresh = button(fleetRefreshing ? 'Refreshing quotas…' : 'Refresh quotas', () => refreshFleetQuotas(true));
    refresh.id = 'agy-fleet-refresh';
    refresh.disabled = fleetRefreshing;
    actions.append(add, refresh);
    header.append(actions);
    const wrap = element('div', 'agy-fleet-details');
    wrap.id = 'agy-fleet-details';
    wrap.hidden = fleetCollapsed;
    const fallback = element('label', 'agy-fleet-fallback');
    const fallbackInput = element('input', 'no-focus-ring');
    fallbackInput.type = 'checkbox';
    fallbackInput.id = 'agy-fleet-native-failover';
    const googleModels = state.modelList.filter((model) => model.provider === 'google-cloudcode');
    const enabledFallbacks = googleModels.filter(
      (model) => (model.googlePool as { nativeFailoverEnabled?: boolean } | undefined)?.nativeFailoverEnabled === true,
    ).length;
    fallbackInput.checked = enabledFallbacks > 0;
    fallbackInput.indeterminate = enabledFallbacks > 0 && enabledFallbacks < googleModels.length;
    fallback.append(
      fallbackInput,
      element('span', '', 'Native Google request fallback'),
      element(
        'span',
        'agy-muted',
        fallbackInput.indeterminate ? 'Some pools enabled' : fallbackInput.checked ? 'Enabled' : 'Disabled',
      ),
    );
    fallbackInput.addEventListener('change', async () => {
      const enabled = fallbackInput.checked;
      try {
        await runFleetAction(async () => {
          for (const model of await storageAPI.getCustomModels()) {
            if (model.provider !== 'google-cloudcode') continue;
            requireSuccess(
              await storageAPI.saveCustomModel({
                ...model,
                googlePool: { ...((model.googlePool as object) || {}), nativeFailoverEnabled: enabled },
              }),
            );
          }
        });
      } catch {
        /* runFleetAction displays the persisted result and error. */
      }
    });
    wrap.append(
      fallback,
      element(
        'p',
        'agy-muted',
        'Each model pool keeps its own credentials, project and reported quotas. Preferred accounts are used when eligible; unknown limits are not available credit.',
      ),
    );
    const table = element('table', 'agy-fleet-table');
    table.setAttribute('aria-label', 'Google account fleet');
    const tbody = element('tbody');
    for (const { identity: accountIdentity, members } of rows) {
      const row = element('tr');
      row.dataset.accountIdentity = accountIdentity;
      const cell = element('td');
      const card = element('article', 'agy-fleet-card');
      const cardHeader = element('div', 'agy-fleet-card-header');
      const identity = element('div');
      identity.append(
        element('div', 'agy-fleet-label', accountIdentity),
        element('div', 'agy-muted', `${members.length} model pool${members.length === 1 ? '' : 's'}`),
      );
      const labels = [
        ...new Set(
          members
            .map(({ account }) => account.label?.trim())
            .filter((label): label is string => !!label && label !== accountIdentity),
        ),
      ];
      if (labels.length) identity.append(element('div', 'agy-muted', labels.join(' · ')));
      const activeCount = members.filter(({ account }) => account.enabled !== false).length;
      identity.append(
        element(
          'span',
          `agy-fleet-account-state agy-pool-badge${activeCount === 0 ? ' agy-pool-disabled' : ''}`,
          activeCount === 0 ? 'Disabled' : activeCount === members.length ? 'Enabled' : 'Partially enabled',
        ),
      );
      const accountActions = element('div', 'agy-actions agy-fleet-account-actions');
      accountActions.append(
        button(activeCount ? 'Disable account' : 'Enable account', async () => {
          await runFleetAction(() =>
            updateFleetAccounts(members, (account) => ({ ...account, enabled: activeCount === 0 }), true),
          );
        }),
        button('Edit label', () => editFleetLabel(accountIdentity, members)),
        button('Remove from fleet', () => removeFleetMemberships(accountIdentity, members)),
      );
      cardHeader.append(identity, accountActions);
      card.append(cardHeader);
      const pools = element('div', 'agy-fleet-pools');
      for (const { account, owner } of members) {
        const cached = quotaCache.get(quotaKey(owner, account));
        const pool = element('section', 'agy-fleet-pool');
        pool.setAttribute('role', 'group');
        pool.setAttribute('aria-label', `${owner.displayName || owner.name} account ${account.id}`);
        pool.dataset.modelName = owner.name;
        pool.dataset.accountId = account.id;
        const poolHeading = element('div', 'agy-group-heading');
        const poolIdentity = element('div');
        poolIdentity.append(
          element('h3', '', owner.displayName || owner.name),
          element(
            'div',
            'agy-muted',
            [owner.name, `Account: ${account.id}`, account.project ? `Project: ${account.project}` : '']
              .filter(Boolean)
              .join(' · '),
          ),
        );
        const preferred =
          (owner.googlePool as { preferredAccountId?: string } | undefined)?.preferredAccountId === account.id;
        const enabled = owner.enabled !== false && account.enabled !== false;
        poolHeading.append(
          poolIdentity,
          element(
            'span',
            `agy-pool-badge${preferred ? ' agy-pool-preferred' : ''}`,
            !enabled ? 'Disabled' : preferred ? 'Preferred' : 'Automatic',
          ),
        );
        pool.append(poolHeading);
        const quota = element('div', 'agy-fleet-quotas');
        renderPoolQuota(quota, cached);
        const rowActions = element('div', 'agy-actions');
        const choose = button(preferred ? 'Automatic' : 'Use preferred', async () => {
          await runFleetAction(async () => {
            requireSuccess(
              await ipcRenderer.invoke('storage:google-select-account', {
                modelName: owner.name,
                ...(preferred ? {} : { accountId: account.id }),
              }),
            );
          });
        });
        choose.disabled = !enabled;
        rowActions.append(
          choose,
          account.authMode === 'antigravity'
            ? button('Reconnect', () => connectFleetAccount(owner.name, account.id))
            : button('Edit account', () => state.onOpenModelModal(owner)),
          button('Remove', () => removeFleetAccount(account, owner.name)),
        );
        pool.append(quota, rowActions);
        pools.append(pool);
      }
      card.append(pools);
      cell.append(card);
      row.append(cell);
      tbody.append(row);
    }
    table.append(tbody);
    wrap.append(table);
    const status = statusNode();
    setStatus(status, fleetError || (fleetRefreshing ? 'Checking each model pool’s quota…' : ''), !!fleetError);
    container.setAttribute('aria-busy', String(state.fleetBusy || fleetRefreshing));
    container.replaceChildren(header, status, wrap);
    if (state.fleetBusy) {
      for (const control of container.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>(
        'button,input,select',
      )) {
        if (control !== collapse) control.disabled = true;
      }
    }
    restoreScroll();
  }

  return {
    invalidateQuotas: () => {
      fleetEpoch++;
      quotaCache.clear();
    },
    refreshFleetQuotas,
    renderGoogleFleet,
  };
}
