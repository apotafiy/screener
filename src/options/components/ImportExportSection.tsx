import React, { useRef } from 'react';
import type { Settings } from '../../types';
import { validateSettings } from '../../schema';
import { ToastKind } from './Toast';

interface Props {
  settings: Settings;
  onImport: (s: Settings) => Promise<void>;
  showToast: (msg: string, kind: ToastKind) => void;
}

export function ImportExportSection({
  settings,
  onImport,
  showToast,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(settings, null, 2)], {
      type: 'application/json',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'screener-settings.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const handleImportClick = () => {
    fileRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      let text: string;
      try {
        text = await file.text();
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), ToastKind.Error);
        return;
      }

      let obj: unknown;
      try {
        obj = JSON.parse(text) as unknown;
      } catch {
        showToast('Could not parse the file as JSON.', ToastKind.Error);
        return;
      }

      const { errors } = validateSettings(obj);
      if (errors.length > 0) {
        showToast(
          'Invalid settings:\n' +
            errors
              .map((err) => `${err.path}: ${err.message}`)
              .join('\n'),
          ToastKind.Error,
        );
        return;
      }
      if (
        !confirm(
          'This will replace all your current schedules and provider settings. Continue?',
        )
      )
        return;
      try {
        await onImport(obj as Settings);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), ToastKind.Error);
      }
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <>
      <p className="section-description">
        Export downloads your schedules and provider settings as JSON, without
        API keys. Import validates a file and replaces those settings after
        confirmation.
      </p>
      <div id="io-controls">
        <button type="button" onClick={handleExport}>Export</button>
        <button type="button" onClick={handleImportClick}>Import</button>
        <input
          ref={fileRef}
          type="file"
          id="io-file"
          accept=".json"
          style={{ display: 'none' }}
          onChange={handleFileChange}
        />
      </div>
    </>
  );
}