import { fireEvent, render, screen } from '@testing-library/react-native';
import { ScrollView } from 'react-native';

import { fakeRelay, pump } from '../../../testing/relayHarness';
import { FolderPicker } from '../FolderPicker';
import { breadcrumb, joinPath, parentPath } from '../paths';

const FOLDERS = {
  '/home/me': [
    { name: 'shop', dir: true, repo: true },
    { name: 'notes.txt', dir: false, repo: false },
    { name: 'docs', dir: true, repo: false },
    { name: '.cache', dir: true, repo: false },
  ],
  '/home/me/shop': [{ name: 'src', dir: true, repo: false }],
};

describe('paths', () => {
  it('finds the parent, joins a name and splits a path into crumbs', () => {
    expect(parentPath('/home/me')).toBe('/home');
    expect(parentPath('/home')).toBe('/');
    expect(parentPath('/')).toBeNull();
    expect(parentPath('C:\\Users')).toBe('C:\\');
    expect(joinPath('/home/me', 'shop')).toBe('/home/me/shop');
    expect(joinPath('/', 'etc')).toBe('/etc');
    expect(breadcrumb('/home/me')).toEqual([
      { label: '/', path: '/' },
      { label: 'home', path: '/home' },
      { label: 'me', path: '/home/me' },
    ]);
  });
});

describe('FolderPicker', () => {
  it('lists the browse results, folders first, goes into a folder and up, and opens a session there', async () => {
    const relay = fakeRelay({ folders: FOLDERS, home: '/home/me' });
    await pump();
    const opened: string[] = [];
    await render(<FolderPicker relay={relay.client} machineName="Workstation" onOpened={(session) => opened.push(session)} />);
    await pump();

    expect(relay.sent('browse').map((m) => m.path)).toEqual(['~']);
    const rows = screen.getAllByTestId('folder-entry').map((row) => row.props.accessibilityLabel);
    expect(rows).toEqual(['docs, folder', 'shop, folder, repository', 'notes.txt, file']);
    expect(screen.getByText('Repo')).toBeTruthy();
    expect(screen.getByLabelText('Go to me')).toBeTruthy(); // the breadcrumb

    await fireEvent.press(screen.getByLabelText('shop, folder, repository'));
    await pump();
    expect(relay.sent('browse').map((m) => m.path)).toEqual(['~', '/home/me/shop']);
    expect(screen.getAllByTestId('folder-entry').map((row) => row.props.accessibilityLabel)).toEqual(['src, folder']);

    await fireEvent.press(screen.getByLabelText('Up one folder'));
    await pump();
    expect(relay.sent('browse').at(-1)?.path).toBe('/home/me');
    await fireEvent.press(screen.getByLabelText('shop, folder, repository'));
    await pump();

    await fireEvent.press(screen.getByLabelText('Open a session in shop'));
    await pump();
    expect(relay.sent('open')).toEqual([{ type: 'open', id: expect.any(String), cwd: '/home/me/shop' }]);
    expect(opened).toEqual(['fake-1']);
  });

  it('lets the folder list scroll on its own inside a scrolling form', async () => {
    const relay = fakeRelay({ folders: FOLDERS, home: '/home/me' });
    await pump();
    await render(<FolderPicker relay={relay.client} machineName="Workstation" onOpened={() => {}} />);
    await pump();

    expect(screen.getByTestId('folder-list').props.nestedScrollEnabled).toBe(true);
  });

  it('starts in the folder given', async () => {
    const relay = fakeRelay({ folders: FOLDERS, home: '/home/me' });
    await pump();
    await render(<FolderPicker relay={relay.client} machineName="Workstation" start="/home/me/shop" onOpened={() => undefined} />);
    await pump();
    expect(relay.sent('browse').map((m) => m.path)).toEqual(['/home/me/shop']);
    expect(screen.getByLabelText('Open a session in shop')).toBeTruthy();
  });

  it('falls back to ~ when the folder given can’t be read', async () => {
    const browse = jest.fn(async (path: string) => {
      if (path !== '~') throw new Error('no such folder');
      return { path: '/home/me', entries: FOLDERS['/home/me'] };
    });
    await render(<FolderPicker relay={{ browse, open: async () => 's' }} machineName="Workstation" start="/gone" onOpened={() => undefined} />);
    await pump();
    expect(browse.mock.calls).toEqual([['/gone'], ['~']]);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('Open a session in me')).toBeTruthy();
  });

  it('keeps the current folder of a deep path in view: the path scrolls to its end as it changes', async () => {
    const toEnd = jest.spyOn(ScrollView.prototype as unknown as { scrollToEnd(o?: object): void }, 'scrollToEnd');
    const relay = fakeRelay({ folders: FOLDERS, home: '/home/me' });
    await pump();
    await render(<FolderPicker relay={relay.client} machineName="Workstation" onOpened={() => undefined} />);
    await pump();
    toEnd.mockClear();
    await fireEvent(screen.getByTestId('folder-path'), 'contentSizeChange', 900, 30);
    expect(toEnd).toHaveBeenCalledTimes(1);
    toEnd.mockRestore();
  });

  it("says why it couldn't read a folder", async () => {
    const relay = fakeRelay({ folders: FOLDERS, home: '/home/me' });
    relay.host.browseError = 'permission denied';
    await pump();
    await render(<FolderPicker relay={relay.client} machineName="Workstation" onOpened={() => undefined} />);
    await pump();
    expect(screen.getByText("Couldn't read the folder: permission denied")).toBeTruthy();
  });
});
