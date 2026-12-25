import Constants from 'expo-constants';
import { useState } from 'react';
import { loadOptionalNative } from '../../modules/optionalNative';
import { useT } from '../i18n';
import { Section } from '../screens/SettingsParts';
import { Button } from '../ui/common';
import { updateFor, type Release } from '../updates/androidRelease';
import { Note } from './parts';

type Result = 'ready' | 'allow' | 'incompatible';
interface Installer {
  abi(): string;
  download(tag: string, digest: string): Promise<Result>;
  install(digest: string): Promise<Result>;
}

export function AppUpdateSection() {
  const t = useT();
  const [installer] = useState(() => loadOptionalNative<Installer>('GentleUpdate'));
  const [release, setRelease] = useState<Release | null>(null);
  const [status, setStatus] = useState<Result | 'busy' | 'latest' | 'error' | null>(null);
  const [ready, setReady] = useState(false);
  if (!installer) return null;
  const current = 'v' + Constants.expoConfig?.version + '-zh.' + Constants.expoConfig?.extra?.zhRevision;
  const check = async () => {
    setStatus('busy');
    try {
      if (!release) {
        const response = await fetch('https://api.github.com/repos/xuehan2007/gentle-shell-mobile/releases/latest');
        if (!response.ok) throw new Error('Release unavailable');
        const next = updateFor(current, installer.abi(), await response.json());
        setRelease(next);
        setStatus(next ? null : 'latest');
      } else {
        const result = ready ? await installer.install(release.digest) : await installer.download(release.tag, release.digest);
        setReady(result !== 'incompatible');
        setStatus(result);
      }
    } catch {
      setReady(false);
      setRelease(null);
      setStatus('error');
    }
  };
  const label = ready ? t('native.appUpdate.install') : release ? t('native.appUpdate.download') + ' · ' + release.mb + ' MB' : t('settings.updates.check');
  return (
    <Section icon="refresh-cw" title={t('native.appUpdate.title')} description={release ? current + ' → ' + release.tag : current}>
      {status ? <Note tone={status === 'error' || status === 'incompatible' ? 'danger' : 'info'}>{t(`native.appUpdate.${status}`)}</Note> : null}
      <Button label={label} kind="primary" disabled={status === 'busy'} onPress={() => void check()} />
    </Section>
  );
}
