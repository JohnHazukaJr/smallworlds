import { Button, Menu } from '../ui/kit';

/**
 * Play's text box while it is folded away, so the scene keeps the screen: a field to open it, the
 * ideas for what to do next, and the moves that need no words.
 */
export function PlayMoves({ narrow, prompt, draft, ideas, streaming, canPass, onOpen, onIdea, onContinue, onPass, onStop }: {
  /** A phone: one row, with the rarer move behind a button. */
  narrow: boolean;
  prompt: string;
  /** Words already in the box, not sent yet. */
  draft: string;
  ideas: string[];
  streaming: boolean;
  /** There is a story for time to pass in. */
  canPass: boolean;
  onOpen: () => void;
  onIdea: (idea: string) => void;
  onContinue: () => void;
  onPass: () => void;
  onStop: () => void;
}) {
  if (streaming) {
    return (
      <div className="play-moves">
        <Button variant="quiet" onClick={onStop}>Stop</Button>
      </div>
    );
  }
  return (
    <div className="play-moves">
      {ideas.length > 0 && (
        <div role="group" aria-label="Ideas for your next move" className="play-ideas">
          {ideas.map((idea) => <Button key={idea} size="sm" onClick={() => onIdea(idea)}>{idea}</Button>)}
        </div>
      )}
      <button type="button" className="play-field" onClick={onOpen}>{draft.trim() || prompt}</button>
      <Button variant="quiet" title="Continue the story from here" onClick={onContinue}>Continue</Button>
      {canPass && (narrow
        ? <Menu label="More moves" side="above" items={[{ label: 'Let time pass', onSelect: onPass }]} />
        : <Button variant="quiet" title="Let time pass: someone here acts on what they want" onClick={onPass}>Let time pass</Button>)}
    </div>
  );
}
