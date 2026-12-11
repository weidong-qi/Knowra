import { useMemo } from 'react';
import type { AccountPreferences, PreferencePatch } from '@study-accelerator/shared/account-preferences';
import { Checkbox, Select } from '../../components/ui';
import { AppearanceSettings } from '../settings/OverlayMaterialSettings';
import { ModelConnectionSettings } from '../settings/ModelConnectionSettings';
import type { ModelSettingsStatus } from '../settings/modelSettings';
import type { AssistantStatus } from '../assistant/assistantApi';
import type { WorkspaceRequest } from './AccountNotes';

interface Props {
  inactive: boolean;
  preferences: AccountPreferences;
  update(patch: PreferencePatch): void;
  request: WorkspaceRequest;
}

export function AccountSettings({ inactive, preferences, update, request }: Props) {
  const services = useMemo(() => {
    const path = '/api/ai/model-settings';
    const headers = { 'X-Knowra-Model-Settings': '1' };
    return {
      model: {
        status: () => request<ModelSettingsStatus>(path),
        save: (value: { modelId: string; apiKey: string }) => request<ModelSettingsStatus>(path, 'PUT', value, headers),
        check: () => request<ModelSettingsStatus>(path + '/check', 'POST', undefined, headers),
        remove: () => request<ModelSettingsStatus>(path, 'DELETE', undefined, headers)
      },
      status: () => request<AssistantStatus>('/api/ai/assistant/status')
    };
  }, [request]);
  return (
    <section aria-label="账号设置">
      <Select
        key={String(inactive)}
        label="笔记字号"
        selectedKey={String(preferences.noteFontSize)}
        options={[15, 17, 19].map(size => ({ id: String(size), label: size + ' px' }))}
        onSelectionChange={key => {
          if (key !== null) update({ noteFontSize: Number(key) as AccountPreferences['noteFontSize'] });
        }}
      />
      <Checkbox isSelected={preferences.reduceMotion} onChange={reduceMotion => update({ reduceMotion })}>
        减少动效
      </Checkbox>
      <Checkbox
        isSelected={preferences.appearance.mode === 'dark'}
        onChange={dark => update({ appearance: { mode: dark ? 'dark' : 'light' } })}
      >
        深色外观
      </Checkbox>
      <AppearanceSettings
        appearance={preferences.appearance}
        onChange={appearance => update({ appearance })}
        showShellSettings={false}
        suspendOverlays={inactive}
      />
      <ModelConnectionSettings accountServices={services} suspendOverlays={inactive} />
    </section>
  );
}
