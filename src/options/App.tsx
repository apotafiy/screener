import React, { useState, useEffect, useCallback, useRef } from 'react';
import type { Settings, ProviderConfig, Schedule } from '../types';
import { ProviderKind, Strictness } from '../types';
import { defaultSettings } from '../defaults';
import {
  loadSettings,
  saveSettings,
  loadApiKey,
  saveApiKey,
  loadFallbackApiKey,
  saveFallbackApiKey,
} from '../storage';
import { validateSettings, normalizeKeywordLists, type ValidationError } from '../schema';
import { ProviderSection } from './components/ProviderSection';
import { SchedulesSection, uid } from './components/SchedulesSection';
import { TestSection } from './components/TestSection';
import { LogSection } from './components/LogSection';
import { StatsSection } from './components/StatsSection';
import { ImportExportSection } from './components/ImportExportSection';
import { Toast, ToastKind } from './components/Toast';
import { Help } from './components/Help';
import { Icon, IconName } from './components/Icon';
import { SettingsPanel } from './components/SettingsPanel';
import {
  deniedPermissionMessage,
  hostPatternForUrl,
  requestProviderPermissions,
} from './permissions';
import {
  missingRequiredKeys,
  isSaveBlocked,
  type MissingKeyIssue,
} from './requirements';

export enum SectionId {
  Provider = 'provider',
  Schedules = 'schedules',
  Blocking = 'blocking',
  Stats = 'stats',
  Preview = 'preview',
  Log = 'log',
  Data = 'data',
}

const NAV_ITEMS: { id: SectionId; label: string; icon: IconName }[] = [
  { id: SectionId.Provider, label: 'Provider', icon: IconName.Provider },
  { id: SectionId.Schedules, label: 'Schedules', icon: IconName.Schedules },
  { id: SectionId.Blocking, label: 'Blocking', icon: IconName.Blocking },
  { id: SectionId.Stats, label: 'Statistics', icon: IconName.Stats },
  { id: SectionId.Preview, label: 'Preview', icon: IconName.Preview },
  { id: SectionId.Log, label: 'Decision Log', icon: IconName.Log },
  { id: SectionId.Data, label: 'Import/Export', icon: IconName.Data },
];

function formatMissingKeyLabels(issues: MissingKeyIssue[]): string {
  const labels = issues.map((issue) => issue.label);
  if (labels.length <= 1) return labels[0] ?? '';
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

export function App() {
  const [settings, setSettings] = useState<Settings>(defaultSettings());
  const [apiKey, setApiKey] = useState('');
  const [fallbackApiKey, setFallbackApiKey] = useState('');
  const [savedSettings, setSavedSettings] = useState<Settings | null>(null);
  const [savedApiKey, setSavedApiKey] = useState('');
  const [savedFallbackApiKey, setSavedFallbackApiKey] = useState('');
  const [activeSection, setActiveSection] = useState<SectionId>(SectionId.Provider);
  const [toast, setToast] = useState<{
    message: string;
    kind: ToastKind;
  } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [s, key, fbKey] = await Promise.all([
        loadSettings(),
        loadApiKey(),
        loadFallbackApiKey(),
      ]);
      if (cancelled) return;
      setSettings(s);
      setApiKey(key);
      setFallbackApiKey(fbKey);
      setSavedSettings(s);
      setSavedApiKey(key);
      setSavedFallbackApiKey(fbKey);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const showToast = useCallback(
    (message: string, kind: ToastKind) => {
      setToast({ message, kind });
    },
    [],
  );

  useEffect(() => {
    if (!toast) return;
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2500);
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, [toast]);

  const setProvider = useCallback(
    (p: ProviderConfig) =>
      setSettings((prev) => ({ ...prev, provider: p })),
    [],
  );
  const setFallbackProvider = useCallback(
    (p: ProviderConfig | undefined) =>
      setSettings((prev) => ({ ...prev, fallbackProvider: p })),
    [],
  );
  const setSchedules = useCallback(
    (s: Schedule[]) =>
      setSettings((prev) => ({ ...prev, schedules: s })),
    [],
  );
  const setAllowTempBypass = useCallback(
    (b: boolean) =>
      setSettings((prev) => ({ ...prev, allowTempBypass: b })),
    [],
  );
  const setStrictness = useCallback(
    (s: Strictness) =>
      setSettings((prev) => ({ ...prev, strictness: s })),
    [],
  );

  const handleSaveAll = useCallback(async () => {
    if (savedSettings === null) {
      showToast('Settings are still loading. Try saving again in a moment.', ToastKind.Error);
      return;
    }
    if (isSaveBlocked(settings, apiKey, fallbackApiKey)) {
      const missing = missingRequiredKeys(settings, apiKey, fallbackApiKey);
      showToast(
        `Cannot save: ${formatMissingKeyLabels(missing)} missing. Add the key or disable all schedules.`,
        ToastKind.Error,
      );
      return;
    }

    const schedulesWithIds = settings.schedules.map((s) =>
      s.id ? s : { ...s, id: uid() },
    );
    // Normalize keyword lists on save; doing it per keystroke can delete a line
    // while the user is still editing it into a duplicate.
    const updated = normalizeKeywordLists({ ...settings, schedules: schedulesWithIds });

    const permission = await requestProviderPermissions(updated);
    if (permission.error) {
      showToast(permission.error, ToastKind.Error);
      return;
    }
    const primaryNeedsUrl = updated.provider.kind !== ProviderKind.Mock && !hostPatternForUrl(updated.provider.baseUrl);
    const fbNeedsUrl =
      updated.fallbackProvider &&
      updated.fallbackProvider.kind !== ProviderKind.Mock &&
      !hostPatternForUrl(updated.fallbackProvider.baseUrl);
    if (primaryNeedsUrl || fbNeedsUrl) {
      showToast('Base URL must be a valid http(s) URL before saving.', ToastKind.Error);
      return;
    }

    const { errors } = validateSettings(updated);
    if (errors.length > 0) {
      showToast(errors.map((e: ValidationError) => e.path + ': ' + e.message).join('; '), ToastKind.Error);
      return;
    }

    try {
      await saveApiKey(apiKey);
      await saveFallbackApiKey(fallbackApiKey);
      await saveSettings(updated);
      setSettings(updated);
      setSavedSettings(updated);
      setSavedApiKey(apiKey);
      setSavedFallbackApiKey(fallbackApiKey);
      if (permission.denied.length > 0) {
        const warning = permission.denied.map(deniedPermissionMessage).join(' ');
        showToast(`Settings saved. ${warning}`, ToastKind.Error);
      } else {
        showToast('All settings saved.', ToastKind.Success);
      }
    } catch (e) {
      showToast(
        `Could not save settings: ${e instanceof Error ? e.message : String(e)}`,
        ToastKind.Error,
      );
    }
  }, [settings, apiKey, fallbackApiKey, savedSettings, showToast]);

  const handleImport = useCallback(
    async (imported: Settings) => {
      if (savedSettings === null) {
        throw new Error('Settings are still loading. Try importing again in a moment.');
      }
      const normalized = normalizeKeywordLists(imported);
      if (isSaveBlocked(normalized, savedApiKey, savedFallbackApiKey)) {
        const missing = missingRequiredKeys(normalized, savedApiKey, savedFallbackApiKey);
        throw new Error(
          `Cannot import: ${formatMissingKeyLabels(missing)} missing for the imported settings. Add and save the key first, or disable all schedules in the file.`,
        );
      }
      const permission = await requestProviderPermissions(normalized);
      if (permission.error) {
        throw new Error(permission.error);
      }
      await saveSettings(normalized);
      setSettings(normalized);
      setSavedSettings(normalized);
      if (permission.denied.length > 0) {
        const warning = permission.denied.map(deniedPermissionMessage).join(' ');
        showToast(`Settings imported and saved. ${warning}`, ToastKind.Error);
      } else {
        showToast('Settings imported and saved.', ToastKind.Success);
      }
    },
    [savedSettings, savedApiKey, savedFallbackApiKey, showToast],
  );

  useEffect(() => {
    function closeAllHelpPanels() {
      document.querySelectorAll<HTMLElement>('.help-panel').forEach((p) => p.setAttribute('hidden', ''));
      document.querySelectorAll<HTMLElement>('.help-btn').forEach((b) => b.setAttribute('aria-expanded', 'false'));
    }

    function positionHelpPanel(btn: HTMLElement, panel: HTMLElement) {
      const margin = 10;
      const btnRect = btn.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();

      let left = btnRect.left;
      if (left + panelRect.width > window.innerWidth - margin) {
        left = window.innerWidth - panelRect.width - margin;
      }
      if (left < margin) left = margin;

      let top = btnRect.bottom + 6;
      if (top + panelRect.height > window.innerHeight - margin) {
        const above = btnRect.top - panelRect.height - 6;
        top = above > margin ? above : margin;
      }

      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
    }

    function handleClick(e: MouseEvent) {
      const target = (e.target as HTMLElement).closest?.('.help-btn') as HTMLElement | null;
      if (target) {
        const id = target.dataset.help;
        if (!id) return;
        const panel = document.getElementById(`help-${id}`);
        if (!panel) return;
        const wasHidden = panel.hasAttribute('hidden');
        closeAllHelpPanels();
        if (wasHidden) {
          panel.removeAttribute('hidden');
          positionHelpPanel(target, panel);
          target.setAttribute('aria-expanded', 'true');
        }
        e.stopPropagation();
        return;
      }
      if ((e.target as HTMLElement).closest?.('.help-panel')) return;
      closeAllHelpPanels();
    }

    function handleResizeOrScroll() {
      closeAllHelpPanels();
    }

    document.addEventListener('click', handleClick);
    window.addEventListener('resize', handleResizeOrScroll);
    window.addEventListener('scroll', handleResizeOrScroll, true);

    return () => {
      document.removeEventListener('click', handleClick);
      window.removeEventListener('resize', handleResizeOrScroll);
      window.removeEventListener('scroll', handleResizeOrScroll, true);
    };
  }, []);

  const missingCurrent = missingRequiredKeys(settings, apiKey, fallbackApiKey);
  const saveBlocked = isSaveBlocked(settings, apiKey, fallbackApiKey);
  const canEnableSchedules = missingCurrent.length === 0;
  const saveBlockedReason = saveBlocked
    ? `Missing ${formatMissingKeyLabels(missingCurrent)}. Add ${
        missingCurrent.length > 1 ? 'both keys' : 'the key'
      } or disable all schedules to save.`
    : '';

  const savedMissing = savedSettings
    ? missingRequiredKeys(savedSettings, savedApiKey, savedFallbackApiKey)
    : [];
  const previewLocked = savedSettings === null || savedMissing.length > 0;
  let previewLockReason = '';
  if (savedSettings === null) {
    previewLockReason = 'Loading saved settings…';
  } else if (savedMissing.length > 0) {
    previewLockReason =
      missingCurrent.length === 0
        ? 'Save All Settings to enable Preview. The service worker uses your saved provider and API key.'
        : `Add and save the required provider API key (${formatMissingKeyLabels(
            savedMissing,
          )}) to enable Preview.`;
  }

  return (
    <>
      <div className="app-shell">
        <header className="app-header">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <img src="../screener-logo.png" alt="" />
            </div>
            <div className="brand-text">
              <h1>Screener</h1>
              <p>Content Filter for the Web</p>
            </div>
          </div>
          <div className="save-area">
            <button
              id="save-settings"
              type="button"
              className="primary"
              onClick={handleSaveAll}
              disabled={savedSettings === null || saveBlocked}
              aria-describedby={saveBlocked ? 'save-reason' : undefined}
            >
              Save All Settings
            </button>
            {saveBlocked && (
              <p id="save-reason" className="save-reason" role="status">
                {saveBlockedReason}
              </p>
            )}
          </div>
        </header>

        <div className="app-layout">
          <nav className="sidebar" aria-label="Settings sections">
            <div className="sidebar-label">Settings</div>
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                id={`nav-${item.id}`}
                type="button"
                className="nav-item"
                aria-current={activeSection === item.id ? 'page' : undefined}
                aria-controls={`panel-${item.id}`}
                onClick={() => setActiveSection(item.id)}
              >
                <Icon name={item.icon} />
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <main className="app-content">
            <SettingsPanel
              id="provider"
              title="Provider"
              activeSection={activeSection}
            >
              <ProviderSection
                provider={settings.provider}
                setProvider={setProvider}
                apiKey={apiKey}
                setApiKey={setApiKey}
                fallbackProvider={settings.fallbackProvider}
                setFallbackProvider={setFallbackProvider}
                fallbackApiKey={fallbackApiKey}
                setFallbackApiKey={setFallbackApiKey}
              />
            </SettingsPanel>

            <SettingsPanel
              id="schedules"
              title="Schedules"
              activeSection={activeSection}
              help={
                <Help id="matching">
                  <strong>Criteria</strong> are free text sent to the AI.{' '}
                  <strong>Keywords</strong> are matched locally (case-insensitive
                  substring on title and channel) with no API call. A block-keyword
                  match wins over an allow-keyword match, and either one
                  short-circuits before the AI runs. Prefix an entry with{' '}
                  <code>channel:</code> to match the channel only. Empty allow
                  criteria = allow everything; empty block criteria = block nothing;
                  both empty = no API call at all. When schedules overlap in time,
                  every active schedule must allow the video. They run top to bottom,
                  and the <strong>first one that blocks or errors</strong> is the one
                  shown — use the arrow buttons to set which failure you see first.
                </Help>
              }
            >
              <SchedulesSection
                schedules={settings.schedules}
                setSchedules={setSchedules}
                canEnableSchedules={canEnableSchedules}
              />
            </SettingsPanel>

            <SettingsPanel
              id="blocking"
              title="Blocking"
              activeSection={activeSection}
            >
              <div className="form-group switch-inline">
                <label className="switch-label">
                  <input
                    type="checkbox"
                    className="switch-input"
                    id="allow-temp-bypass"
                    checked={settings.allowTempBypass !== false}
                    onChange={(e) => setAllowTempBypass(e.target.checked)}
                  />
                  <span className="switch-track" aria-hidden="true"></span>
                  <span className="switch-text">
                    Allow &quot;Watch anyway&quot; bypass
                  </span>
                </label>
                <Help id="temp-bypass">
                  When on, a blocked video shows a &quot;Watch anyway&quot; button that
                  starts a 5-minute countdown; once it finishes, the video can be
                  watched for the rest of the schedule window. Turn off to block
                  confident results with no bypass. A block that only barely missed
                  the allow criteria (within 0.1 of the threshold) still offers the
                  5-minute bypass, because the result is uncertain.
                </Help>
              </div>
              <div className="form-group">
                <div className="label-row">
                  <label htmlFor="strictness">Strictness</label>
                  <Help id="strictness">
                    How aggressively the AI verdict blocks, applied to every schedule.
                    Low blocks only on strong signals; High blocks more readily. This
                    only shifts the probability cutoffs — tune your criteria first.
                  </Help>
                </div>
                <select
                  id="strictness"
                  value={settings.strictness ?? Strictness.Medium}
                  onChange={(e) => setStrictness(e.target.value as Strictness)}
                >
                  <option value={Strictness.Low}>Low (most permissive)</option>
                  <option value={Strictness.Medium}>Medium</option>
                  <option value={Strictness.High}>High (strictest)</option>
                </select>
              </div>
            </SettingsPanel>

            <SettingsPanel
              id="stats"
              title="Statistics"
              activeSection={activeSection}
            >
              <StatsSection />
            </SettingsPanel>

            <SettingsPanel
              id="preview"
              title="Preview a decision"
              activeSection={activeSection}
              help={
                <Help id="preview-decision">
                  Paste a YouTube link to see how the selected schedule would judge
                  it, without waiting for that schedule&apos;s window. It uses the
                  same title, channel, tags, category, and description as a live
                  check, and shows the probabilities against your strictness
                  cutoffs.
                </Help>
              }
            >
              <TestSection
                schedules={settings.schedules}
                locked={previewLocked}
                lockReason={previewLockReason}
              />
            </SettingsPanel>

            <SettingsPanel
              id="log"
              title="Decision Log"
              activeSection={activeSection}
            >
              <LogSection />
            </SettingsPanel>

            <SettingsPanel
              id="data"
              title="Import / Export"
              activeSection={activeSection}
            >
              <ImportExportSection
                settings={settings}
                onImport={handleImport}
                showToast={showToast}
              />
            </SettingsPanel>
          </main>
        </div>
      </div>

      <Toast toast={toast} />
    </>
  );
}
