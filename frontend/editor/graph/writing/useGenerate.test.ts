import { beforeEach, describe, expect, it } from 'vitest';
import { useGraphStore } from '../../document/store/graphStore';
import { useNotices } from '../../document/store/noticeBoard';
import { runGenerate } from './useGenerate';

describe('a generation that fails', () => {
  beforeEach(() => useNotices.setState({ notices: [] }));

  const failing = (meanwhile: () => void) => runGenerate('a', {
    run: async () => { meanwhile(); throw new Error('no model answered'); },
    apply: () => undefined,
    success: '',
  });

  it('is read in its node view -- and said as a notice where that view was closed meanwhile', async () => {
    useGraphStore.setState({ editingNodeId: 'a' });
    expect(await failing(() => undefined)).toBe(false);
    expect(useNotices.getState().notices).toEqual([]);
    await failing(() => useGraphStore.setState({ editingNodeId: null }));
    expect(useNotices.getState().notices.map((notice) => notice.text)).toEqual(['“a”: no model answered']);
  });
});
