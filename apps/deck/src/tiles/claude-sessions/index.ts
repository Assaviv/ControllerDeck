import { defineTile } from '../define';
import { SessionsPreview, SessionsTile } from './SessionsTile';

export default defineTile({
  type: 'claude-sessions',
  icon: 'bot',
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 2, h: 1 },
  hasAction: false,
  Render: SessionsTile,
  Preview: SessionsPreview,
});
