import { defineTile } from '../define';
import { Button, ButtonFace } from './Button';

export default defineTile({
  type: 'button',
  icon: 'square',
  defaultSize: { w: 1, h: 1 },
  minSize: { w: 1, h: 1 },
  newLabel: 'New',
  hasAction: true,
  Render: Button,
  Preview: ButtonFace,
});
