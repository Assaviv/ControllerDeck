import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { resolveHomeFolder } from './home-folder.js';

const root = await mkdtemp(join(tmpdir(), 'cd-home-'));
const home = join(root, 'home');
const outside = join(root, 'outside');
await mkdir(join(home, 'proj', 'sub'), { recursive: true });
await mkdir(outside);
await writeFile(join(home, 'file.txt'), 'x');
await symlink(outside, join(home, 'escape'));
await symlink(join(home, 'proj'), join(home, 'alias'));
await mkdir(`${home}-evil`); // sibling sharing the prefix
afterAll(() => rm(root, { recursive: true, force: true }));

describe('resolveHomeFolder', () => {
  it.each([
    [join(home, 'proj'), join(home, 'proj')],
    [home, home],
    ['~', home],
    ['~/proj/sub', join(home, 'proj', 'sub')],
    [join(home, 'alias'), join(home, 'proj')], // symlink inside home → its real path
    [join(home, 'proj', '..', 'proj'), join(home, 'proj')],
  ])('accepts %s', (input, real) => {
    expect(resolveHomeFolder(input, home)).toEqual({ ok: true, path: real });
  });

  it.each([
    ['/etc', 'Folder must be inside your home folder'],
    [outside, 'Folder must be inside your home folder'],
    [join(home, 'escape'), 'Folder must be inside your home folder'], // symlink escape
    [join(home, 'escape', '.'), 'Folder must be inside your home folder'],
    [join(home, '..'), 'Folder must be inside your home folder'],
    [`${home}-evil`, 'Folder must be inside your home folder'],
    [join(home, 'missing'), 'Folder does not exist'],
    [join(home, 'file.txt'), 'Not a folder'],
    ['proj', 'Path must be absolute'],
    ['-rf', 'Path must be absolute'],
    ['~root', 'Path must be absolute'],
  ])('rejects %s', (input, error) => {
    expect(resolveHomeFolder(input, home)).toEqual({ ok: false, error });
  });
});
