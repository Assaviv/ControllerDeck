import { defineTile } from '../define';
import { SliderEditor } from './SliderEditor';
import { SliderPreview, SliderTile } from './SliderTile';

export default defineTile({
  type: 'slider',
  icon: 'sliders-horizontal',
  // A vertical bar: one column, two rows. Any size works (a dial likes a square).
  defaultSize: { w: 1, h: 2 },
  minSize: { w: 1, h: 1 },
  defaultProps: { target: 'volume', orientation: 'vertical', style: 'bar' },
  hasAction: false,
  Render: SliderTile,
  Preview: SliderPreview,
  Editor: SliderEditor,
});
