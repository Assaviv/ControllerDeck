import { defineTile } from '../define';
import { Trackpad, TrackpadPreview } from './Trackpad';
import { TrackpadEditor } from './TrackpadEditor';

export default defineTile({
  type: 'trackpad',
  icon: 'mouse-pointer',
  // Room for two fingers: 2×2 at least, a bigger pad is nicer.
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultProps: { sensitivity: 1, acceleration: 1, naturalScroll: true },
  hasAction: false,
  Render: Trackpad,
  Preview: TrackpadPreview,
  Editor: TrackpadEditor,
});
