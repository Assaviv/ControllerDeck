import { useId } from 'react';
import type { PageLinkProps } from '@controllerdeck/protocol';
import { FieldShell } from '../../builder/form/ui';
import { PageField } from '../../builder/form/PageField';
import type { TileEditorProps } from '../define';

/** Inspector fields: a page, or a profile. Picking one clears the other. */
export function PageLinkEditor({ tile, onChange }: TileEditorProps) {
  const id = useId();
  const { pageId, profileId } = tile.props as PageLinkProps;
  return (
    <div className="flex flex-col gap-4">
      <FieldShell id={`${id}-page`} label="Page" hint="Switches to its profile too.">
        <PageField
          id={`${id}-page`}
          kind="page"
          value={pageId ?? ''}
          invalid={false}
          onChange={(v) => onChange({ props: v ? { pageId: v } : {} })}
        />
      </FieldShell>
      <FieldShell
        id={`${id}-profile`}
        label="Or a profile"
        hint="Shows the page this phone last had open there."
      >
        <PageField
          id={`${id}-profile`}
          kind="profile"
          value={profileId ?? ''}
          invalid={false}
          onChange={(v) => onChange({ props: v ? { profileId: v } : {} })}
        />
      </FieldShell>
    </div>
  );
}
