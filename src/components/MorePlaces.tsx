import { useState } from 'react';
import { draftPlaces } from '../ai/morePlaces';
import type { Location } from '../types';
import { AIAssistButton, Card, FormField, TextInput, toast } from '../ui/kit';

/** Several places in one go, a few lines each: the shops in a village, the rooms of a school. */
export function MorePlaces({ worldId, any, onAdded }: { worldId: string; /** There are places already. */ any: boolean; onAdded?: (places: Location[]) => void | Promise<void> }) {
  const [note, setNote] = useState('');
  return (
    <Card className="flex flex-col gap-3 p-4">
      <FormField label="Write several for me" help={any ? 'Say which, or leave it empty for a few more.' : 'Say which, or leave it empty and the world decides.'}>
        {({ id, describedBy }) => (
          <TextInput
            id={id} aria-describedby={describedBy} value={note} maxLength={600}
            placeholder="The village shops, a hiding place"
            onChange={(e) => setNote(e.target.value)}
          />
        )}
      </FormField>
      <AIAssistButton
        label="Write them" workingLabel="Writing them…"
        run={async (signal) => {
          const added = await draftPlaces(worldId, { note, signal });
          setNote('');
          await onAdded?.(added);
          toast(added.length === 1 ? `Added ${added[0].name}.` : `Added ${added.length} places.`);
        }}
      />
    </Card>
  );
}
