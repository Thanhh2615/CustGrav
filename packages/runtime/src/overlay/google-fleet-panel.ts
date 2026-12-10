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
  assertIpcArray,
  formatErrorMessage,
  nonBlankText,
  requireSuccess,
  storageAPI,
} from './types';
import {
  NATIVE_CHEVRON_RIGHT_PATH,
  button,
  captureScrollPosition,
  createNativeSvg,
  element,
  field,
  isMaskedSecret,
  jsonField,
  openModal,
  readNumber,
  selectField,
  setStatus,
  statusNode,
  validUrl,
} from './theme-and-dom';
import { UiError, UiText, bindUiAttribute, bindUiTimestamp, formatUiMessage, message, setUiElementText } from './i18n';
import type { UiMessageKey } from './ui-messages';

const FLEET_BUCKET_LABELS = new Map<string, UiMessageKey>([
  ['weekly', 'fleet.bucketWeekly'],
  ['five_hour', 'fleet.bucketFiveHour'],
  ['daily', 'fleet.bucketDaily'],
]);

function joinUiTexts(
  items: readonly UiText[],
  joinKey: 'common.joinComma' | 'common.joinSpace' | 'common.joinNewline' | 'common.joinDot',
): UiText {
  if (!items.length) return '';
  return items.slice(1).reduce<UiText>((acc, item) => message(joinKey, { first: acc, second: item }), items[0]);
}

function formatAccountQuotaSummary(quota: unknown): UiText {
  if (!quota || typeof quota !== 'object' || Array.isArray(quota)) {
    return message('fleet.accountVerifiedNoQuota');
  }
  const record = quota as {
    email?: unknown;
    planTier?: unknown;
    buckets?: unknown;
    remaining?: unknown;
  };
  const identityParts = [
    typeof record.email === 'string' && record.email.trim() ? record.email.trim() : '',
    typeof record.planTier === 'string' && record.planTier.trim() ? record.planTier.trim() : '',
  ].filter(Boolean);
  const header = message('fleet.accountVerifiedHeader', {
    identity: identityParts.length ? ` (${identityParts.join(' · ')})` : '',
  });
  const parts: UiText[] = [header];
  if (Array.isArray(record.buckets)) {
    if (!record.buckets.length) {
      parts.push(message('fleet.noQuotaBuckets'));
    } else {
      const summaries = record.buckets.slice(0, 4).map((raw) => {
        const bucket = raw && typeof raw === 'object' ? (raw as Partial<QuotaBucket>) : {};
        const name: UiText = bucket.displayName || bucket.id || message('fleet.quotaFallbackLabel');
        const remaining: UiText =
          typeof bucket.remainingFraction === 'number' && Number.isFinite(bucket.remainingFraction)
            ? message('fleet.pctRemaining', {
                pct: Math.round(Math.max(0, Math.min(1, bucket.remainingFraction)) * 100),
              })
            : message('fleet.remainingUnknown');
        return message('common.colonPair', { label: name, value: remaining });
      });
      const extra: UiText =
        record.buckets.length > 4 ? message('fleet.extraBuckets', { count: record.buckets.length - 4 }) : '';
      parts.push(message('fleet.bucketListLine', { items: joinUiTexts(summaries, 'common.joinComma'), extra }));
    }
  } else if (typeof record.remaining === 'number' && Number.isFinite(record.remaining)) {
    parts.push(message('fleet.quotaRemainingScalar', { remaining: record.remaining }));
  }
  parts.push(message('fleet.generationNotTested'));
  return joinUiTexts(parts, 'common.joinSpace');
}

function formatPoolStatusSummary(result: unknown): UiText {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return message('fleet.poolStatusRetrieved');
  }
  const record = result as { message?: unknown; accounts?: unknown };
  if (Array.isArray(record.accounts)) {
    if (!record.accounts.length) return message('fleet.poolStatusEmpty');
    const lines = record.accounts.map((raw) => {
      if (!raw || typeof raw !== 'object') return message('fleet.accountUnknown');
      const entry = raw as {
        id?: unknown;
        label?: unknown;
        status?: unknown;
        inFlight?: unknown;
        requests?: unknown;
        succeeded?: unknown;
        lastError?: unknown;
        quotaExhausted?: unknown;
      };
      const id = typeof entry.id === 'string' ? entry.id.trim() : '';
      const label = typeof entry.label === 'string' ? entry.label.trim() : '';
      const name: UiText =
        label && id && label !== id ? `${label} (${id})` : label || id || message('fleet.accountFallbackName');
      const state: UiText =
        typeof entry.status === 'string' && entry.status.trim() ? entry.status.trim() : message('fleet.statusReady');
      const segments: UiText[] = [message('common.colonPair', { label: name, value: state })];
      if (typeof entry.inFlight === 'number' && Number.isFinite(entry.inFlight)) {
        segments.push(message('fleet.inFlightCount', { count: entry.inFlight }));
      }
      if (typeof entry.requests === 'number' && Number.isFinite(entry.requests)) {
        const ok = typeof entry.succeeded === 'number' && Number.isFinite(entry.succeeded) ? entry.succeeded : 0;
        segments.push(message('fleet.requestsOk', { ok, requests: entry.requests }));
      }
      if (typeof entry.lastError === 'string' && entry.lastError.trim()) {
        segments.push(entry.lastError.trim());
      } else if (entry.quotaExhausted === true) {
        segments.push(message('fleet.quotaExhausted'));
      }
      return joinUiTexts(segments, 'common.joinDot');
    });
    const header = message(record.accounts.length === 1 ? 'fleet.poolStatusHeaderOne' : 'fleet.poolStatusHeaderMany', {
      count: record.accounts.length,
    });
    return joinUiTexts([header, ...lines], 'common.joinNewline');
  }
  if (typeof record.message === 'string' && record.message.trim()) return record.message.trim();
  return message('fleet.poolStatusRetrieved');
}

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
  let editingAccountId: string | undefined;
  const panel = element('details');
  panel.open = true;
  panel.append(element('summary', '', message('fleet.googleAccountsSummary')));
  panel.append(element('p', 'agy-muted', message('fleet.googleAccountsDesc')));
  const list = element('div');
  list.id = 'agy-google-accounts-list';
  const editor = element('div');
  const status = statusNode();
  const randomId = () => `account-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const addAccount = (account: GoogleAccountEntry, replaceId?: string) => {
    if (!account.id || (!account.refreshToken && !account.accessToken))
      throw new UiError(message('fleet.needIdAndToken'));
    if (account.refreshToken && !account.clientId) throw new UiError(message('fleet.refreshNeedsClientId'));
    const replaceIndex =
      replaceId && replaceId !== account.id ? accounts.findIndex((value) => value.id === replaceId) : -1;
    const index = accounts.findIndex((value) => value.id === account.id);
    if (index < 0) {
      if (replaceIndex >= 0 && replaceId) {
        accounts[replaceIndex] = account;
        locallyEdited.delete(replaceId);
      } else {
        if (accounts.length >= 50) throw new UiError(message('fleet.max50Accounts'));
        accounts.push(account);
      }
    } else {
      accounts[index] = account;
      if (replaceId && replaceId !== account.id) {
        accounts = accounts.filter((value) => value.id !== replaceId);
        locallyEdited.delete(replaceId);
      }
    }
    locallyEdited.add(account.id);
    renderAccounts();
  };
  function editAccount(account?: GoogleAccountEntry): void {
    editingAccountId = account?.id;
    editor.replaceChildren();
    editor.append(
      element('h3', '', account ? message('fleet.editAccountTitle') : message('fleet.addAccountCredsTitle')),
    );
    const accountGrid = element('div', 'agy-grid');
    const id = field(accountGrid, message('fleet.accountId'), 'agy-account-id', account?.id || randomId());
    const label = field(accountGrid, message('fleet.label'), 'agy-account-label', account?.label || '');
    const clientId = field(
      accountGrid,
      message('fleet.oauthClientId'),
      'agy-account-client-id',
      account?.clientId || '',
    );
    const clientSecret = field(
      accountGrid,
      message('fleet.oauthClientSecret'),
      'agy-account-client-secret',
      account?.clientSecret || '',
      'password',
    );
    const refresh = field(
      accountGrid,
      message('fleet.refreshToken'),
      'agy-account-refresh-token',
      account?.refreshToken || '',
      'password',
    );
    const access = field(
      accountGrid,
      message('fleet.accessToken'),
      'agy-account-access-token',
      account?.accessToken || '',
      'password',
    );
    const expires = field(
      accountGrid,
      message('fleet.accessTokenExpiry'),
      'agy-account-expires-at',
      account?.expiresAt != null ? String(account.expiresAt) : '',
      'number',
    );
    const project = field(accountGrid, message('fleet.cloudProject'), 'agy-account-project', account?.project || '');
    editor.append(accountGrid);
    const actions = element('div', 'agy-actions');
    actions.append(
      button(
        message('fleet.applyAccount'),
        () => {
          const accountId = id.value.trim();
          if (account && accountId !== account.id && accounts.some((value) => value.id === accountId))
            throw new UiError(message('fleet.duplicateAccountId'));
          const updated: GoogleAccountEntry = {
            id: accountId,
            label: label.value.trim(),
            email: account?.email,
            clientId: clientId.value.trim(),
            clientSecret: clientSecret.value.trim(),
            refreshToken: refresh.value.trim(),
            accessToken: access.value.trim(),
            expiresAt: readNumber(expires, message('fleet.tokenExpiryField'), 1),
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
            throw new UiError(message('fleet.maskedIdChangeError'));
          addAccount(updated, account?.id);
          editingAccountId = undefined;
          editor.replaceChildren();
          renderAccounts();
          setStatus(status, message('fleet.accountUpdatedStatus'));
        },
        status,
      ),
      button(
        message('fleet.cancelAccountEdit'),
        () => {
          editingAccountId = undefined;
          editor.replaceChildren();
        },
        status,
      ),
    );
    editor.append(actions);
  }
  function renderAccounts(): void {
    list.replaceChildren();
    if (!accounts.length) list.append(element('p', 'agy-muted', message('fleet.noGoogleAccounts')));
    for (const account of accounts) {
      const row = element('div', 'agy-row');
      const info = element('div', 'agy-row-info');
      const meta = element('div', 'agy-muted');
      meta.append(
        document.createTextNode(`${account.id} · `),
        element('span', '', account.enabled === false ? message('common.disabled') : message('common.enabled')),
      );
      if (account.project) meta.append(document.createTextNode(` · ${account.project}`));
      info.append(element('strong', '', account.label || account.id), meta);
      const actions = element('div', 'agy-actions');
      const removeAccountBtn = button(
        message('fleet.removeAccount'),
        () => {
          accounts = accounts.filter((value) => value.id !== account.id);
          locallyEdited.delete(account.id);
          if (editingAccountId === account.id) {
            editingAccountId = undefined;
            editor.replaceChildren();
          }
          renderAccounts();
          setStatus(status, message('fleet.accountRemovedStatus'));
        },
        status,
      );
      removeAccountBtn.classList.add('agy-btn-danger');
      actions.append(
        button(message('fleet.editAccount'), () => editAccount(account), status),
        button(
          account.enabled === false ? message('fleet.enableAccount') : message('fleet.disableAccount'),
          () => {
            account.enabled = account.enabled === false;
            renderAccounts();
            setStatus(
              status,
              account.enabled === false
                ? message('fleet.accountDisabledStatus')
                : message('fleet.accountEnabledStatus'),
            );
          },
          status,
        ),
        button(
          message('fleet.testAccount'),
          async () => {
            setStatus(status, message('fleet.checkingAccountStatus'));
            const result = await ipcRenderer.invoke(
              'storage:google-test-account',
              modelName && !locallyEdited.has(account.id)
                ? { modelName, accountId: account.id }
                : { account, ...(modelName ? { modelName } : {}) },
            );
            requireSuccess(result, message('fleet.quotaCheckError'));
            setStatus(status, nonBlankText(result.message) || formatAccountQuotaSummary(result.quota));
          },
          status,
        ),
        button(
          message('fleet.prepareAccount'),
          async () => {
            if (accountOperationPending) throw new UiError(message('fleet.operationInProgress'));
            accountOperationPending = true;
            const attempt = ++accountOperationAttempt;
            const cancel = () => {
              accountOperationAttempt++;
              void ipcRenderer.invoke('storage:google-login-cancel').catch(() => {});
            };
            state.cancelModalOperation = cancel;
            try {
              setStatus(status, message('fleet.preparingAccountStatus'));
              const result = await ipcRenderer.invoke('storage:google-account-prepare', {
                ...(modelName && !locallyEdited.has(account.id)
                  ? { modelName, accountId: account.id }
                  : { account, ...(modelName ? { modelName } : {}) }),
                allowOnboard: true,
              });
              if (!panel.isConnected || accountOperationAttempt !== attempt) return;
              requireSuccess(result, message('fleet.accountChangeFailed'));
              if (!accounts.some((value) => value.id === account.id)) return;
              if (!result.account || result.account.id !== account.id)
                throw new UiError(message('fleet.prepareWrongAccount'));
              addAccount({ ...account, ...(result.account as GoogleAccountEntry) });
              setStatus(status, nonBlankText(result.message) || message('fleet.accountPreparedStatus'));
            } finally {
              accountOperationPending = false;
              if (state.cancelModalOperation === cancel) state.cancelModalOperation = undefined;
            }
          },
          status,
        ),
        removeAccountBtn,
      );
      row.append(info, actions);
      list.append(row);
    }
  }
  const actions = element('div', 'agy-actions');
  actions.append(
    button(message('fleet.addAccount'), () => editAccount(), status),
    button(
      message('fleet.poolStatusBtn'),
      async () => {
        const result = await ipcRenderer.invoke('storage:google-pool-status');
        if (result?.success === false) requireSuccess(result);
        setStatus(status, formatPoolStatusSummary(result));
      },
      status,
    ),
  );
  const login = element('details');
  login.append(element('summary', '', message('fleet.signInSummary')));
  const loginMode = selectField(
    login,
    message('fleet.signInMethod'),
    'agy-google-login-auth-mode',
    [
      ['antigravity', message('fleet.authMethodAntigravity')],
      ['custom', message('fleet.authMethodCustom')],
    ],
    'antigravity',
  );
  const loginHelp = element('p', 'agy-muted');
  login.append(loginHelp);
  const loginLabel = field(login, message('fleet.accountLabel'), 'agy-google-login-label');
  const loginClient = field(login, message('fleet.oauthClientId'), 'agy-google-login-client-id');
  const loginSecret = field(
    login,
    message('fleet.oauthClientSecret'),
    'agy-google-login-client-secret',
    '',
    'password',
  );
  const updateLoginMode = () => {
    const native = loginMode.value === 'antigravity';
    loginClient.closest('label')!.hidden = native;
    loginSecret.closest('label')!.hidden = native;
    setUiElementText(loginHelp, native ? message('fleet.loginHelpAntigravity') : message('fleet.loginHelpCustom'));
  };
  loginMode.addEventListener('change', updateLoginMode);
  updateLoginMode();
  const loginActions = element('div', 'agy-actions');
  loginActions.append(
    button(
      message('fleet.signInSummary'),
      async () => {
        const authMode = loginMode.value === 'custom' ? 'custom' : 'antigravity';
        if (authMode === 'custom' && !loginClient.value.trim()) throw new UiError(message('fleet.enterClientId'));
        if (accountOperationPending) throw new UiError(message('fleet.operationInProgress'));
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
          authMode === 'antigravity' ? message('fleet.browserLoginAntigravity') : message('fleet.browserLoginCustom'),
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
          requireSuccess(result, message('fleet.connectError'));
          if (!result.account) throw new UiError(message('fleet.loginNoAccount'));
          addAccount(result.account as GoogleAccountEntry);
          loginSecret.value = '';
          setStatus(status, message('fleet.loginAuthorizedStatus'));
        } finally {
          accountOperationPending = false;
          for (const input of [loginMode, loginLabel, loginClient, loginSecret]) input.disabled = false;
          if (state.cancelModalOperation === cancel) state.cancelModalOperation = undefined;
        }
      },
      status,
    ),
    button(
      message('fleet.cancelLogin'),
      async () => {
        accountOperationAttempt++;
        requireSuccess(await ipcRenderer.invoke('storage:google-login-cancel'));
        state.cancelModalOperation = undefined;
        setStatus(status, message('fleet.loginCancelled'));
      },
      status,
    ),
  );
  login.append(loginActions);
  const importer = element('details');
  importer.append(element('summary', '', message('fleet.importCredsSummary')));
  importer.append(element('p', 'agy-muted', message('fleet.importCredsDesc')));
  const accountJson = jsonField(importer, message('fleet.accountJson'), 'agy-google-account-json', undefined);
  const file = field(importer, message('fleet.credentialJsonFile'), 'agy-google-account-file', '', 'file');
  file.accept = '.json,application/json';
  file.addEventListener('change', async () => {
    try {
      const selected = file.files?.[0];
      if (!selected) return;
      if (selected.size > 512 * 1024) throw new UiError(message('fleet.accountFileTooLarge'));
      accountJson.value = await selected.text();
    } catch (error) {
      setStatus(status, formatErrorMessage(error, '') || message('fleet.readCredFileError'), true);
    }
  });
  importer.append(
    button(
      message('fleet.importAccountsBtn'),
      () => {
        let data: unknown;
        try {
          data = JSON.parse(accountJson.value);
        } catch {
          throw new UiError(message('fleet.invalidJsonCreds'));
        }
        const root =
          data && typeof data === 'object' && !Array.isArray(data)
            ? (data as { accounts?: unknown; googleAccounts?: unknown })
            : undefined;
        const values = Array.isArray(data)
          ? data
          : root && 'accounts' in root
            ? root.accounts
            : root && 'googleAccounts' in root
              ? root.googleAccounts
              : [data];
        if (!Array.isArray(values) || !values.length) throw new UiError(message('fleet.importRangeError'));
        const incoming = values.map((value) => {
          if (!value || typeof value !== 'object' || Array.isArray(value))
            throw new UiError(message('fleet.accountMustBeObject'));
          const entry = value as Record<string, unknown>;
          const text = (key: string, alternate?: string): string => {
            const keys = alternate ? [key, alternate] : [key];
            for (const candidate of keys) {
              if (!(candidate in entry) || entry[candidate] === undefined || entry[candidate] === null) continue;
              const raw = entry[candidate];
              if (typeof raw !== 'string') throw new UiError(message('fleet.accountFieldString', { field: candidate }));
              const trimmed = raw.trim();
              if (trimmed) return trimmed;
            }
            return '';
          };
          const resolveId = (): string => {
            if (!('id' in entry) || entry.id === undefined || entry.id === null) return randomId();
            if (typeof entry.id !== 'string' || !entry.id.trim()) {
              throw new UiError(message('fleet.accountIdString'));
            }
            return entry.id.trim();
          };
          const parseExpiresAt = (): number | undefined => {
            const raw = entry.expiresAt;
            if (raw === undefined || raw === null) return undefined;
            if (typeof raw === 'string' && !raw.trim()) return undefined;
            if (typeof raw !== 'number' && typeof raw !== 'string') {
              throw new UiError(message('fleet.expiryWholeNumber'));
            }
            const parsed = typeof raw === 'number' ? raw : Number(raw.trim());
            if (!Number.isSafeInteger(parsed) || parsed <= 0) {
              throw new UiError(message('fleet.expiryWholeNumber'));
            }
            return parsed;
          };
          const rawEndpoint = text('cloudCodeEndpoint');
          const cloudCodeEndpoint = rawEndpoint ? validUrl(rawEndpoint) : undefined;
          const email = text('email');
          const expiresAt = parseExpiresAt();
          const account: GoogleAccountEntry = {
            id: resolveId(),
            label: text('label', 'accountEmail') || formatUiMessage(message('fleet.importedAccountDefaultLabel')),
            ...(email ? { email } : {}),
            refreshToken: text('refreshToken', 'refresh_token'),
            accessToken: text('accessToken', 'access_token'),
            clientId: text('clientId', 'client_id'),
            clientSecret: text('clientSecret', 'client_secret'),
            project: text('project', 'quota_project_id'),
            ...(entry.authMode === 'custom' || entry.authMode === 'antigravity' ? { authMode: entry.authMode } : {}),
            ...(cloudCodeEndpoint ? { cloudCodeEndpoint } : {}),
            enabled: entry.enabled !== false,
            ...(expiresAt !== undefined ? { expiresAt } : {}),
          };
          if (!account.refreshToken && !account.accessToken) throw new UiError(message('fleet.importedNeedToken'));
          if (account.refreshToken && !account.clientId) throw new UiError(message('fleet.importedRefreshNeedsClient'));
          return account;
        });
        const mergedIds = new Set(accounts.map((existing) => existing.id));
        for (const account of incoming) mergedIds.add(account.id);
        if (mergedIds.size > 50) throw new UiError(message('fleet.max50Accounts'));
        for (const account of incoming) addAccount(account);
        accountJson.value = '';
        file.value = '';
        setStatus(
          status,
          message(incoming.length === 1 ? 'fleet.importedAccountsOne' : 'fleet.importedAccountsMany', {
            count: incoming.length,
          }),
        );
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
  let fleetError: UiText = '';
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
    if (state.fleetBusy) throw new UiError(message('fleet.waitAccountChange'));
    const { body, status, footer, close } = openModal(
      state,
      message(replaceAccountId ? 'fleet.reconnectTitle' : 'fleet.addGoogleAccountTitle'),
    );
    body.append(element('p', 'agy-muted', message('fleet.browserSignInSaveTo', { model: modelName })));
    const footerActions = element('div', 'agy-actions');
    footerActions.append(button(message('common.cancel'), close, undefined, false, 'sm', { bypassBusyGuard: true }));
    footer.append(element('span'), footerActions);
    const cancelLogin = () => {
      void ipcRenderer.invoke('storage:google-login-cancel').catch(() => {});
    };
    state.cancelModalOperation = cancelLogin;
    setStatus(status, message('fleet.waitingSignIn'));
    try {
      await runFleetAction(
        async () => {
          const result = (await ipcRenderer.invoke('storage:google-login', {
            authMode: 'antigravity',
          })) as ActionResult & { account?: GoogleAccountEntry };
          if (!body.isConnected) return;
          requireSuccess(result, message('fleet.connectError'));
          if (!result.account) throw new UiError(message('fleet.googleNoAccount'));
          requireSuccess(
            await ipcRenderer.invoke('storage:google-link-account', {
              modelName,
              accountId: result.account.id,
              ...(replaceAccountId ? { replaceAccountId } : {}),
            }),
            message('fleet.connectError'),
          );
          quotaCache.clear();
          state.onNotifyConfigChange(
            'next-request',
            message(replaceAccountId ? 'fleet.accountReconnectedNotice' : 'fleet.accountAddedNotice'),
          );
          if (!body.isConnected) return;
          close();
        },
        { showFleetError: false },
      );
    } catch (error) {
      if (body.isConnected) setStatus(status, formatErrorMessage(error, '') || message('fleet.connectError'), true);
    } finally {
      if (state.cancelModalOperation === cancelLogin) state.cancelModalOperation = undefined;
    }
  }
  function removeFleetAccount(account: GoogleAccountEntry, modelName: string) {
    const { body, status, close } = openModal(state, message('fleet.removeGoogleAccountTitle'));
    body.append(
      element(
        'p',
        '',
        message('fleet.removeGoogleAccountConfirm', {
          account: account.email || account.label || account.id,
          model: modelName,
        }),
      ),
    );
    const removeBtn = button(
      message('fleet.removeAccount'),
      async () => {
        await runFleetAction(
          async () => {
            const owner = state.modelList.find((model) => model.name === modelName);
            const remainingEnabled = Array.isArray(owner?.googleAccounts)
              ? (owner.googleAccounts as GoogleAccountEntry[]).some(
                  (item) => item.id !== account.id && item.enabled !== false,
                )
              : false;
            const autoDisabledPool = Boolean(owner && owner.enabled !== false && !remainingEnabled);
            requireSuccess(
              await ipcRenderer.invoke('storage:google-remove-account', { modelName, accountId: account.id }),
              message('fleet.accountChangeFailed'),
            );
            quotaCache.clear();
            state.onNotifyConfigChange(
              autoDisabledPool ? 'new-session' : 'next-request',
              autoDisabledPool
                ? message('fleet.poolAutoDisabledModel', { model: modelName })
                : message('fleet.accountRemovedPoolNotice'),
            );
          },
          { showFleetError: false },
        );
        close();
      },
      status,
    );
    removeBtn.classList.add('agy-btn-danger');
    body.append(removeBtn, button(message('common.cancel'), close, undefined, false, 'sm', { bypassBusyGuard: true }));
  }
  async function runFleetAction(action: () => Promise<void>, options?: { showFleetError?: boolean }): Promise<void> {
    if (state.fleetBusy) throw new UiError(message('fleet.waitAccountChange'));
    const showFleetError = options?.showFleetError !== false;
    state.fleetBusy = true;
    fleetError = '';
    renderGoogleFleet();
    const disabledControls: (HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[] = [];
    const roots = document.querySelectorAll<HTMLElement>(
      '#agy-custom-models-section, #agy-modal-overlay, .agy-modal-overlay',
    );
    for (const root of roots) {
      for (const control of root.querySelectorAll<
        HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      >('button,input,select,textarea')) {
        if (control.dataset.agyBypassBusy === 'true' || control.disabled) continue;
        control.dataset.agyFleetDisabled = '1';
        control.disabled = true;
        disabledControls.push(control);
      }
    }
    try {
      await action();
    } catch (error) {
      if (showFleetError) fleetError = formatErrorMessage(error, '') || message('fleet.accountChangeFailed');
      throw error;
    } finally {
      // Keep the lock until fresh records replace the old model/group closures.
      // The button helper also guards controls created during an async rerender.
      try {
        await state.onModelsChanged();
      } finally {
        state.fleetBusy = false;
        for (const control of disabledControls) {
          if (control.dataset.agyFleetDisabled !== '1') continue;
          delete control.dataset.agyFleetDisabled;
          if (control.isConnected && control.dataset.agyLocked !== 'true' && control.dataset.agyBusy !== 'true') {
            control.disabled = false;
          }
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
    changeReason: UiText = message('fleet.configUpdatedNotice'),
  ): Promise<void> {
    // Read current records and save each owner once. A card is a display grouping;
    // its members retain their original IDs, credentials, projects and endpoints.
    const current = assertIpcArray<CustomModelEntry>(await storageAPI.getCustomModels(), message('models.loadError'));
    let poolAutoDisabled = false;
    let updatedAny = false;
    for (const owner of current) {
      const selected = new Set(members.filter((m) => m.owner.name === owner.name).map((m) => m.account.id));
      if (!selected.size || !Array.isArray(owner.googleAccounts)) continue;
      const accounts = owner.googleAccounts as GoogleAccountEntry[];
      const updated = accounts.map((account) => (selected.has(account.id) ? update(account) : account));
      const hadEnabled = accounts.some((account) => account.enabled !== false);
      const hasEnabled = updated.some((account) => account.enabled !== false);
      if (updateAvailability && owner.enabled !== false && !hasEnabled) poolAutoDisabled = true;
      requireSuccess(
        await storageAPI.saveCustomModel({
          ...owner,
          googleAccounts: updated,
          ...(updateAvailability ? { enabled: hasEnabled ? (hadEnabled ? owner.enabled : true) : false } : {}),
        }),
        message('fleet.accountChangeFailed'),
      );
      updatedAny = true;
    }
    if (updatedAny) {
      state.onNotifyConfigChange(
        poolAutoDisabled ? 'new-session' : 'next-request',
        poolAutoDisabled ? message('fleet.poolAutoDisabled') : changeReason,
      );
    }
  }
  function editFleetLabel(identity: string, members: ReturnType<typeof fleetMembers>): void {
    const { body, status, close } = openModal(state, message('fleet.editAccountLabelTitle'));
    body.append(element('p', 'agy-muted', message('fleet.editAccountLabelDesc', { identity })));
    const label = field(
      body,
      message('fleet.accountLabel'),
      'agy-fleet-account-label',
      members[0]?.account.label || '',
    );
    body.append(
      button(
        message('fleet.saveAccountLabel'),
        async () => {
          await runFleetAction(
            () =>
              updateFleetAccounts(
                members,
                (account) => ({ ...account, label: label.value.trim() }),
                false,
                message('fleet.labelUpdatedNotice'),
              ),
            { showFleetError: false },
          );
          close();
        },
        status,
        true,
      ),
      button(message('common.cancel'), close, undefined, false, 'sm', { bypassBusyGuard: true }),
    );
  }
  function removeFleetMemberships(identity: string, members: ReturnType<typeof fleetMembers>): void {
    const { body, status, close } = openModal(state, message('fleet.removeFromFleetTitle'));
    body.append(
      element(
        'p',
        '',
        message(members.length === 1 ? 'fleet.removeFromFleetConfirmOne' : 'fleet.removeFromFleetConfirmMany', {
          identity,
          count: members.length,
        }),
      ),
      element('p', 'agy-muted', message('fleet.removeFromFleetNote')),
    );
    const removeAllBtn = button(
      message('fleet.removeFromAllPools'),
      async () => {
        await runFleetAction(
          async () => {
            const removedByModel = new Map<string, Set<string>>();
            for (const { owner, account } of members) {
              requireSuccess(
                await ipcRenderer.invoke('storage:google-remove-account', {
                  modelName: owner.name,
                  accountId: account.id,
                }),
                message('fleet.accountChangeFailed'),
              );
              let ids = removedByModel.get(owner.name);
              if (!ids) {
                ids = new Set<string>();
                removedByModel.set(owner.name, ids);
              }
              ids.add(account.id);
            }
            let autoDisabledPool = false;
            for (const [ownerName, removedIds] of removedByModel) {
              const owner = state.modelList.find((model) => model.name === ownerName);
              if (!owner || owner.enabled === false) continue;
              const remainingEnabled = Array.isArray(owner.googleAccounts)
                ? (owner.googleAccounts as GoogleAccountEntry[]).some(
                    (item) => !removedIds.has(item.id) && item.enabled !== false,
                  )
                : false;
              if (!remainingEnabled) {
                autoDisabledPool = true;
                break;
              }
            }
            if (removedByModel.size > 0) {
              state.onNotifyConfigChange(
                autoDisabledPool ? 'new-session' : 'next-request',
                autoDisabledPool ? message('fleet.removedFleetPoolDisabled') : message('fleet.removedFleetNotice'),
              );
            }
          },
          { showFleetError: false },
        );
        close();
      },
      status,
    );
    removeAllBtn.classList.add('agy-btn-danger');
    body.append(
      removeAllBtn,
      button(message('common.cancel'), close, undefined, false, 'sm', { bypassBusyGuard: true }),
    );
  }
  function relativeQuotaReset(value: string): UiText {
    const diff = Date.parse(value) - Date.now();
    if (!Number.isFinite(diff)) return '';
    if (diff <= 0) return message('fleet.resetDue');
    const minutes = Math.ceil(diff / 60_000);
    if (minutes >= 1440) {
      return message('fleet.resetsInDays', {
        days: Math.floor(minutes / 1440),
        hours: Math.floor((minutes % 1440) / 60),
      });
    }
    if (minutes >= 60) {
      return message('fleet.resetsInHours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
    }
    return message('fleet.resetsInMinutes', { minutes });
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
      quota.append(element('span', 'agy-muted', message('fleet.loadingQuota')));
      return;
    }
    // The flat snapshot contains every parsed bucket, including groups. Never
    // deduplicate across projects, model pools, or distinct model buckets.
    const buckets = cached.quota?.buckets || [];
    if (!buckets.length) {
      quota.append(element('span', 'agy-muted', message('fleet.noBuckets')));
      return;
    }
    const groups = new Map<string, QuotaBucket[]>();
    for (const bucket of buckets) {
      const title = bucket.groupName || '';
      groups.set(title, [...(groups.get(title) || []), bucket]);
    }
    for (const [groupTitle, groupBuckets] of groups) {
      const group = element('div', 'agy-quota-group');
      group.append(element('div', 'agy-quota-group-title', groupTitle || message('fleet.reportedQuota')));
      for (const bucket of groupBuckets) {
        const block = element('div', 'agy-quota-bucket');
        const fraction = bucket.remainingFraction;
        const known = typeof fraction === 'number' && Number.isFinite(fraction);
        block.dataset.exhausted = String(known && fraction <= 0);
        const mappedKey = FLEET_BUCKET_LABELS.get(bucket.id);
        const bucketTitle: UiText = bucket.displayName || (mappedKey ? message(mappedKey) : bucket.id);
        const heading = element('div', 'agy-quota-heading');
        heading.append(
          element('span', 'agy-muted', bucketTitle),
          element(
            'span',
            'agy-quota-value',
            known
              ? message('fleet.pctRemaining', { pct: Math.round(Math.max(0, Math.min(1, fraction)) * 100) })
              : message('fleet.remainingQuotaUnknown'),
          ),
        );
        block.append(heading);
        if (known) {
          const progress = element('progress');
          progress.max = 1;
          progress.value = Math.max(0, Math.min(1, fraction));
          const progressLabel: UiText = groupTitle
            ? message('fleet.progressLabelWithGroup', { group: groupTitle, bucket: bucketTitle })
            : bucketTitle;
          bindUiAttribute(progress, 'aria-label', message('fleet.progressAria', { label: progressLabel }));
          block.append(progress);
        }
        if (bucket.resetTime) {
          const text = relativeQuotaReset(bucket.resetTime);
          if (text) {
            const reset = element('div', 'agy-quota-reset', text);
            const resetMs = Date.parse(bucket.resetTime);
            if (Number.isFinite(resetMs)) bindUiTimestamp(reset, resetMs, 'datetime', 'title');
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
    if (fleetCollapsed && !force) return;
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
          requireSuccess(result, message('fleet.quotaCheckError'));
          if (fleetEpoch === epoch) quotaCache.set(key, { quota: result.quota, at: Date.now() });
        } catch (error) {
          if (fleetEpoch === epoch) {
            quotaCache.set(key, {
              error: formatErrorMessage(error, message('fleet.quotaCheckError')) || message('fleet.quotaCheckError'),
              at: Date.now(),
            });
          }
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
    const collapse = button('', () => {
      fleetCollapsed = !fleetCollapsed;
      try {
        localStorage.setItem('agy_google_fleet_collapsed', String(fleetCollapsed));
      } catch {}
      renderGoogleFleet();
      document.getElementById('agy-fleet-collapse')?.focus({ preventScroll: true });
      if (!fleetCollapsed) void refreshFleetQuotas();
    });
    collapse.classList.add('agy-fleet-toggle');
    collapse.id = 'agy-fleet-collapse';
    collapse.setAttribute('aria-expanded', String(!fleetCollapsed));
    collapse.setAttribute('aria-controls', 'agy-fleet-details');
    const chevron = createNativeSvg(NATIVE_CHEVRON_RIGHT_PATH, 14);
    chevron.classList.add('agy-fleet-chevron');
    collapse.append(
      chevron,
      element(
        'span',
        '',
        message(rows.length === 1 ? 'fleet.headerCountOne' : 'fleet.headerCountMany', { count: rows.length }),
      ),
    );
    header.append(collapse);
    const actions = element('div', 'agy-actions');
    const targetPool = element('select', 'no-focus-ring');
    targetPool.id = 'agy-fleet-target-pool';
    bindUiAttribute(targetPool, 'aria-label', message('fleet.poolSelectAria'));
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
    const add = button(message('fleet.addAccount'), () => connectFleetAccount(targetPool.value));
    add.id = 'agy-pool-add-account-btn';
    const refresh = button(fleetRefreshing ? message('fleet.refreshingQuotas') : message('fleet.refreshQuotas'), () =>
      refreshFleetQuotas(true),
    );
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
      element('span', '', message('fleet.nativeFailover')),
      element(
        'span',
        'agy-muted',
        fallbackInput.indeterminate
          ? message('fleet.somePoolsEnabled')
          : fallbackInput.checked
            ? message('common.enabled')
            : message('common.disabled'),
      ),
    );
    fallbackInput.addEventListener('change', async () => {
      const enabled = fallbackInput.checked;
      try {
        await runFleetAction(async () => {
          const models = assertIpcArray<CustomModelEntry>(
            await storageAPI.getCustomModels(),
            message('models.loadError'),
          );
          let savedAny = false;
          for (const model of models) {
            if (model.provider !== 'google-cloudcode') continue;
            requireSuccess(
              await storageAPI.saveCustomModel({
                ...model,
                googlePool: { ...((model.googlePool as object) || {}), nativeFailoverEnabled: enabled },
              }),
              message('fleet.accountChangeFailed'),
            );
            savedAny = true;
          }
          if (savedAny) {
            state.onNotifyConfigChange(
              'next-request',
              message('fleet.fallbackChangedNotice', {
                state: message(enabled ? 'fleet.fallbackStateEnabled' : 'fleet.fallbackStateDisabled'),
              }),
            );
          }
        });
      } catch {
        /* runFleetAction displays the persisted result and error. */
      }
    });
    wrap.append(fallback, element('p', 'agy-muted', message('fleet.fleetHelpDesc')));
    const table = element('table', 'agy-fleet-table');
    bindUiAttribute(table, 'aria-label', message('fleet.tableAria'));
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
        element(
          'div',
          'agy-muted',
          message(members.length === 1 ? 'fleet.memberCountOne' : 'fleet.memberCountMany', { count: members.length }),
        ),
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
          activeCount === 0
            ? message('common.disabled')
            : activeCount === members.length
              ? message('common.enabled')
              : message('fleet.partiallyEnabled'),
        ),
      );
      const accountActions = element('div', 'agy-actions agy-fleet-account-actions');
      const removeFromFleetBtn = button(message('fleet.removeFromFleet'), () =>
        removeFleetMemberships(accountIdentity, members),
      );
      removeFromFleetBtn.classList.add('agy-btn-danger');
      accountActions.append(
        button(activeCount ? message('fleet.disableAccount') : message('fleet.enableAccount'), async () => {
          try {
            await runFleetAction(() =>
              updateFleetAccounts(
                members,
                (account) => ({ ...account, enabled: activeCount === 0 }),
                true,
                message(activeCount ? 'fleet.accountDisabledNotice' : 'fleet.accountEnabledNotice'),
              ),
            );
          } catch {
            /* runFleetAction displays the persisted error in fleet status. */
          }
        }),
        button(message('fleet.editLabel'), () => editFleetLabel(accountIdentity, members)),
        removeFromFleetBtn,
      );
      cardHeader.append(identity, accountActions);
      card.append(cardHeader);
      const pools = element('div', 'agy-fleet-pools');
      for (const { account, owner } of members) {
        const cached = quotaCache.get(quotaKey(owner, account));
        const pool = element('section', 'agy-fleet-pool');
        pool.setAttribute('role', 'group');
        bindUiAttribute(
          pool,
          'aria-label',
          message('fleet.poolAria', { model: owner.displayName || owner.name, id: account.id }),
        );
        pool.dataset.modelName = owner.name;
        pool.dataset.accountId = account.id;
        const poolHeading = element('div', 'agy-group-heading');
        const poolIdentity = element('div');
        const poolMeta = element('div', 'agy-muted');
        poolMeta.append(
          document.createTextNode(`${owner.name} · `),
          element('span', '', message('fleet.poolAccountMeta', { id: account.id })),
        );
        if (account.project) {
          poolMeta.append(
            document.createTextNode(' · '),
            element('span', '', message('fleet.poolProjectMeta', { project: account.project })),
          );
        }
        poolIdentity.append(element('h3', '', owner.displayName || owner.name), poolMeta);
        const preferred =
          (owner.googlePool as { preferredAccountId?: string } | undefined)?.preferredAccountId === account.id;
        const enabled = owner.enabled !== false && account.enabled !== false;
        poolHeading.append(
          poolIdentity,
          element(
            'span',
            `agy-pool-badge${preferred ? ' agy-pool-preferred' : ''}`,
            !enabled ? message('common.disabled') : preferred ? message('fleet.preferred') : message('fleet.automatic'),
          ),
        );
        pool.append(poolHeading);
        const quota = element('div', 'agy-fleet-quotas');
        renderPoolQuota(quota, cached);
        const rowActions = element('div', 'agy-actions');
        const choose = button(preferred ? message('fleet.automatic') : message('fleet.usePreferred'), async () => {
          try {
            await runFleetAction(async () => {
              requireSuccess(
                await ipcRenderer.invoke('storage:google-select-account', {
                  modelName: owner.name,
                  ...(preferred ? {} : { accountId: account.id }),
                }),
                message('fleet.accountChangeFailed'),
              );
              state.onNotifyConfigChange(
                'next-request',
                message(preferred ? 'fleet.selectionResetAuto' : 'fleet.preferredUpdated'),
              );
            });
          } catch {
            /* runFleetAction displays the persisted error in fleet status. */
          }
        });
        choose.disabled = !enabled;
        const removePoolBtn = button(message('fleet.remove'), () => removeFleetAccount(account, owner.name));
        removePoolBtn.classList.add('agy-btn-danger');
        rowActions.append(
          choose,
          account.authMode === 'antigravity'
            ? button(message('fleet.reconnect'), () => connectFleetAccount(owner.name, account.id))
            : button(message('fleet.editAccount'), () => state.onOpenModelModal(owner)),
          removePoolBtn,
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
    setStatus(status, fleetError || (fleetRefreshing ? message('fleet.checkingPoolQuotas') : ''), !!fleetError);
    container.setAttribute('aria-busy', String(state.fleetBusy || fleetRefreshing));
    container.replaceChildren(header, status, wrap);
    if (state.fleetBusy) {
      for (const control of container.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>(
        'button,input,select',
      )) {
        if (control !== collapse && control.dataset.agyBypassBusy !== 'true' && !control.disabled) {
          control.dataset.agyFleetDisabled = '1';
          control.disabled = true;
        }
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
