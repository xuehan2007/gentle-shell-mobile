import { fireEvent, render, screen, within } from '@testing-library/react-native';

import { columnY, erdCanvas } from '../layout/erd';
import { parseErd } from '../model/erd';
import { Surface } from '../Surface';
import { erdDetails } from '../testing/fixtures';
import { drag, finger, tap } from '../testing/gesture';
import { lastEvent, onlyPrompt } from '../testing/surface';
import { snap } from '../ui/drag';
import { fakeTimeHere } from '../../testing/fakeTimeHere';

const laid = () => erdCanvas(parseErd(erdDetails.spec));

fakeTimeHere();

describe('the data model, drawn as the desktop draws it', () => {
  it('draws tables with their columns, types and the cardinality pills of every relation', async () => {
    await render(<Surface surface={erdDetails} />);
    const posts = screen.getByTestId('genui-table-posts');
    expect(within(posts).getByText('posts')).toBeTruthy();
    expect(within(posts).getByText('3')).toBeTruthy();
    expect(within(screen.getByTestId('genui-column-users.email')).getByText('text uq')).toBeTruthy();
    expect(within(screen.getByTestId('genui-relation-posts.id->tags.id')).getByText('n:n · tagged')).toBeTruthy();
    expect(within(screen.getByTestId('genui-relation-posts.author_id->users.id')).getByText('n:1')).toBeTruthy();
  });
});

describe('asking', () => {
  it('asks about a table, a column and a relation', async () => {
    const onAsk = jest.fn();
    await render(<Surface surface={erdDetails} onAsk={onAsk} />);
    await tap(screen.getByTestId('genui-table-users'));
    await fireEvent.press(screen.getByTestId('genui-erd-ask'));
    expect(onAsk).toHaveBeenLastCalledWith('About table “users” in the “Schema” data model (schema): ');
    await tap(screen.getByTestId('genui-column-users.email'));
    await fireEvent.press(screen.getByTestId('genui-erd-ask'));
    expect(onAsk).toHaveBeenLastCalledWith('About column users.email in the “Schema” data model (schema): ');
    await fireEvent.press(screen.getByTestId('genui-relation-posts.id->tags.id'));
    await fireEvent.press(screen.getByTestId('genui-erd-ask'));
    expect(onAsk).toHaveBeenLastCalledWith('About the relation posts.id → tags.id in the “Schema” data model (schema): ');
  });

  it('read-only: no Add table, the details only ask', async () => {
    await render(<Surface surface={erdDetails} onAsk={jest.fn()} />);
    expect(screen.queryByTestId('genui-add-table')).toBeNull();
    await tap(screen.getByTestId('genui-table-users'));
    for (const id of ['genui-erd-rename', 'genui-erd-delete', 'genui-erd-add-column']) expect(screen.queryByTestId(id)).toBeNull();
  });
});

describe('editing, sent as the desktop’s change list', () => {
  it('long-press a table’s header and drag moves the table on the grid', async () => {
    const onEvent = jest.fn();
    await render(<Surface surface={erdDetails} onEvent={onEvent} />);
    const area = laid().tables.get('posts')!;
    await drag(screen.getByTestId('genui-table-posts'), 33, 71);
    await fireEvent.press(screen.getByTestId('genui-send'));
    expect(onlyPrompt(onEvent)).toMatchObject({
      id: 'schema',
      changes: [{ op: 'move', table: 'posts', x: snap(area.x + 33), y: snap(area.y + 71) }],
      summary: ['moved table “posts”'],
    });
    expect(lastEvent(onEvent).kind).toBe('erd');
  });

  it('dragging a column onto another relates them, with the cardinality the keys suggest', async () => {
    const onEvent = jest.fn();
    await render(<Surface surface={erdDetails} onEvent={onEvent} />);
    const { tables } = laid();
    const users = tables.get('users')!;
    const tags = tables.get('tags')!;
    const from = { x: users.x + users.w / 2, y: columnY(users, 1) };
    const to = { x: tags.x + tags.w / 2, y: columnY(tags, 1) };
    await finger(screen.getByTestId('genui-column-users.email')).drag(to.x - from.x, to.y - from.y, 4);
    await fireEvent.press(screen.getByTestId('genui-send'));
    expect(onlyPrompt(onEvent)).toMatchObject({
      changes: [{ op: 'add_relation', relation: { id: 'users.email->tags.name', from: 'users.email', to: 'tags.name', cardinality: '1-n' } }],
      summary: ['related users.email → tags.name (1-n)'],
    });
  });

  describe('where a dragged column lands', () => {
    const at = (id: string, x: number, y: number) => ({ id, columns: [{ name: `${id}_a`, type: 'text' }], x, y });
    const details = { ...erdDetails, spec: { tables: [at('from', 0, 0), at('under', 400, 0), at('over', 500, 0)], relations: [] } };
    const { tables } = erdCanvas(parseErd(details.spec));
    const from = tables.get('from')!;
    const under = tables.get('under')!;
    const over = tables.get('over')!;
    const y = columnY(from, 0);
    const relations = async (x: number, dy = 0) => {
      const onEvent = jest.fn();
      const view = await render(<Surface surface={details} onEvent={onEvent} />);
      await finger(screen.getByTestId('genui-column-from.from_a')).drag(x - (from.x + from.w / 2), dy);
      const send = screen.queryByTestId('genui-send');
      if (send) await fireEvent.press(send);
      await view.unmount();
      return onEvent.mock.calls.flatMap(([event]) => event.changes.map((c: { relation: { to: unknown } }) => c.relation.to));
    };

    it('is the table under the finger; the last drawn wins where they overlap', async () => {
      expect(columnY(under, 0)).toBe(y);
      expect(await relations(under.x + 20)).toEqual(['under.under_a']);
      expect(await relations(over.x + 20)).toEqual(['over.over_a']);
    });

    it('counts the edges in and the gaps out', async () => {
      expect(await relations(under.x)).toEqual(['under.under_a']);
      expect(await relations(over.x + over.w)).toEqual(['over.over_a']);
      expect(await relations(under.x - 1)).toEqual([]);
      expect(await relations(over.x + over.w + 1)).toEqual([]);
      expect(await relations(under.x + 20, 300)).toEqual([]);
    });
  });

  it('adds a column to a table, named at once', async () => {
    const onEvent = jest.fn();
    await render(<Surface surface={erdDetails} onEvent={onEvent} />);
    await tap(screen.getByTestId('genui-table-users'));
    await fireEvent.press(screen.getByTestId('genui-erd-add-column'));
    const field = screen.getByTestId('genui-rename-field');
    await fireEvent.changeText(field, 'name');
    await fireEvent(field, 'submitEditing');
    expect(screen.getByTestId('genui-column-users.name')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('genui-send'));
    expect(onlyPrompt(onEvent)).toMatchObject({ changes: [{ op: 'add_column', table: 'users', column: { name: 'name', type: 'text' } }], summary: ['added column users.name (text)'] });
  });

  it('adds a table with an id key', async () => {
    const onEvent = jest.fn();
    await render(<Surface surface={erdDetails} onEvent={onEvent} />);
    await fireEvent.press(screen.getByTestId('genui-add-table'));
    await fireEvent(screen.getByTestId('genui-rename-field'), 'submitEditing');
    await fireEvent.press(screen.getByTestId('genui-send'));
    const prompt = onlyPrompt(onEvent);
    expect(prompt.changes).toEqual([{ op: 'add_table', table: expect.objectContaining({ id: 'table_4', name: 'table_4', columns: [{ name: 'id', type: 'uuid', pk: true }] }) }]);
    expect(prompt.summary).toEqual(['added table “table_4” (1 column)']);
  });

  it('removes a relation and a column; sets a cardinality and a column flag (in the desktop’s diff order: tables in order, then relations)', async () => {
    const onEvent = jest.fn();
    await render(<Surface surface={erdDetails} onEvent={onEvent} />);
    await fireEvent.press(screen.getByTestId('genui-relation-posts.author_id->users.id'));
    await fireEvent.press(screen.getByTestId('genui-erd-cardinality-1-1'));
    await fireEvent.press(screen.getByTestId('genui-relation-posts.id->tags.id'));
    await fireEvent.press(screen.getByTestId('genui-erd-delete'));
    await tap(screen.getByTestId('genui-column-posts.title'));
    await fireEvent.press(screen.getByTestId('genui-erd-flag-nullable-nullable'));
    await tap(screen.getByTestId('genui-column-tags.name'));
    await fireEvent.press(screen.getByTestId('genui-erd-delete'));
    await fireEvent.press(screen.getByTestId('genui-send'));
    expect(onlyPrompt(onEvent)).toMatchObject({
      changes: [
        { op: 'remove_relation', relation: 'posts.id->tags.id' },
        { op: 'update_column', table: 'posts', column: 'title', nullable: true },
        { op: 'remove_column', table: 'tags', column: 'name' },
        { op: 'update_relation', relation: 'posts.author_id->users.id', cardinality: '1-1' },
      ],
      summary: ['removed the relation posts.id → tags.id', 'made posts.title nullable', 'removed column tags.name', 'made posts.author_id → users.id 1-1'],
    });
  });
});
