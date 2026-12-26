import type { RelayClient } from '../../relay/client';
import { folderName, normalizeFolder } from '../../shell/sidebar';
import { useAsync } from '../../ui/useAsync';

/** A folder's name to show: `~` for the machine's home, asked of it only when `cwd` is a path. */
export function useFolderLabel(client: Pick<RelayClient, 'browse'>, cwd = '~'): string {
  const folder = normalizeFolder(cwd) || '~';
  const isPath = folder !== '~';
  const home = useAsync(async () => (isPath ? normalizeFolder((await client.browse('~')).path) : null), [client, isPath]);
  return isPath && folder !== home.data ? folderName(folder) : '~';
}
