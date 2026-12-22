import { defineTile } from '../define';
import { Folder, FolderFace } from './Folder';

export default defineTile({
  type: 'folder',
  icon: 'folder',
  defaultSize: { w: 1, h: 1 },
  minSize: { w: 1, h: 1 },
  // `newTile` gives the page a fresh id.
  defaultProps: { page: { id: 'new', name: 'Folder', grid: { cols: 3, rows: 4 }, tiles: [] } },
  hasAction: false,
  Render: Folder,
  Preview: FolderFace,
});
