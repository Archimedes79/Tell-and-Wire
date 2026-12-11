import { describe, expect, it } from 'vitest';
import { folderOf } from './browseStart';

describe('the folder a path is in', () => {
  it('is the root itself for a file in a root, and nothing for a bare name', () => {
    expect(folderOf('C:\\tools\\tool.json')).toBe('C:\\tools');
    expect(folderOf('/home/me/tool/')).toBe('/home/me');
    // 'D:' alone is the current folder of drive D, and '' is where the server was started: neither is the root.
    expect(folderOf('D:\\tool.json')).toBe('D:\\');
    expect(folderOf('/tool')).toBe('/');
    expect(folderOf('tool')).toBe('');
  });
});
