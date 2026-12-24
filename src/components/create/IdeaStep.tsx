import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { WorldAISettings } from '../../types';
import { Button, Card, FormField, TextArea, TextInput } from '../../ui/kit';
import { AdultSwitch, PovChoice, StoryStyle } from './StoryStyle';

export interface IdeaQuestion {
  question: string;
  answer: string;
}

/** The first screen: one box for the idea, and the two choices that change everything written from it. */
export function IdeaStep({ idea, onIdea, title, onTitle, ai, onAi, questions, onQuestions, onSkipQuestions, busy, hasAI, along }: {
  idea: string;
  onIdea: (v: string) => void;
  title: string;
  onTitle: (v: string) => void;
  ai: WorldAISettings;
  onAi: (p: Partial<WorldAISettings>) => void;
  questions: IdeaQuestion[] | null;
  onQuestions: (next: IdeaQuestion[]) => void;
  onSkipQuestions: () => void;
  busy: boolean;
  hasAI: boolean;
  /** Who and what comes along from another world. */
  along?: ReactNode;
}) {
  const [more, setMore] = useState(false);
  // They appear above the button that asked for them, which on a phone is off the screen.
  const asked = useRef<HTMLDivElement>(null);
  const count = questions?.length ?? 0;
  useEffect(() => { if (count > 0) asked.current?.scrollIntoView({ block: 'center' }); }, [count]);
  return (
    <div className="flex flex-col gap-6">
      <TextArea
        reading
        rows={9}
        aria-label="What's the story?"
        value={idea}
        onChange={(e) => onIdea(e.target.value)}
        placeholder={'Say it however you like. For example:\n\nI’m 28 and just moved back to my hometown to run my dad’s hardware store. My best friend from school never left, and it turns out neither did my ex. I want it funny and a bit romantic.'}
      />

      {along}

      {questions && questions.length > 0 && (
        <div ref={asked}><Card className="flex flex-col gap-4 p-4">
          <div className="flex flex-col gap-1">
            <span className="text-base font-medium text-fg">A few quick questions</span>
            <span className="text-sm text-fg-muted">Each has a suggested answer. Keep it, change it, or clear it.</span>
          </div>
          {questions.map((q, i) => (
            <FormField key={q.question} label={q.question}>
              {({ id }) => (
                <TextInput
                  id={id}
                  value={q.answer}
                  onChange={(e) => onQuestions(questions.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)))}
                />
              )}
            </FormField>
          ))}
          <div><Button variant="quiet" size="sm" disabled={busy} onClick={onSkipQuestions}>Skip the questions</Button></div>
        </Card></div>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <AdultSwitch ai={ai} onChange={onAi} />
        <PovChoice ai={ai} onChange={onAi} />
      </div>

      <div className="flex flex-col gap-5">
        <div>
          <Button variant="quiet" size="sm" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? 'Fewer settings' : 'More settings'}
          </Button>
        </div>
        {more && (
          <>
            <FormField label="Title" help="Leave it blank and one is written for you.">
              {({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} value={title} onChange={(e) => onTitle(e.target.value)} />}
            </FormField>
            <StoryStyle ai={ai} onChange={onAi} />
          </>
        )}
      </div>

      {!hasAI && (
        <p className="m-0 text-sm text-fg-muted">
          No writing model yet, so you write this one yourself. Add a model in Settings and the AI can build it with you.
        </p>
      )}
    </div>
  );
}
