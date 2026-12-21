import { defineTile } from '../define';
import { StatusEditor } from './StatusEditor';
import { StatusPreview, StatusTile } from './StatusTile';

export default defineTile({
  type: 'status',
  icon: 'activity',
  // Two cells wide: "RAM 7.1/15.5 GB" and a song title need the room. 1×1 still works.
  defaultSize: { w: 2, h: 1 },
  minSize: { w: 1, h: 1 },
  defaultProps: { source: 'sys.cpu', format: 'text' },
  hasAction: true,
  Render: StatusTile,
  Preview: StatusPreview,
  Editor: StatusEditor,
});
