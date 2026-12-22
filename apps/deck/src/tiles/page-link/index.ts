import { defineTile } from '../define';
import { PageLink, PageLinkFace } from './PageLink';
import { PageLinkEditor } from './PageLinkEditor';

export default defineTile({
  type: 'page-link',
  icon: 'book-open',
  defaultSize: { w: 1, h: 1 },
  minSize: { w: 1, h: 1 },
  hasAction: false,
  Render: PageLink,
  Preview: PageLinkFace,
  Editor: PageLinkEditor,
});
