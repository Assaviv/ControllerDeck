import { defineTile } from '../define';
import { KeyboardEditor } from './KeyboardEditor';
import { KeyboardPreview, KeyboardTile } from './KeyboardTile';

export default defineTile({
  type: 'keyboard',
  icon: 'keyboard',
  // A text field and a row or two of quick keys.
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 1 },
  defaultProps: { quickKeys: true, sendEnter: false },
  hasAction: false,
  Render: KeyboardTile,
  Preview: KeyboardPreview,
  Editor: KeyboardEditor,
});
