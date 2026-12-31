import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import {
  turnChapterOver, draftChapterCurrents, draftColdOpenNarration, SEASON_TOLD_NOTE,
  asAnswerTo, changePassage, deletePassage, rewindTo, rewritePage, seeOff, switchTurnAlt, undoStory,
  endStoryWrite,
  canRewriteFromHere,
  settlePostTurn,
  tryBeginStoryWrite, waitForPostTurn, writeTurn,
  WriteAbortedError, type PageAgain, type StoryUndo, type StreamMeta, type WriteOptions
} from '../ai/engine';
import {
  parseDeliveryTone,
  DELIVERY_TONE_GROUPS,
  type DeliveryTone
} from '../ai/deliveryTone';
import { composeOutgoingLine } from '../ai/composeLine';
import { turnedFrom } from '../checkpoints';
import { currentsOn } from '../ai/currents';
import { namesPhrase } from '../ai/offscreenLife';
import {
  groupSpeakParagraphs,
  parseInlineEmphasis,
  parseSpeakSegments,
  previewSpeakText,
  stripNarratorEmbeddedDialogue,
  type SpeakSegment
} from '../ai/dialogueFormat';
import { resolveSpeakerName } from '../ai/prompts';
import { shownTime, storyNow } from '../storyClock';
import { settleInvites } from '../storyTime';
import { StoryDateFields } from '../components/StoryDateFields';
import { WorldEditorSheet } from '../components/WorldEditorSheet';
import { db, safeWrite } from '../db';
import { useShallow } from 'zustand/react/shallow';
import { onSceneMoved, placeTree, placeWhereLine, resolveScenePlace, setScenePlace, undoSceneMove, type SceneMove } from '../places';
import {
  AVATAR_MAX, AVATAR_MIN, AVATAR_STEP,
  DEFAULT_DISPLAY, moodFromHue, shownLayout, storyAvatarHeight, useApp,
  type DialogueStyle, type MoodId, type StoryLayout
} from '../store/app';
import { draftPassagePicture, generateChapterPicture } from '../ai/image';
import { rememberedPortraitStyle, rememberPortraitStyle, type PortraitStyle } from '../ai/portrait';
import type { SceneSpeaker } from '../ai/sceneReply';
import { checkChipDetail, checkChipText } from '../mechanics';
import { freshWalk, walkTo } from '../travel';
import { metPeople } from '../whoIsWhere';
import { altPosition, editAltPatch } from '../turnAlts';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { JournalSheet } from '../components/JournalSheet';
import { WhoIsHere } from '../components/WhoIsHere';
import { SequelSheet } from '../components/SequelSheet';
import { MessagesButton } from '../components/ChatParts';
import { MessagesPhone } from '../components/MessagesPhone';
import { PhoneBanner } from '../components/PhoneBanner';
import { ensureMedium, goToInvite } from '../ai/messages';
import { phoneLives } from '../store/textDesk';
import { draftStories } from '../ai/stories';
import { PlanBar } from '../components/PlanBar';
import { PlayMoves } from '../components/PlayMoves';
import { undoRedraft, type RedraftUndo } from '../ai/redraft';
import { scenePiecesOf, validBeats } from '../ai/beatProtocol';
import { hasWritingModel } from '../ai/models';
import { makeCloseUp, wantsCloseUp } from '../store/closeUps';
import { useSettings } from '../store/settings';
import type {
  ChapterIllustration, Character, CheckResult, Episode, EpisodeGuest,
  Location, SentBy, Turn, TurnLength,
  WorldLook, WorldOrnament
} from '../types';
import { AppError, classifyError, formatUserError, logAppError } from '../errors';
import {
  Chip, ErrorNote, Mono, Sheet, Spinner,
  bookStageOpen, composerBeside, phoneChrome, sheetsFromBottom, shortStoryChrome, tuckSceneHudOnScroll, useViewport
} from '../ui/bits';
import { BookStage, type BookPiece } from '../ui/BookStage';
import { ChapterFigure } from '../ui/ChapterFigure';
import { placeChapterPictures } from '../ui/chapterPictures';
import { writingLineText } from '../ui/bookPage';
import { Face } from '../ui/Face';
import { attributionRun, isDialogueBlock, lastSpokenBy } from '../ui/attribution';
import { abortWriteNotice, NOTICE_ADD_MODEL, noticeNavAction } from '../ui/writeNotices';
import { avatarStyle, speakerInk, MOODS, ACCENT_RGBA } from '../ui/theme';
import { Button, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, choiceDialog, confirmDialog, IconButton, JournalIcon, LoadingView, Menu, noteDialog, PlaceIcon, cx, toast, type MenuItem } from '../ui/kit';
import { withoutLine } from '../turnLines';
import { lookOf, Ornament, ThemeScope } from '../ui/worldLook';
import {
  characterPortraits, evaluateWorldWriteReady, formatStoryDateBrief, formatStoryDateLong,
  buildEpisodePlotTargets, latestEndedEpisode, nextEpisode, worldCalendar
} from '../worldOps';
import { expressionFor, expressionFromMood, expressionPicture, expressionsKey } from '../expressions';
import { latestReplyStart } from '../ui/presence';
import { configuredImageModel } from '../ai/models';
import { arrivals, autoPictureCount, momentCap, momentPassage, momentPictureDue } from '../momentPictures';
import { resolveScrollBackdrop } from '../ui/scrollBackdrop';
import { PlayBroken, PlayUnfetched } from '../ui/PlayNotice';
import type { PlayStory } from '../ui/PlayRoom';
import { loadPlay } from '../ui/playCode';
import { SentContext, SentWords, WithSent, type SentInLine } from '../ui/SentWords';
import { mediumOf } from '../messaging';
import { StageView, type StageLine, type StagePerson, type StageProps } from '../ui/StageView';

/** After this long without Play's code the Stage takes over, rather than a wait without an end. */
const PLAY_FETCH_MS = 20_000;

/** Play, or why it can't be shown. */
const PlayView = lazy(() => Promise.race([
  loadPlay(),
  new Promise<never>((_, reject) => { window.setTimeout(() => reject(new Error('Play’s code timed out')), PLAY_FETCH_MS); })
]).catch((e: unknown) => {
  logAppError(e, 'play download');
  return { default: PlayUnfetched };
}));

// ---------- prose rendering ----------

/** The open world's look, for the parts of the page that draw with it (drop cap, ornaments). */
const WorldLookContext = createContext<WorldLook | null>(null);

interface ProseBlock {
  text: string;
  speaker?: string;
  /** The cast member speaking, when it is one. */
  speakerId?: string;
  hue?: number;
  portrait?: string | null;
  /** Their living avatar; when set, `portrait` is their main photo (its first frame). */
  clipId?: string | null;
  kind: 'narration' | 'dialogue' | 'direction' | 'action' | 'speak' | 'sent';
  /** For kind === 'sent': how it came, and whose chat it is in. */
  via?: SentBy;
  chatId?: string;
  /** A line of the player's that sends a message: the words around it. */
  sent?: SentInLine;
  /** For kind === 'speak': parsed *action* / "speech" segments */
  segments?: SpeakSegment[];
  /** Player delivery tag from leading [tone] on the turn */
  deliveryTone?: DeliveryTone | null;
  /** Hidden check settled for this player move */
  check?: CheckResult;
}

function guestHue(guestId: string): number {
  let h = 0;
  for (let i = 0; i < guestId.length; i++) h = (h + guestId.charCodeAt(i) * 17) % 360;
  return h;
}

function SceneCastStrip({
  cast, guests, empty, onOpen
}: {
  cast: Character[];
  guests: EpisodeGuest[];
  empty: boolean;
  onOpen: () => void;
}) {
  const names = [
    ...cast.map((c) => c.name || 'unnamed'),
    ...guests.map((g) => g.name)
  ];
  const size = empty ? 44 : 32;
  const overlap = empty ? -12 : -10;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="serif"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: empty ? 10 : 7,
        marginTop: empty ? 14 : 8,
        padding: 0,
        border: 0,
        background: 'transparent',
        cursor: 'pointer',
        textAlign: 'left',
        width: '100%'
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center' }}>
        {cast.map((c, i) => (
          <div key={c.id} style={{ marginLeft: i === 0 ? 0 : overlap, zIndex: i + 1 }}>
            <Face hue={c.hue} size={size} portrait={characterPortraits(c)[0]} clipId={c.avatarClipId} name={c.name} />
          </div>
        ))}
        {guests.map((g, i) => (
          <div key={g.id} style={{ marginLeft: cast.length + i === 0 ? 0 : overlap, zIndex: cast.length + i + 1 }}>
            <Face hue={guestHue(g.id)} size={size} name={g.name} />
          </div>
        ))}
      </div>
      <div style={{
        fontSize: empty ? 'var(--text-sm)' : 'var(--text-xs)',
        fontStyle: 'italic',
        lineHeight: 1.4,
        color: 'var(--ink-muted)'
      }}>
        {names.join(' · ')}
      </div>
    </button>
  );
}

function speakersOnPage(characters: Character[], guests: EpisodeGuest[]): SceneSpeaker[] {
  return [
    ...characters.flatMap((c) => {
      const name = c.name.trim();
      if (!name || c.isPlayer) return [];
      const aliases = (c.aliases ?? []).map((alias) => alias.trim()).filter(Boolean);
      return [{
        id: c.id,
        name,
        kind: 'cast' as const,
        ...(aliases.length > 0 ? { aliases } : {}),
        ...(c.role?.trim() ? { role: c.role } : {})
      }];
    }),
    ...guests.flatMap((g) => {
      const name = g.name.trim();
      if (!name) return [];
      return [{ id: g.id, name, kind: 'guest' as const }];
    })
  ];
}

/** What picks a face beside a line: whether this is the latest reply. */
interface FaceContext { latest: boolean }

/** Their main photo, or the face their line reads as when they have one made. */
function lineAvatar(who: Character, text: string, face?: FaceContext): string | null {
  const base = characterPortraits(who)[0] ?? null;
  if (!face || !who.expressions) return base;
  const key = expressionFor(text, { mood: who.state?.emotion, latest: face.latest });
  return expressionPicture(who, key) ?? base;
}

/** The line's face. A living avatar always wins over mood faces, which are optional. */
function lineFace(who: Character | undefined, text: string, face?: FaceContext): { portrait: string | null; clipId?: string } {
  if (!who) return { portrait: null };
  const main = characterPortraits(who)[0] ?? null;
  if (main && who.avatarClipId) return { portrait: main, clipId: who.avatarClipId };
  return { portrait: lineAvatar(who, text, face) };
}

/** A line of the player's, with the message it sends shown as one between the words around it. */
function withSent(turn: Turn, block: ProseBlock): ProseBlock[] {
  const sent = turn.texted;
  const at = sent ? block.text.indexOf(sent.text) : -1;
  if (!sent || at < 0) return [block];
  let before = block.text.slice(0, at).replace(/[\s“"]+$/, '');
  let after = block.text.slice(at + sent.text.length).replace(/^[”"]?[\s,;]*/, '');
  // The message was inside a gesture: each half closes its own.
  if ((before.match(/\*/g)?.length ?? 0) % 2) [before, after] = [`${before}*`, `*${after}`];
  return [{ ...block, sent: { ...sent, before, after: /[\p{L}\p{N}]/u.test(after) ? after : '' } }];
}

function parseTurn(turn: Turn, characters: Character[], guests: EpisodeGuest[] = [], face?: FaceContext): ProseBlock[] {
  if (turn.role === 'user' && turn.asCharacterId) {
    const who = characters.find((c) => c.id === turn.asCharacterId);
    const { tone, body } = parseDeliveryTone(turn.text);
    const spoken = /["“”*]/.test(body);
    return [{
      text: body,
      speaker: who?.name ?? 'they',
      hue: who?.hue ?? 200,
      ...(who ? { speakerId: who.id } : {}),
      ...lineFace(who, body, face),
      kind: spoken ? 'speak' : 'action',
      ...(spoken ? { segments: parseSpeakSegments(body) } : {}),
      deliveryTone: tone
    }];
  }
  if (turn.role === 'user') {
    const player = characters.find((c) => c.isPlayer);
    if (turn.mode === 'speak' || turn.mode === 'play') {
      const { tone, body } = parseDeliveryTone(turn.text);
      return withSent(turn, {
        text: body,
        speaker: player?.name ?? 'you',
        hue: player?.hue ?? 60,
        ...(player ? { speakerId: player.id } : {}),
        portrait: player ? lineAvatar(player, body, face) : null,
        kind: 'speak',
        segments: parseSpeakSegments(body),
        deliveryTone: tone,
        ...(turn.check ? { check: turn.check } : {})
      });
    }
    if (turn.mode === 'act') {
      const { tone, body } = parseDeliveryTone(turn.text);
      return withSent(turn, {
        text: body,
        speaker: player?.name ?? 'you',
        hue: player?.hue ?? 60,
        ...(player ? { speakerId: player.id } : {}),
        portrait: player ? lineAvatar(player, body, face) : null,
        kind: 'action',
        deliveryTone: tone,
        ...(turn.check ? { check: turn.check } : {})
      });
    }
    return [{ text: turn.text, kind: 'direction' }];
  }
  if (turn.role === 'character') {
    // A walk-on made one of the cast keeps their id, so their old lines are the cast member's too.
    const id = turn.characterId ?? turn.guestId;
    const who = id ? characters.find((c) => c.id === id) : undefined;
    const guest = turn.guestId
      ? guests.find((g) => g.id === turn.guestId)
      : undefined;
    return [{
      text: turn.text,
      speaker: who?.name ?? guest?.name ?? resolveSpeakerName(turn, characters, guests),
      hue: who?.hue ?? (turn.guestId ? guestHue(turn.guestId) : 200),
      ...(who ? { speakerId: who.id } : {}),
      ...lineFace(who, turn.text, face),
      kind: 'speak',
      segments: parseSpeakSegments(turn.text)
    }];
  }
  const speakers = speakersOnPage(characters, guests);
  const speakerLabels = speakers.flatMap((speaker) => [speaker.name, ...(speaker.aliases ?? [])]);
  const pieces = speakers.length > 0 || validBeats(turn) ? scenePiecesOf(turn, speakers) : [];
  const spokenQuotes = new Set(
    pieces
      .filter((piece) => piece.role === 'character')
      .flatMap((piece) => [...piece.text.matchAll(/[“"]([^“”"]+)[”"]/g)].map((m) => m[1].trim()))
  );
  /** Drop a `Name: "..."` echo only when that line already shows in a speech block. Never lose words. */
  const stripNarration = (text: string) => {
    const stripped = speakers.length > 0
      ? stripNarratorEmbeddedDialogue(text, speakerLabels)
      : stripNarratorEmbeddedDialogue(text);
    if (!stripped || stripped === text.trim()) return text;
    const kept = new Set([...stripped.matchAll(/[“"]([^“”"]+)[”"]/g)].map((m) => m[1].trim()));
    const removed = [...text.matchAll(/[“"]([^“”"]+)[”"]/g)].map((m) => m[1].trim()).filter((q) => !kept.has(q));
    return removed.every((q) => spokenQuotes.has(q)) ? stripped : text;
  };
  if (!pieces.some((piece) => piece.role === 'character' && (piece.speakerId || piece.via))) {
    return [{ text: turn.text, kind: 'narration' }];
  }
  const blocks: ProseBlock[] = [];
  for (const piece of pieces) {
    const text = piece.text.trim();
    if (!text) continue;
    if (piece.role === 'character' && (piece.speakerId || piece.via)) {
      const who = characters.find((c) => c.id === piece.speakerId);
      const guest = who ? undefined : guests.find((g) => g.id === piece.speakerId);
      const speaker = who?.name ?? guest?.name ?? piece.name ?? 'Someone';
      blocks.push({
        text,
        speaker,
        hue: who?.hue ?? guestHue(piece.speakerId ?? speaker),
        ...(who ? { speakerId: who.id } : {}),
        ...lineFace(who, text, face),
        ...(piece.via ? { kind: 'sent', via: piece.via, ...(who ? { chatId: who.id } : {}) } : { kind: 'speak', segments: parseSpeakSegments(text) })
      });
      continue;
    }
    const narration = stripNarration(text);
    if (!narration.trim()) continue;
    blocks.push({ text: narration, kind: 'narration' });
  }
  return blocks.length > 0 ? blocks : [{ text: turn.text, kind: 'narration' }];
}

function EmphasizedText({ text }: { text: string }) {
  return (
    <>
      {parseInlineEmphasis(text).map((run, i) =>
        run.strong ? (
          <strong key={i} style={{ fontWeight: 700 }}>{run.text}</strong>
        ) : (
          <span key={i}>{run.text}</span>
        )
      )}
    </>
  );
}

function SpeakParagraph({
  segments, accent, prose, fontPx, last, lead, caret, novel
}: {
  segments: SpeakSegment[];
  accent: string;
  prose: string;
  fontPx: number;
  last: boolean;
  /** inline speaker attribution, prose layout only */
  lead?: ReactNode;
  caret?: boolean;
  /** novel page: gestures stay in the same ink as the sentence */
  novel?: boolean;
}) {
  return (
    <p
      className="serif"
      style={{
        fontSize: fontPx,
        lineHeight: 1.82,
        margin: 0,
        marginBottom: last ? 0 : 10,
        textWrap: 'pretty'
      }}
    >
      {lead}
      <span data-book-copy>
      {segments.map((seg, i) => {
        if (seg.kind === 'action') {
          return (
            <span
              key={i}
              style={novel ? {
                fontStyle: 'italic',
                fontWeight: 400,
                color: prose,
                marginRight: 6
              } : {
                fontWeight: 600,
                fontStyle: 'normal',
                color: accent,
                marginRight: 6
              }}
            >
              {seg.text}
            </span>
          );
        }
        if (seg.kind === 'speech') {
          return (
            <span key={i} style={{ fontStyle: 'italic', color: prose }}>
              “<EmphasizedText text={seg.text} />”
              {i < segments.length - 1 ? ' ' : ''}
            </span>
          );
        }
        return (
          <span key={i} style={{ color: 'var(--ink-muted)', fontStyle: 'normal' }}>
            {seg.text}{' '}
          </span>
        );
      })}
      </span>
      {last && caret && <span className="prose-caret" aria-hidden />}
    </p>
  );
}

function SpeakBody({
  segments, accent, prose, fontPx, lead, caret, novel
}: {
  segments: SpeakSegment[];
  accent: string;
  prose: string;
  fontPx: number;
  lead?: ReactNode;
  caret?: boolean;
  novel?: boolean;
}) {
  const paras = groupSpeakParagraphs(segments);
  return (
    <div>
      {paras.map((para, pi) => (
        <SpeakParagraph
          key={pi}
          segments={para}
          accent={accent}
          prose={prose}
          fontPx={fontPx}
          last={pi === paras.length - 1}
          lead={pi === 0 ? lead : undefined}
          caret={caret}
          novel={novel}
        />
      ))}
    </div>
  );
}

/** Inline attribution for prose layout — the speaker's own hue does the identifying. */
function SpeakerLead({ b }: { b: ProseBlock }) {
  const ink = b.hue !== undefined ? speakerInk(b.hue) : 'var(--ink-heading)';
  return (
    <span style={{
      color: ink,
      fontWeight: 600,
      fontVariant: 'small-caps',
      letterSpacing: '0.01em',
      marginRight: 8
    }}>
      {b.speaker}
      {b.deliveryTone && (
        <span style={{
          fontVariant: 'normal',
          fontWeight: 400,
          fontStyle: 'italic',
          letterSpacing: 0,
          opacity: 0.62
        }}>
          {`, ${b.deliveryTone}`}
        </span>
      )}
      {' '}
    </span>
  );
}

function OpeningNarration({
  text, prose, fontPx, caret
}: {
  text: string;
  prose: string;
  fontPx: number;
  caret?: boolean;
}) {
  const t = text.trimStart();
  const look = useContext(WorldLookContext);
  const drop = /^[\p{L}]/u.test(t.charAt(0)) && look && look.dropCap !== 'none';
  return (
    <p
      className={cx('serif world-read', drop && `world-dropcap-${look!.dropCap}`)}
      data-book-copy
      style={{
        fontSize: fontPx,
        lineHeight: 1.82,
        margin: 0,
        color: prose,
        textWrap: 'pretty'
      }}
    >
      <EmphasizedText text={t} />
      {caret && <span className="prose-caret" aria-hidden />}
    </p>
  );
}

/** The settled outcome of a risky move, under the player's line. */
function CheckChip({ check, fromPlayer }: { check: CheckResult; fromPlayer?: boolean }) {
  const tone = check.tier === 'fail' ? 'var(--ink-muted)' : 'var(--ink-heading)';
  return (
    <div
      className="check-chip"
      title={checkChipDetail(check)}
      aria-label={`Check: ${checkChipDetail(check)}`}
      style={{
        display: 'flex',
        justifyContent: fromPlayer ? 'flex-end' : 'flex-start',
        margin: '2px 0 16px'
      }}
    >
      <span style={{
        fontFamily: 'var(--font-ui)',
        fontSize: 'var(--text-xs)',
        letterSpacing: '0.01em',
        color: tone,
        border: '1px solid var(--rule)',
        borderRadius: 999,
        padding: '3px 9px',
        opacity: check.tier === 'fail' ? 0.85 : 1
      }}>
        {checkChipText(check)}
      </span>
    </div>
  );
}

type ProseBlockProps = Parameters<typeof ProseBlockBody>[0];

function ProseBlockView(props: ProseBlockProps) {
  if (!props.b.check) return <ProseBlockBody {...props} />;
  return (
    <>
      <ProseBlockBody {...props} />
      <CheckChip check={props.b.check} fromPlayer={props.fromPlayer} />
    </>
  );
}

function ProseBlockBody({
  b, accent, prose, fontPx, avatarPx, dialogueStyle, continues, opening, caret, fromPlayer
}: {
  b: ProseBlock;
  accent: string;
  prose: string;
  fontPx: number;
  avatarPx: number;
  dialogueStyle: DialogueStyle;
  /** previous block was the same speaker — drop the repeat attribution */
  continues?: boolean;
  /** first narration of the episode — drop-cap the opening letter */
  opening?: boolean;
  /** live stream caret at the end of this block */
  caret?: boolean;
  fromPlayer?: boolean;
}) {
  if (b.kind === 'sent') {
    return (
      <div className={cx('prose-block speak-row sent-row', continues && 'continues')}>
        {continues ? <span className="sent-gap" aria-hidden /> : <Face hue={b.hue ?? 200} size={avatarPx} portrait={b.portrait} clipId={b.clipId} name={b.speaker} glow />}
        <div className="speak-copy">
          {!continues && <div className="sent-from"><SpeakerLead b={b} />{b.via}</div>}
          <SentWords text={b.text} via={b.via} personId={b.chatId} caret={caret} />
        </div>
      </div>
    );
  }
  const isDialog = isDialogueBlock(b);
  const caretMark = caret ? <span className="prose-caret" aria-hidden /> : null;
  const faceHue = b.hue ?? 200;
  const face = isDialog ? (
    <Face
      hue={faceHue}
      size={continues ? Math.max(32, Math.round(avatarPx * 0.82)) : avatarPx}
      portrait={b.portrait}
      clipId={b.clipId}
      name={b.speaker}
      glow={!continues}
    />
  ) : null;

  if (dialogueStyle === 'prose') {
    const kindClass =
      b.kind === 'direction' ? 'steer'
      : isDialog ? `speak${fromPlayer ? ' player' : ''}${continues ? ' continues' : ''}`
      : '';
    const lead = b.speaker && !continues && (isDialog || (b.kind === 'action' && b.deliveryTone))
      ? <SpeakerLead b={b} />
      : undefined;

    if (b.kind === 'direction') {
      return (
        <div className={`prose-block ${kindClass}`}>
          <div className="label" style={{ fontSize: 'var(--text-xs)', marginBottom: 4 }}>Direction</div>
          <p
            className="serif"
            data-book-copy
            style={{
              fontSize: Math.max(14, fontPx - 2),
              lineHeight: 1.7,
              margin: 0,
              fontStyle: 'italic',
              color: 'var(--ink-muted)',
              textWrap: 'pretty'
            }}
          >
            {b.text}
            {caretMark}
          </p>
        </div>
      );
    }

    if (opening && b.kind === 'narration') {
      return (
        <div className="prose-block">
          <OpeningNarration text={b.text} prose={prose} fontPx={fontPx} caret={caret} />
        </div>
      );
    }

    const words = (text: string, first?: ReactNode, segments?: SpeakSegment[]) => (segments ? (
      <SpeakBody segments={segments} accent={accent} prose={prose} fontPx={fontPx} lead={first} caret={caret} novel />
    ) : (
      <p className="serif" style={{
        fontSize: fontPx,
        lineHeight: 1.82,
        margin: 0,
        color: prose,
        fontStyle: b.kind === 'dialogue' || b.kind === 'action' ? 'italic' : 'normal',
        textWrap: 'pretty'
      }}>
        {first}
        <span data-book-copy><EmphasizedText text={text} /></span>
        {caretMark}
      </p>
    ));
    const copy = b.sent ? <WithSent sent={b.sent} words={(text, i) => words(text, i ? undefined : lead, b.segments && parseSpeakSegments(text))} />
      : words(b.text, lead, b.kind === 'speak' ? b.segments : undefined);

    if (isDialog && face) {
      return (
        <div className={`prose-block ${kindClass} speak-row`.trim()}>
          {face}
          <div className="speak-copy">{copy}</div>
        </div>
      );
    }

    return (
      <div className={`prose-block ${kindClass}`.trim()}>
        {copy}
      </div>
    );
  }

  const labelled = (text: string, segments?: SpeakSegment[]) => (segments ? (
    <SpeakBody segments={segments} accent={accent} prose={prose} fontPx={fontPx} />
  ) : (
    <p className="serif" style={{
      fontSize: fontPx, lineHeight: 1.78, margin: 0, color: prose,
      fontStyle: b.kind === 'dialogue' ? 'italic' : 'normal', textWrap: 'pretty'
    }}>
      <EmphasizedText text={text} />
    </p>
  ));
  return (
    <div
      className={isDialog ? `speak-row${fromPlayer ? ' player' : ''}${continues ? ' continues' : ''}` : undefined}
      style={{
        display: 'flex',
        gap: 14,
        alignItems: 'flex-start',
        marginBottom: isDialog ? 24 : 22,
        flexDirection: isDialog && fromPlayer ? 'row-reverse' : 'row'
      }}
    >
      {face}
      <div style={{
        flex: 1, minWidth: 0,
        ...(isDialog ? { borderLeft: fromPlayer ? 0 : `1px solid color-mix(in oklab, ${accent} 35%, transparent)`, borderRight: fromPlayer ? `1px solid color-mix(in oklab, ${accent} 35%, transparent)` : 0, paddingLeft: fromPlayer ? 0 : 14, paddingRight: fromPlayer ? 14 : 0 } : {})
      }}>
        {isDialog && b.speaker && (
          <div style={{
            fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', letterSpacing: '0.01em', color: accent, marginBottom: 6,
            display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
            justifyContent: fromPlayer ? 'flex-end' : 'flex-start'
          }}>
            <span>{b.speaker}{b.kind === 'action' ? ' · acts' : ''}</span>
            {b.deliveryTone && (
              <span style={{
                letterSpacing: '0.01em', fontSize: 'var(--text-xs)', fontWeight: 500,
                color: 'var(--ink-muted)',
                border: '1px solid var(--rule)',
                borderRadius: 6, padding: '2px 7px'
              }}>
                {b.deliveryTone}
              </span>
            )}
          </div>
        )}
        {b.kind === 'direction' ? (
          <p style={{
            fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', lineHeight: 1.7, margin: 0,
            color: 'var(--ink-muted)', borderLeft: '1px solid var(--rule)', paddingLeft: 12
          }}>
            you direct: {b.text}
          </p>
        ) : b.sent ? <WithSent sent={b.sent} words={(text) => labelled(text, b.segments && parseSpeakSegments(text))} />
          : labelled(b.text, b.kind === 'speak' ? b.segments : undefined)}
      </div>
    </div>
  );
}

// ---------- main screen ----------

type StreamSink = (text: string, meta: StreamMeta) => void;

type SpeakTarget =
  | { kind: 'cast'; id: string }
  | { kind: 'guest'; id: string }
  | { kind: 'player' };

type LineAddress = { toCharacterId?: string; toGuestId?: string; toPlayer?: boolean };

/** The person this line is aimed at, or nothing when the choice no longer fits the room. */
function lineAddress(opts: {
  direct: boolean;
  asCharacterId: string | null;
  target: SpeakTarget | null;
  characters: Character[];
  castIds: string[];
  guests: EpisodeGuest[];
  activeGuestIds?: string[];
}): LineAddress | undefined {
  const target = opts.target;
  if (opts.direct || !target) return undefined;
  if (opts.asCharacterId) {
    if (target.kind !== 'player') return undefined;
    const player = opts.characters.find((c) => c.isPlayer);
    return player ? { toCharacterId: player.id, toPlayer: true } : { toPlayer: true };
  }
  if (target.kind === 'cast') {
    const id = target.id;
    const npc = opts.characters.find((c) => c.id === id && opts.castIds.includes(c.id) && !c.isPlayer);
    return npc ? { toCharacterId: npc.id } : undefined;
  }
  if (target.kind === 'guest') {
    const id = target.id;
    const active = opts.activeGuestIds == null
      ? opts.guests
      : opts.guests.filter((g) => opts.activeGuestIds?.includes(g.id));
    return active.some((g) => g.id === id) ? { toGuestId: id } : undefined;
  }
  return undefined;
}

/** Identity for parsed blocks. Speaker name, hue, and portrait change the markup. */
function castParseKey(characters: Character[], guests: EpisodeGuest[]): string {
  const cast = characters.map((c) =>
    `${c.id}\t${c.isPlayer ? 1 : 0}\t${c.name}\t${c.role ?? ''}\t${(c.aliases ?? []).join('|')}\t${c.hue}\t${c.portrait ?? ''}\t${(c.portraits ?? []).length}\t${expressionsKey(c)}\t${c.age}\t${c.avatarClipId ?? ''}`
  ).join('\n');
  const guest = guests.map((g) => `${g.id}\t${g.name}`).join('\n');
  return `${cast}\n--\n${guest}`;
}

/**
 * The live line. Token updates stay here so the mounted chapter does not
 * re-render on every chunk, and the scroll moves once per frame.
 */
function WritingLine({ text, fontPx }: { text: string; fontPx: number }) {
  return (
    <p
      className="serif writing-line"
      role="status"
      data-writing-line
      style={{ fontSize: fontPx, lineHeight: 1.82 }}
    >
      {text}
      <span className="prose-caret" aria-hidden />
    </p>
  );
}

function sceneStreamBlocks(
  partial: string,
  meta: StreamMeta,
  characters: Character[],
  guests: EpisodeGuest[],
  episodeId: string,
  worldId: string
): ProseBlock[] {
  return parseTurn({
    id: 'partial',
    episodeId,
    worldId,
    role: meta.role,
    mode: null,
    characterId: meta.characterId,
    guestId: meta.guestId,
    text: meta.role === 'character' ? previewSpeakText(partial) : partial,
    ...(meta.role === 'narrator' && meta.beats ? { beats: meta.beats } : {}),
    createdAt: 0
  }, characters, guests);
}

function StreamTail({
  sinkRef, active, scrollRef, followRef, pinRef, onHasText, characters, guests, episodeId, worldId,
  accent, prose, fontPx, avatarPx, dialogueStyle, opening
}: {
  sinkRef: RefObject<StreamSink>;
  active: boolean;
  scrollRef: RefObject<HTMLElement | null>;
  /** When false, a reader who moved up the page stays there. */
  followRef?: RefObject<boolean>;
  /** Shared with the page's scroll listener so a programmatic pin is not a user scroll. */
  pinRef?: RefObject<number>;
  onHasText: (hasText: boolean) => void;
  characters: Character[];
  guests: EpisodeGuest[];
  episodeId: string;
  worldId: string;
  accent: string;
  prose: string;
  fontPx: number;
  avatarPx: number;
  dialogueStyle: DialogueStyle;
  opening: boolean;
}) {
  const [partial, setPartial] = useState('');
  const [meta, setMeta] = useState<StreamMeta>({ role: 'narrator' });
  const pending = useRef<{ text: string; meta: StreamMeta } | null>(null);
  const frame = useRef(0);
  const hasText = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    sinkRef.current = (text, nextMeta) => {
      pending.current = { text, meta: nextMeta };
      if (frame.current) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        const next = pending.current;
        pending.current = null;
        if (!next || !activeRef.current) return;
        setPartial(next.text);
        setMeta(next.meta);
        const filled = next.text.length > 0;
        if (filled !== hasText.current) {
          hasText.current = filled;
          onHasText(filled);
        }
        const el = scrollRef.current;
        if (el && followRef?.current !== false) {
          if (pinRef) pinRef.current += 1;
          el.scrollTop = el.scrollHeight;
          if (pinRef) {
            requestAnimationFrame(() => {
              pinRef.current = Math.max(0, pinRef.current - 1);
              if (pinRef.current === 0 && followRef) {
                const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
                followRef.current = gap < 48;
              }
            });
          }
        }
      });
    };
    return () => {
      sinkRef.current = () => {};
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [sinkRef, scrollRef, followRef, pinRef, onHasText]);

  useEffect(() => {
    if (active) return;
    if (frame.current) {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    }
    pending.current = null;
    setPartial('');
    if (hasText.current) {
      hasText.current = false;
      onHasText(false);
    }
  }, [active, onHasText]);

  if (!active || !partial) return null;
  const blocks = sceneStreamBlocks(partial, meta, characters, guests, episodeId, worldId);
  const continued = attributionRun(blocks, null);
  return (
    <>
      {blocks.map((b, i, arr) => (
        <ProseBlockView
          key={`p${i}`}
          b={b}
          accent={accent}
          prose={prose}
          fontPx={fontPx}
          avatarPx={avatarPx}
          dialogueStyle={dialogueStyle}
          continues={continued[i]}
          opening={opening && i === 0}
          fromPlayer={meta.role === 'user'}
          caret={i === arr.length - 1}
        />
      ))}
    </>
  );
}

function StoryDateButton({
  date, onEdit, opening
}: {
  date: string;
  onEdit: () => void;
  opening?: boolean;
}) {
  if (!date) return null;
  return (
    <button
      type="button"
      className="serif"
      onClick={onEdit}
      title="Edit the story date"
      style={opening
        ? {
          marginTop: 10, fontSize: 'var(--text-base)', lineHeight: 1.55, fontStyle: 'italic',
          color: 'var(--ink-muted)', border: 0, background: 'transparent',
          padding: 0, cursor: 'pointer', textAlign: 'left'
        }
        : {
          border: 0, background: 'transparent', padding: 0, cursor: 'pointer',
          color: 'inherit', font: 'inherit', letterSpacing: 'inherit', textTransform: 'inherit'
        }}
    >
      {date}
    </button>
  );
}

const WRITE_BUSY_NOTE = 'The last reply is still finishing its notes — try again in a moment.';

export function Story() {
  const { band, width, height, keyboardOffset, keyboardOpen } = useViewport();
  const book = bookStageOpen(band, keyboardOpen, height);
  const phone = phoneChrome(band);
  /** Phone width (and a Fold's cover screen): the composer stacks instead of squeezing. */
  const compactComposer = band === 'compact';
  /** Phone width or a short screen (an open Fold on its side): rows of chips keep to one line and scroll sideways. */
  const shortRows = shortStoryChrome(band, height);
  const sheetBottom = sheetsFromBottom(band);
  const narrow = phone;
  const { currentWorldId, layout, setLayout, mood, setMood, go, display, goLocations: openLocations, goCast: openCast, closeWorld } = useApp(useShallow((s) => ({
    currentWorldId: s.currentWorldId, layout: s.layout, setLayout: s.setLayout, mood: s.mood, setMood: s.setMood,
    go: s.go, display: s.display, goLocations: s.goLocations, goCast: s.goCast, closeWorld: s.closeWorld
  })));
  useSettings((s) => s.proseModel);
  const M = MOODS[mood];
  const playOn = useSettings((s) => s.playBeta === true);
  const shown = shownLayout(layout, playOn);
  const readMode = shown === 'read';
  const stageMode = shown === 'stage';
  const playMode = shown === 'play';
  /** Counts up to start Play over after an error. */
  const [playTry, setPlayTry] = useState(0);
  /** The people stand in the place, and the reply is read a line at a time. */
  const figureMode = stageMode || playMode;
  // On a phone the portrait gives way to the text: at most 48px, so a line keeps its measure.
  const avatarPx = band === 'compact' ? Math.min(48, storyAvatarHeight(display.avatarSize)) : storyAvatarHeight(display.avatarSize);
  const fontPx = readMode ? display.textSize + 1 : display.textSize;

  const world = useLiveQuery(
    async () => {
      if (!currentWorldId) return null;
      return (await db.worlds.get(currentWorldId)) ?? null;
    },
    [currentWorldId]
  );
  const hasAI = hasWritingModel(world);
  const season = useLiveQuery(
    async () => {
      if (!world) return undefined;
      if (!world.activeSeasonId) return null;
      return (await db.seasons.get(world.activeSeasonId)) ?? null;
    },
    [world?.id, world?.activeSeasonId]
  );
  const seasonEpisodes = useLiveQuery(
    async () => {
      if (season === undefined) return undefined;
      if (season === null) return [] as Episode[];
      return db.episodes.where('seasonId').equals(season.id).toArray();
    },
    [season === null ? 'none' : season?.id]
  );
  /** Earlier seasons' chapters, oldest first: read-only, ahead of this season's on the page. */
  const pastSeasons = useLiveQuery(
    async () => {
      if (!world || !season) return [] as Array<{ number: number; episodes: Episode[] }>;
      const earlier = (await db.seasons.where('worldId').equals(world.id).toArray())
        .filter((s) => s.id !== season.id && s.number < season.number)
        .sort((a, b) => a.number - b.number);
      return Promise.all(earlier.map(async (s) => ({
        number: s.number,
        episodes: (await db.episodes.where('seasonId').equals(s.id).toArray()).sort((a, b) => a.number - b.number)
      })));
    },
    [world?.id, season?.id, season?.number]
  );
  /** While a season turns over, both lists hold the old season for a moment. Its chapters count once. */
  const pastEpisodes = useMemo(() => {
    const thisSeason = new Set((seasonEpisodes ?? []).map((e) => e.id));
    return (pastSeasons ?? []).flatMap((s) => s.episodes).filter((e) => !thisSeason.has(e.id));
  }, [pastSeasons, seasonEpisodes]);
  /** "Season two · " on chapter headings, once a world has more than one season. */
  const seasonNumberOf = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of pastSeasons ?? []) for (const e of s.episodes) map.set(e.seasonId, s.number);
    return map;
  }, [pastSeasons]);
  const seasonPrefix = (chapter: Episode): string => {
    if (!season || seasonNumberOf.size === 0) return '';
    return `Season ${numberWord(seasonNumberOf.get(chapter.seasonId) ?? season.number)} · `;
  };
  const episode = seasonEpisodes?.find((e) => e.status === 'active');
  const lastEndedEpisode = seasonEpisodes ? latestEndedEpisode(seasonEpisodes) : undefined;
  const goLocations = () => openLocations(episode?.locationId ?? null);
  const [hereOpen, setHereOpen] = useState(false);
  const bookKey = seasonEpisodes
    ? [...pastEpisodes, ...seasonEpisodes].map((e) => `${e.id}:${e.number}:${e.title}:${e.status}`).join('|')
    : '';
  const bookTurnsLive = useLiveQuery(
    async () => {
      if (!seasonEpisodes || seasonEpisodes.length === 0) return [] as Array<{ episode: Episode; turn: Turn }>;
      const ordered = [...pastEpisodes, ...[...seasonEpisodes].sort((a, b) => a.number - b.number)];
      const chunks = await Promise.all(ordered.map(async (ep) => {
        const rows = await db.turns.where('episodeId').equals(ep.id).sortBy('createdAt');
        return rows.map((turn) => ({ episode: ep, turn }));
      }));
      return chunks.flat();
    },
    [bookKey]
  );
  const pageRows = useRef(bookTurnsLive);
  pageRows.current = bookTurnsLive;
  /** The season whose page also holds the ones before it. A new season opens on a clean page, like a new volume. */
  const [olderFor, setOlderFor] = useState<string | null>(null);
  const olderShown = !!season && olderFor === season.id;
  /** The passage being written again. Until it is there, the lines it takes the place of are out of sight. */
  const [rewriting, setRewriting] = useState<{ id: string; hides: ReadonlySet<string> } | null>(null);
  const bookEntries = useMemo(
    () => (bookTurnsLive ?? []).filter((e) => (olderShown || e.episode.seasonId === season?.id) && !rewriting?.hides.has(e.turn.id)),
    [bookTurnsLive, olderShown, season?.id, rewriting]
  );
  /** Nothing to read but the season's own opening. */
  const blankPage = bookEntries.length === 0;
  const turns = episode ? bookEntries.filter((e) => e.episode.id === episode.id).map((e) => e.turn) : [];
  /** Nothing is written in this chapter yet. Its only page being written again does not count. */
  const newPage = !!episode && !rewriting && turns.length === 0;
  /** The chapter that has just closed by itself, while nothing is written on the new page: its last lines are still live. */
  const lastChapterId = useLiveQuery(
    async () => (episode && newPage ? await turnedFrom(episode.worldId, episode.id) : undefined),
    [episode?.worldId, episode?.id, newPage]
  );
  /** Play only shows you people you have met. */
  const met = useMemo(
    () => metPeople(playMode ? [...pastEpisodes, ...(seasonEpisodes ?? [])] : [], playMode ? (bookTurnsLive ?? []).map((e) => e.turn) : []),
    [playMode, pastEpisodes, seasonEpisodes, bookTurnsLive]
  );
  const charactersLive = useLiveQuery(
    async () => (world ? db.characters.where('worldId').equals(world.id).toArray() : []),
    [world?.id]
  );
  const characters = charactersLive ?? [];
  const locationsLive = useLiveQuery(
    async () => (world ? db.locations.where('worldId').equals(world.id).toArray() : []),
    [world?.id]
  );
  const locations = locationsLive ?? [];
  const continuity = useLiveQuery(
    async () => (season ? db.continuity.where('seasonId').equals(season.id).toArray() : []),
    [season?.id]
  ) ?? [];
  const threads = useLiveQuery(
    async () => (season ? db.threads.where('seasonId').equals(season.id).filter((t) => t.status === 'open').toArray() : []),
    [season?.id]
  ) ?? [];
  const storyRowsReady = !episode
    || (bookTurnsLive !== undefined && charactersLive !== undefined && locationsLive !== undefined);

  // writing state — whose hands, how much this action matters, how long the page is
  const [length, setLength] = useState<TurnLength>(() => {
    try {
      const saved = localStorage.getItem('sw-reply-size');
      if (saved === 'beat' || saved === 'scene' || saved === 'episode') return saved;
    } catch { /* ignore */ }
    return 'scene';
  });
  const [asCharacterId, setAsCharacterId] = useState<string | null>(null);
  const [speakTo, setSpeakTo] = useState<SpeakTarget | null>(null);
  const [direct, setDirect] = useState(false);
  useEffect(() => {
    if (!episode) return;
    setSpeakTo((current) => {
      if (!current) return current;
      if (direct) return null;
      if (asCharacterId) return current.kind === 'player' ? current : null;
      if (current.kind === 'player') return null;
      if (current.kind === 'cast') {
        const here = characters.some((c) =>
          c.id === current.id && episode.castIds.includes(c.id) && !c.isPlayer
        );
        return here ? current : null;
      }
      const list = episode.guests ?? [];
      const active = episode.activeGuestIds == null
        ? list
        : list.filter((g) => episode.activeGuestIds?.includes(g.id));
      return active.some((g) => g.id === current.id) ? current : null;
    });
  }, [asCharacterId, direct, episode, characters]);
  const [speechTone, setSpeechTone] = useState<DeliveryTone | null>(null);
  const [toneGroup, setToneGroup] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [pictureOpen, setPictureOpen] = useState(false);
  const [picturePrompt, setPicturePrompt] = useState('');
  const [pictureBusy, setPictureBusy] = useState(false);
  const pictureAbortRef = useRef<AbortController | null>(null);
  /** The passage being pictured, so the picture sits beside it. Null for a free picture. */
  const [pictureAnchor, setPictureAnchor] = useState<{ id: string; excerpt: string } | null>(null);
  const [pictureDrafting, setPictureDrafting] = useState(false);
  /** Shown on the panel: it is the same remembered style the portrait and place tools use. */
  const [pictureStyle, setPictureStyle] = useState<PortraitStyle>(rememberedPortraitStyle);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [tailHasText, setTailHasText] = useState(false);
  const streamSink = useRef<StreamSink>(() => {});
  const onTailText = useCallback((hasText: boolean) => setTailHasText(hasText), []);
  const [progressLabel, setProgressLabel] = useState('');
  /** Counts the pages that came in. `at` is the first line of one written again: a new page is simply the last. */
  const [pageReveal, setPageReveal] = useState<{ count: number; at?: string }>({ count: 0 });
  const [error, setError] = useState<string | AppError>('');
  const [notice, setNotice] = useState('');
  const [placeMenuOpen, setPlaceMenuOpen] = useState(false);
  /** The last automatic move, so it can be undone. */
  const [sceneMove, setSceneMove] = useState<SceneMove | null>(null);
  const episodeIdForMoves = episode?.id;
  useEffect(() => {
    if (!episodeIdForMoves) return;
    return onSceneMoved((move) => {
      if (move.episodeId === episodeIdForMoves) setSceneMove(move);
    });
  }, [episodeIdForMoves]);
  useEffect(() => { setSceneMove(null); setPlaceMenuOpen(false); }, [episodeIdForMoves]);
  /** What was taken out of the story, while Undo can still put it back. The latest goes back first. */
  const [undos, setUndos] = useState<Array<{ said: string; undo: StoryUndo }>>([]);
  const offerUndo = (said: string, undo: StoryUndo) => setUndos((offers) => [...offers, { said, undo }]);
  const [journalOpen, setJournalOpen] = useState(false);
  const [sequelOpen, setSequelOpen] = useState(false);
  const messagesBeta = useSettings((s) => s.messagesBeta === true);
  const [messagesOpen, setMessagesOpen] = useState(false);
  /** The chat to open the phone on, from a notification. */
  const [messagesOpenTo, setMessagesOpenTo] = useState<string | null>(null);
  const messagingName = world?.messaging?.name || 'Messages';
  // How people here write to each other is settled once per world. It also says whether they have clocks.
  const unsettled = messagesBeta && !!world && !world.messaging ? world : null;
  const unsettledId = unsettled?.id;
  useEffect(() => { if (unsettled) void ensureMedium(unsettled); }, [unsettledId]); // eslint-disable-line react-hooks/exhaustive-deps
  // A chapter closed, by hand or on its own.
  const chapterSeen = useRef<{ seasonId: string; number: number } | null>(null);
  const chapterSeason = episode?.seasonId;
  const chapterNumber = episode?.number;
  useEffect(() => {
    if (!chapterSeason || chapterNumber == null) return;
    const was = chapterSeen.current;
    chapterSeen.current = { seasonId: chapterSeason, number: chapterNumber };
    if (was?.seasonId === chapterSeason && chapterNumber > was.number) {
      const worldId = currentWorldId;
      if (worldId && useSettings.getState().messagesBeta) {
        void (async () => {
          // Plans whose day has gone by are settled first, so whoever was stood up can say so.
          await settleInvites(worldId).catch(() => 0);
          await phoneLives(worldId);
          // People elsewhere may post about what they did.
          await draftStories(worldId).catch(() => 0);
        })();
      }
    }
  }, [chapterSeason, chapterNumber]);
  // The story went on, by a reply or by hand: there may be something on the phone by now.
  const lastTurnId = turns[turns.length - 1]?.id;
  useEffect(() => {
    if (!messagesBeta || !currentWorldId || !episode?.id || streaming) return;
    const t = window.setTimeout(() => void phoneLives(currentWorldId), 1200);
    return () => window.clearTimeout(t);
  }, [messagesBeta, currentWorldId, streaming, lastTurnId, episode?.id, episode?.storyDay, episode?.storyDayEnd, episode?.clock]);
  const [sequelUndo, setSequelUndo] = useState<RedraftUndo | null>(null);
  const [writeAnyway, setWriteAnyway] = useState(false);
  const [recoverBusy, setRecoverBusy] = useState(false);
  const recoverBusyRef = useRef(false);
  const wrapBusyRef = useRef(false);
  /** How many turns from the end are mounted — keeps long episodes responsive. */
  const [turnWindow, setTurnWindow] = useState(60);
  useEffect(() => {
    setTurnWindow(60);
    // A rewind may have opened the chapter before again.
    setUndos((offers) => (offers.at(-1)?.undo.episodeId === episode?.id ? offers : []));
  }, [episode?.id]);
  useEffect(() => { setWriteAnyway(false); }, [episode?.id, world?.id]);
  useEffect(() => {
    if (!currentWorldId || world === undefined) return;
    if (world === null) closeWorld();
  }, [currentWorldId, world, closeWorld]);
  const [wrapBusy, setWrapBusy] = useState(false);
  const [worldEditOpen, setWorldEditOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  /** Whether Play is drawing its scene, or has the Stage stand in for it. Null while Play isn't there. */
  const [playDrawn, setPlayDrawn] = useState<boolean | null>(null);
  const playSeen = useRef(false);
  const onScene = useCallback((drawn: boolean | null) => {
    playSeen.current = drawn === true;
    setPlayDrawn(drawn);
  }, []);
  /** In Play the ideas for a next move wait for the last line: they can give away what comes before it. */
  const [playRead, setPlayRead] = useState(true);
  const composeRef = useRef<HTMLTextAreaElement>(null);
  /** Short and wide (an open Fold or a phone on its side): the composer gets its own column beside the story. */
  const beside = composerBeside(width, height, !phone && !readMode && !figureMode);
  /** Play folds the text box away between moves while its scene is drawn. On a small screen the Stage needs that room too. */
  const playFolds = playMode && playDrawn !== null && (playDrawn || (shortRows && !beside));
  const side = beside && !((readMode || playFolds) && !composerOpen);
  /** Under the story on a short screen, rows of chips keep to one line and scroll sideways. */
  const oneLineRows = shortRows && !side;
  /** Play on a short screen: whom it is said to and the tools share one row, so the scene keeps its height. */
  const oneRow = playFolds && oneLineRows;
  /** A narrow composer: the text takes its own line and the buttons sit beneath it. */
  const stackInput = compactComposer || side;
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [hudTucked, setHudTucked] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  // Leaving Story mid-reply stops the reply, so the write lock is not held by a screen nobody can see.
  useEffect(() => () => { abortRef.current?.abort(); }, []);
  const scrollRef = useRef<HTMLElement>(null);
  const followScroll = useRef(true);
  const scrollEpisode = useRef<string | undefined>(undefined);
  /** The chapter whose blank page has been shown from its top. */
  const topShown = useRef<string | undefined>(undefined);
  const scrollPin = useRef(0);
  /** First turn of the reply in progress. While set, the column does not jump to the end. */
  const replyFrom = useRef(0);
  const replyAnchor = useRef<'idle' | 'await'>('idle');
  const streamingScroll = useRef(false);

  useEffect(() => {
    try { localStorage.setItem('sw-reply-size', length); } catch { /* ignore */ }
  }, [length]);

  const activeLocation = resolveScenePlace(episode, locations);

  // A title card when the chapter moves from one place to another. Not on first load,
  // not when a chapter opens, and not when a place first resolves.
  const [placeCard, setPlaceCard] = useState<PlaceCardInfo | null>(null);
  const placeSeen = useRef<{ episodeId?: string; locationId: string | null }>({ locationId: null });
  useEffect(() => {
    const episodeId = episode?.id;
    const locationId = activeLocation?.id ?? null;
    const prev = placeSeen.current;
    placeSeen.current = { episodeId, locationId };
    if (!activeLocation || !locationId || !prev.locationId) return;
    if (prev.episodeId !== episodeId || prev.locationId === locationId) return;
    // Play has the name on the scene itself, once you are there.
    if (playSeen.current) return;
    const parent = activeLocation.parentId ? locations.find((l) => l.id === activeLocation.parentId) : undefined;
    setPlaceCard({
      key: `${locationId}:${Date.now()}`,
      name: activeLocation.name,
      within: parent?.name,
      // After a walk the page itself says what the place is like.
      line: episode && freshWalk(episode, turns) ? undefined : firstSentence(activeLocation.atmosphere || activeLocation.summary, 110)
    });
  }, [episode?.id, activeLocation?.id]);

  const typing = useRef(false);
  typing.current = !!input.trim();
  useEffect(() => {
    if (!readMode && !playFolds) {
      setComposerOpen(true);
      setHudTucked(false);
    } else if (!(playFolds && (typing.current || document.activeElement === composeRef.current))) {
      // Play can fold it at any time, but not away from someone who is writing.
      setComposerOpen(false);
    }
  }, [readMode, playFolds]);
  /** Unfold the text box and put the cursor in it. */
  const openComposer = () => {
    flushSync(() => setComposerOpen(true));
    composeRef.current?.focus();
  };
  /** Play: walk up to someone, so what is said next is said to them. Null steps back. */
  const talkTo = (id: string | null) => {
    if (!id) {
      setSpeakTo(null);
      return;
    }
    setDirect(false);
    setAsCharacterId(null);
    setSpeakTo({ kind: episode?.guests?.some((g) => g.id === id) ? 'guest' : 'cast', id });
    // On a touch screen the box stays folded: it would hide half the scene and bring up the keyboard.
    if (!streaming && window.matchMedia('(pointer: fine)').matches) openComposer();
  };

  useEffect(() => {
    if (!readMode) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = scrollRef.current;
    const onScroll = () => {
      if (!composerOpen && tuckSceneHudOnScroll(scrollPin.current > 0)) setHudTucked(true);
    };
    el?.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el?.removeEventListener('scroll', onScroll);
    };
  }, [readMode, composerOpen, episode?.id]);

  // The chapter is outlined while its first page is read, so the first reply need not wait for it.
  const toOutline = hasAI && !!world && currentsOn(world) && !!season && episode?.status === 'active' && !episode.currentsAt
    && !streaming && (episode.number > 1 || season.number > 1 || turns.length > 0);
  useEffect(() => {
    if (toOutline) void draftChapterCurrents(world, season, episode.id);
  }, [toOutline, episode?.id]);

  // Location hue → mood when the episode hasn't pinned a mood.
  useEffect(() => {
    if (!episode || !activeLocation || episode.moodPinned) return;
    setMood(moodFromHue(activeLocation.hue));
  }, [episode?.id, episode?.locationId, episode?.moodPinned, activeLocation?.id, activeLocation?.hue, setMood]);

  if (scrollEpisode.current !== episode?.id) {
    scrollEpisode.current = episode?.id;
    followScroll.current = true;
    replyAnchor.current = 'idle';
  }
  if (streaming && !streamingScroll.current && followScroll.current) {
    replyFrom.current = turns.length;
    replyAnchor.current = 'await';
    followScroll.current = false;
  }
  if (!streaming && replyAnchor.current === 'await' && turns.length <= replyFrom.current) {
    replyAnchor.current = 'idle';
  }
  streamingScroll.current = streaming;

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || book) return;
    let lastHeight = el.scrollHeight;
    const pin = () => {
      lastHeight = el.scrollHeight;
      if (replyAnchor.current === 'await') {
        const anchor = turns[replyFrom.current];
        const node = anchor
          ? el.querySelector(`[data-turn-id="${anchor.id}"]`)
          : null;
        if (!(node instanceof HTMLElement)) return;
        const top = node.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
        scrollPin.current += 1;
        el.scrollTop = Math.max(0, top);
        followScroll.current = false;
        replyAnchor.current = 'idle';
        requestAnimationFrame(() => {
          scrollPin.current = Math.max(0, scrollPin.current - 1);
        });
        return;
      }
      if (!followScroll.current) return;
      if (blankPage) {
        // An opening is read from its top, once. The reader still counts as following.
        if (topShown.current !== episode?.id) el.scrollTop = 0;
        topShown.current = episode?.id;
        return;
      }
      scrollPin.current += 1;
      el.scrollTop = el.scrollHeight;
      requestAnimationFrame(() => {
        scrollPin.current = Math.max(0, scrollPin.current - 1);
        if (scrollPin.current > 0) return;
        const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
        followScroll.current = gap < 48;
      });
    };
    pin();
    const observer = new ResizeObserver(pin);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    const onScroll = () => {
      if (blankPage) return;
      const height = el.scrollHeight;
      const shrank = height < lastHeight;
      lastHeight = height;
      const gap = height - el.scrollTop - el.clientHeight;
      // When a reply finishes, the live tail unmounts a render before its saved
      // turn arrives from the database. The column shrinks, the browser clamps
      // scrollTop to the new bottom and fires a scroll event. That is not the
      // reader asking to follow; treating it as one jumps them to the end once
      // the saved turn lands.
      if (scrollPin.current > 0 || shrank) {
        if (gap >= 48) followScroll.current = false;
        return;
      }
      followScroll.current = gap < 48;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', onScroll);
    };
  }, [book, turns.length, blankPage, episode?.id, storyRowsReady, fontPx, height]);
  // The first words come under the opening, which can be taller than the screen.
  useEffect(() => {
    if (streaming && blankPage && !book) scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [streaming, blankPage, book]);

  const momentBusyRef = useRef(false);
  /**
   * A picture of a big moment, made in the background after a reply: only when the player
   * turned it on, under the chapter's cap, and when someone arrived or the scene turned.
   * It never blocks play; a failure is a quiet notice.
   */
  const pictureMoment = async (episodeId: string, size: string | null, castBefore: string[]) => {
    const setting = useSettings.getState().momentPictures ?? 0;
    if (!world || !setting || momentBusyRef.current) return;
    momentBusyRef.current = true;
    try {
      const fresh = await db.episodes.get(episodeId);
      if (!fresh) return;
      const people = await db.characters.where('worldId').equals(world.id).toArray();
      const player = people.find((c) => c.isPlayer);
      const cap = momentCap(setting);
      const due = momentPictureDue({
        enabled: true,
        hasImageModel: !!configuredImageModel(world),
        size,
        arrived: arrivals(castBefore, fresh.castIds, player?.id).length,
        autoCount: autoPictureCount(fresh.illustrations),
        cap
      });
      if (!due) return;
      const chapterTurns = await db.turns.where('episodeId').equals(episodeId).sortBy('createdAt');
      const passage = momentPassage(chapterTurns);
      const last = chapterTurns.at(-1);
      if (!passage || !last) return;
      const here = people.filter((c) => c.isPlayer || fresh.castIds.includes(c.id));
      const place = resolveScenePlace(fresh, locations);
      const prompt = (await draftPassagePicture({
        world,
        passage,
        names: [...here.map((c) => c.name), ...(fresh.guests ?? []).map((g) => g.name)],
        place: place?.name || fresh.location
      })).trim();
      if (!prompt) return;
      const dataUrl = await generateChapterPicture({
        world, characters: people, castIds: fresh.castIds, guests: fresh.guests,
        userPrompt: prompt, style: pictureStyle, place: place ?? null
      });
      // Read again: the chapter may have changed while the picture was made.
      const latest = await db.episodes.get(episodeId);
      if (!latest || autoPictureCount(latest.illustrations) >= cap) return;
      const picture: ChapterIllustration = {
        id: crypto.randomUUID(), prompt, dataUrl, createdAt: Date.now(), afterTurnId: last.id, auto: true
      };
      await db.episodes.update(episodeId, {
        illustrations: [...(latest.illustrations ?? []), picture],
        updatedAt: Date.now()
      });
    } catch (e) {
      setNotice(`Couldn’t picture that moment. ${formatUserError(e)}`);
    } finally {
      momentBusyRef.current = false;
    }
  };
  /** Play: picture the intimate moment the scene is in. */
  const pictureCloseUp = async () => {
    if (!world || !episode) return;
    try {
      await makeCloseUp(world.id, episode.id, setNotice);
    } catch (e) {
      setNotice(`Couldn’t picture that moment. ${formatUserError(e)}`);
    }
  };
  /** What a new reply gets by itself: in Play a close-up when it turns intimate, else a big moment's picture. */
  const pictureReply = async (episodeId: string, size: string | null, castBefore: string[]) => {
    if (world && playSeen.current && await wantsCloseUp(world.id, episodeId, size).catch(() => false)) return pictureCloseUp();
    return pictureMoment(episodeId, size, castBefore);
  };

  /** Runs anything that writes a page: it shows as it comes, Stop ends it, and the page says how it went. */
  const runWriter = async (
    write: (run: Pick<WriteOptions, 'signal' | 'onProgress' | 'onNotice' | 'onDelta' | 'onPlan'>) => Promise<unknown>,
    { label = 'Writing…', stopped, at }: { label?: string; stopped?: string; at?: string } = {}
  ): Promise<{ status: 'ok' | 'error' | 'aborted'; beatsCompleted: number; size: string | null }> => {
    if (playFolds) setComposerOpen(false);
    setError('');
    setNotice('');
    // Undo would remove whatever is written next, so the offer ends here.
    setUndos([]);
    setStreaming(true);
    setTailHasText(false);
    setProgressLabel(label);
    const controller = new AbortController();
    abortRef.current = controller;
    let size: string | null = null;
    try {
      await write({
        signal: controller.signal,
        onProgress: (now) => setProgressLabel(now),
        onNotice: setNotice,
        onDelta: (p, meta) => {
          streamSink.current(p, meta);
        },
        onPlan: (plan) => { size = plan.size ?? null; }
      });
      setPageReveal((last) => ({ count: last.count + 1, at }));
      return { status: 'ok', beatsCompleted: 1, size };
    } catch (e) {
      if (e instanceof WriteAbortedError || (e as Error).name === 'AbortError') {
        const n = e instanceof WriteAbortedError ? e.beatsCompleted : 0;
        setNotice(stopped ?? abortWriteNotice(n));
        return { status: 'aborted', beatsCompleted: n, size };
      }
      setError(classifyError(e));
      return { status: 'error', beatsCompleted: 0, size };
    } finally {
      setTailHasText(false);
      setStreaming(false);
      setProgressLabel('');
      abortRef.current = null;
    }
  };

  /** The next page: an answer to a move, or the story going on by itself. */
  const runNarration = async (
    move: Pick<WriteOptions, 'mode' | 'input'> & Partial<Omit<WriteOptions, 'world' | 'season' | 'signal'>>
  ): Promise<{ status: 'ok' | 'error' | 'aborted'; beatsCompleted: number }> => {
    if (!world || !season || !episode) return { status: 'error', beatsCompleted: 0 };
    // As it is now: after a walk the scene is not the one this page still shows.
    const castBefore = (await db.episodes.get(episode.id).catch(() => undefined))?.castIds ?? episode.castIds;
    const result = await runWriter((run) => writeTurn({ world, season, episode, length, ...move, ...run }));
    if (result.status === 'ok') void pictureReply(move.episode?.id ?? episode.id, result.size, castBefore);
    return result;
  };

  /** Anything else that changes what is written: one at a time, and never while a page is. */
  const changeStory = async (change: () => Promise<void>) => {
    const token = streaming ? null : tryBeginStoryWrite();
    if (!token) { setNotice(WRITE_BUSY_NOTE); return; }
    setError('');
    setNotice('');
    try {
      await change();
    } catch (e) {
      setError(classifyError(e));
    } finally {
      endStoryWrite(token);
    }
  };

  const writeReady = useMemo(() => {
    if (!storyRowsReady || !newPage || !world || !season || !episode) return null;
    return evaluateWorldWriteReady({
      world, season, episode, characters, locations, continuityCount: continuity.length
    });
  }, [storyRowsReady, newPage, world, season, episode, characters, locations, continuity.length]);
  const write = async () => {
    if (!world || !season || !episode || streaming) return;
    if (!hasAI) {
      setNotice(NOTICE_ADD_MODEL);
      return;
    }
    if (writeReady && writeReady.missing.length > 0 && !writeAnyway) {
      setNotice('Add the missing items above, or press Write anyway.');
      return;
    }
    if (!input.trim()) return;
    const token = tryBeginStoryWrite();
    if (!token) { setNotice(WRITE_BUSY_NOTE); return; }
    const outgoing = composeOutgoingLine({
      direct,
      asCharacterId,
      tone: speechTone,
      text: input
    });
    const address = lineAddress({
      direct,
      asCharacterId,
      target: speakTo,
      characters,
      castIds: episode.castIds,
      guests: episode.guests ?? [],
      activeGuestIds: episode.activeGuestIds
    });
    const text = input;
    setInput('');
    try {
      const result = await runNarration({
        mode: outgoing.mode, input: outgoing.text, asCharacterId: outgoing.asCharacterId ?? undefined, ...address, writeToken: token
      });
      if (result.status !== 'ok' && result.beatsCompleted === 0) {
        setInput(text);
        setComposerOpen(true);
      }
    } finally {
      endStoryWrite(token);
    }
  };

  /** Advance the chapter from where it left off. The draft in the box stays unsent. */
  const continueStory = async () => {
    if (!world || !season || !episode || streaming) return;
    if (!hasAI) {
      setNotice(NOTICE_ADD_MODEL);
      return;
    }
    if (writeReady && writeReady.missing.length > 0 && !writeAnyway) {
      setNotice('Add the missing items above, or press Write anyway.');
      return;
    }
    const token = tryBeginStoryWrite();
    if (!token) { setNotice(WRITE_BUSY_NOTE); return; }
    try {
      await runNarration({ mode: 'continue', input: '', writeToken: token });
    } finally {
      endStoryWrite(token);
    }
  };

  /**
   * Play: walk to another place. With someone there to walk in on, the arrival is written. An empty
   * place is just there, and nothing is written until the player does something.
   */
  const walkOver = async (placeId: string, withIds: readonly string[]): Promise<boolean> => {
    if (!world || !episode || streaming) return false;
    const token = tryBeginStoryWrite();
    if (!token) { setNotice(WRITE_BUSY_NOTE); return false; }
    setError('');
    setNotice('');
    let meets: string[] | null = null;
    try {
      // The last reply's passes may still move people about.
      await settlePostTurn();
      meets = await walkTo(episode.id, placeId, withIds);
      if (meets) setUndos([]);
    } catch (e) {
      setError(classifyError(e));
    }
    if (!meets?.length || !hasAI) {
      endStoryWrite(token);
      return !!meets;
    }
    // If this fails they are still there, and Continue writes the arrival.
    void runNarration({ mode: 'continue', input: '', writeToken: token }).finally(() => endStoryWrite(token));
    return true;
  };

  // Ideas belong to the turn they were written after; a newer turn makes them stale.
  const nextIdeas = episode?.suggestions && episode.suggestions.afterTurnId === lastTurnId
    ? episode.suggestions.items
    : [];
  /** Whether the story can still go on from this chapter's lines. */
  const isLive = (turn: Turn) => turn.episodeId === episode?.id || turn.episodeId === lastChapterId;
  const canRewindHere = (turn: Turn) => isLive(turn) && turn.id !== lastTurnId;

  /** The world takes a turn: someone here acts on what they want. */
  const passTime = async () => {
    if (!world || !season || !episode || streaming) return;
    if (!hasAI) {
      setNotice(NOTICE_ADD_MODEL);
      return;
    }
    const token = tryBeginStoryWrite();
    if (!token) { setNotice(WRITE_BUSY_NOTE); return; }
    try {
      await runNarration({ mode: 'continue', input: '', worldMove: true, writeToken: token });
    } finally {
      endStoryWrite(token);
    }
  };

  /** Drop everything after this line, with Undo. */
  const rewindHere = (turn: Turn) => changeStory(async () => {
    const undo = await rewindTo(turn);
    if (!undo) return;
    const lines = undo.removed.length;
    offerUndo(lines === 0 ? 'This chapter is open again.' : `Rewound ${lines} line${lines === 1 ? '' : 's'}.`, undo);
    if (editing && undo.removed.some((t) => t.id === editing.id)) setEditing(null);
  });

  const undoSequel = async () => {
    const undo = sequelUndo;
    if (undo) {
      await changeStory(async () => {
        setSequelUndo(null);
        await undoRedraft(undo);
        toast('Back to before the sequel.');
      });
    }
  };

  const undoLast = async () => {
    const last = undos.at(-1);
    if (last) {
      await changeStory(async () => {
        setUndos((offers) => offers.filter((offer) => offer !== last));
        await undoStory(last.undo);
      });
    }
  };

  /** Take somebody out of the scene, or out of the story for good. Undo puts them back. */
  const sendAway = (id: string, forGood: boolean) => changeStory(async () => {
    const who = [...characters, ...(episode?.guests ?? [])].find((p) => p.id === id);
    if (!who || !episode) return;
    const undo = await seeOff(episode.worldId, episode, who, forGood);
    offerUndo(`${who.name.trim()} ${forGood ? 'is out of the story' : 'has left the scene'}.`, undo);
  });

  /** Show another kept version of a rewritten reply. */
  const flipAlt = (turn: Turn, index: number) => changeStory(async () => { await switchTurnAlt(turn.id, index); });

  const beginEdit = (turn: Turn) => {
    flushSync(() => {
      setComposerOpen(true);
      setEditing({ id: turn.id, text: turn.text });
    });
    const field = document.querySelector('textarea[aria-label="Edit this line"]');
    if (field instanceof HTMLTextAreaElement) {
      field.focus();
      const end = field.value.length;
      field.setSelectionRange(end, end);
    }
  };

  const saveEdit = async () => {
    if (!editing || !episode || editBusy) return;
    const text = editing.text.trim();
    if (!text) return;
    // Read it fresh: the line may be in an earlier chapter, outside `turns`.
    const current = await db.turns.get(editing.id);
    if (!current) {
      setEditing(null);
      return;
    }
    if (current.text === text) {
      setEditing(null);
      return;
    }
    const fromPlayer = current.role === 'user';
    // A move of yours with replies after it: those replies answered the old wording.
    let redo = false;
    if (fromPlayer && canRewindHere(current) && !streaming) {
      const choice = await choiceDialog({
        title: 'Change what comes after?',
        body: 'The story after this line was written for what it said before.',
        confirmLabel: 'Redo from here',
        altLabel: 'Keep the story'
      });
      if (!choice) return;
      redo = choice === 'confirm';
    }
    setEditBusy(true);
    let saved = false;
    await changeStory(async () => {
      // Tagged beats described the old wording; the prose splitter reads the edit.
      // A move's settled roll was for the old wording too: a redo rolls again.
      const versioned = fromPlayer ? null : editAltPatch(current, text, Date.now());
      await changePassage(current.id, { text, beats: undefined, ...(fromPlayer ? { check: undefined } : {}), ...(versioned ?? {}) }, setNotice);
      setEditing(null);
      saved = true;
    });
    setEditBusy(false);
    if (saved && redo) await redoAfter({ ...current, text, check: undefined }, '', true);
  };

  /** Delete one passage, or it and everything after it in its chapter, with what they caused. Undo brings it all back. */
  const removePassage = async (turn: Turn, fromHere: boolean) => {
    if (fromHere) {
      const ok = await confirmDialog({
        title: 'Delete from here?', body: 'This passage and everything after it in this chapter are deleted.', confirmLabel: 'Delete', tone: 'danger'
      });
      if (!ok) return;
    }
    await changeStory(async () => {
      const undo = await deletePassage(turn, fromHere);
      if (undo.removed.length > 0) offerUndo(undo.removed.length > 1 ? `Deleted ${undo.removed.length} passages.` : 'Deleted.', undo);
      if (editing && undo.removed.some((t) => t.id === editing.id)) setEditing(null);
    });
  };

  /** Take one shown line out of a passage; the rest of it stays. */
  const deleteLineOf = async (turn: Turn, line: string) => {
    const shorter = withoutLine(turn, line);
    if (!shorter) {
      setNotice('That line can’t be taken out on its own. Delete this passage removes the whole reply.');
      return;
    }
    await changeStory(async () => {
      const undo = await changePassage(turn.id, { text: shorter.text, beats: shorter.beats });
      if (undo) offerUndo('Line deleted.', undo);
    });
  };

  const makePicture = async () => {
    if (!world || !episode || pictureBusy) return;
    const text = picturePrompt.trim();
    if (!text) return;
    const controller = new AbortController();
    pictureAbortRef.current = controller;
    setPictureBusy(true);
    setError('');
    try {
      const dataUrl = await generateChapterPicture({
        world,
        characters,
        castIds: episode.castIds,
        guests: episode.guests,
        userPrompt: text,
        style: pictureStyle,
        place: activeLocation ?? null,
        signal: controller.signal,
        onNote: setNotice
      });
      if (controller.signal.aborted) return;
      const illustration: ChapterIllustration = {
        id: crypto.randomUUID(),
        prompt: text,
        dataUrl,
        createdAt: Date.now(),
        ...(pictureAnchor ? { afterTurnId: pictureAnchor.id } : {})
      };
      await db.episodes.update(episode.id, {
        illustrations: [...(episode.illustrations ?? []), illustration],
        updatedAt: Date.now()
      });
      setPicturePrompt('');
      setPictureAnchor(null);
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return;
      setError(classifyError(e));
    } finally {
      if (pictureAbortRef.current === controller) pictureAbortRef.current = null;
      setPictureBusy(false);
    }
  };

  /** Draft a picture of one passage into the Picture box. Nothing is generated until Generate. */
  const pictureThis = async (turn: Turn) => {
    if (!world || !episode || pictureBusy || pictureDrafting) return;
    const passage = turn.text.trim();
    if (!passage) return;
    const flat = passage.replace(/\s+/g, ' ');
    setPictureOpen(true);
    setPictureAnchor({ id: turn.id, excerpt: flat.length > 90 ? `${flat.slice(0, 90)}…` : flat });
    setPicturePrompt('');
    setPictureDrafting(true);
    setError('');
    const controller = new AbortController();
    pictureAbortRef.current = controller;
    try {
      const here = characters.filter((c) => c.isPlayer || episode.castIds.includes(c.id));
      const drafted = await draftPassagePicture({
        world,
        passage,
        names: [...here.map((c) => c.name), ...(episode.guests ?? []).map((g) => g.name)],
        place: activeLocation?.name || episode.location,
        signal: controller.signal
      });
      if (!controller.signal.aborted) setPicturePrompt(drafted);
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return;
      setError(classifyError(e));
    } finally {
      if (pictureAbortRef.current === controller) pictureAbortRef.current = null;
      setPictureDrafting(false);
    }
  };

  /** What was last asked for, so asking again for the same passage starts from it. */
  const lastWish = useRef({ id: '', wish: '' });
  /** How the page should go this time, in their words. Empty for some other way, null when they think better of it. */
  const askHow = async (turn: Turn, title: string, body?: string): Promise<string | null> => {
    if (!hasAI) {
      setNotice(NOTICE_ADD_MODEL);
      return null;
    }
    const wish = await noteDialog({
      title, body, confirmLabel: 'Rewrite',
      note: {
        label: 'How should it go?', placeholder: 'She says no. Or: shorter, and funnier.',
        help: 'Leave it empty for a different take.',
        value: lastWish.current.id === turn.id ? lastWish.current.wish : ''
      }
    });
    if (wish !== null) lastWish.current = { id: turn.id, wish };
    return wish;
  };

  /** The page's own copy of the story is a moment behind what is stored. */
  const untilShown = async (turnId: string) => {
    const stored = (await db.turns.get(turnId))?.text;
    for (let i = 0; i < 30 && !pageRows.current?.some(({ turn }) => turn.id === turnId && turn.text === stored); i++) {
      await new Promise((done) => setTimeout(done, 16));
    }
  };

  /** Write a page again. Until the new one is there, the old one is kept. */
  const rewrite = async (again: PageAgain, wish: string) => {
    if (!world || streaming) return;
    const token = tryBeginStoryWrite();
    if (!token) { setNotice(WRITE_BUSY_NOTE); return; }
    const chapterTurns = await db.turns.where('episodeId').equals(again.turn.episodeId).sortBy('createdAt');
    const from = chapterTurns.slice(chapterTurns.findIndex((t) => t.id === again.turn.id));
    // The last page shows as it is written, in the old one's place. One further up just changes.
    const inTheMiddle = from.length > 1 && !again.dropLater;
    setRewriting({ id: again.turn.id, hides: new Set(inTheMiddle ? [] : from.map((t) => t.id)) });
    try {
      await runWriter(async (run) => {
        await rewritePage({ world, length, wish, again, writeToken: token, ...run, ...(inTheMiddle ? { onDelta: () => undefined } : {}) });
        // Or the old lines would be back for a moment.
        await untilShown(again.turn.id);
        setRewriting(null);
      }, { label: 'Rewriting…', stopped: 'Rewrite stopped. The old version is still there.', at: `${again.turn.id}:0` });
    } finally {
      setRewriting(null);
      endStoryWrite(token);
    }
  };

  const rewritePassage = async (turn: Turn) => {
    const wish = await askHow(turn, 'Rewrite this passage');
    if (wish !== null) await rewrite({ turn }, wish);
  };

  /** Keep a You or Write-as line and write the story after it again. */
  const rewriteFromLine = async (line: Turn) => {
    const wish = await askHow(line, 'Rewrite what comes after?', 'Everything after this passage is written again. This passage stays.');
    if (wish !== null) await redoAfter(line, wish);
  };

  const redoAfter = async (line: Turn, wish: string, newLine = false) => {
    if (!world || !season || streaming) return;
    if (!hasAI) {
      setNotice(NOTICE_ADD_MODEL);
      return;
    }
    const next = (await db.turns.where('episodeId').equals(line.episodeId).sortBy('createdAt')).find((t) => t.createdAt > line.createdAt);
    if (next && next.role !== 'user') {
      await rewrite({ turn: next, dropLater: true, ...(newLine ? { newLine } : {}) }, wish);
      return;
    }
    // Nothing answers it any more: what came after goes, and it is answered anew.
    const token = tryBeginStoryWrite();
    if (!token) { setNotice(WRITE_BUSY_NOTE); return; }
    let undo: StoryUndo | null = null;
    try {
      undo = await rewindTo(line);
      const chapter = await db.episodes.get(line.episodeId);
      const result = await runNarration({ ...asAnswerTo(line), ...(chapter ? { episode: chapter } : {}), wish, writeToken: token });
      if (result.status !== 'ok' && result.beatsCompleted === 0 && undo) {
        await undoStory(undo);
        setNotice('The rewrite did not land. The earlier lines are back.');
      }
    } catch (e) {
      if (undo) await undoStory(undo).catch(() => undefined);
      setError(classifyError(e));
    } finally {
      endStoryWrite(token);
    }
  };

  /** Go to a plan made by text: this chapter ends as usual, and the next opens there, that day, with them. */
  const goToPlan = async (messageId: string) => {
    if (!world || !season || !episode || streaming || wrapBusyRef.current) return;
    const token = tryBeginStoryWrite();
    if (!token) { setNotice(WRITE_BUSY_NOTE); return; }
    wrapBusyRef.current = true;
    setWrapBusy(true);
    setError('');
    try {
      await waitForPostTurn();
      const next = await goToInvite(world, messageId, async (nextDay, nextClock) => (
        (await turnChapterOver(world, season, episode.id, { nextDay, nextClock }))?.next ?? null
      ));
      if (next) setNotice(`Chapter ended. Chapter ${next.number} opens where you planned to meet.`);
    } catch (e) {
      setError(classifyError(e));
    } finally {
      wrapBusyRef.current = false;
      setWrapBusy(false);
      endStoryWrite(token);
    }
  };

  /** End with a minimal recap so the next chapter still has memory. An empty chapter just opens the next one. */
  const skipWrapAndEnd = async () => {
    if (!world || !season || !episode || streaming) return;
    if (wrapBusyRef.current) return;
    // A reply or rewind in flight must finish first: the recap reads the whole chapter.
    const token = tryBeginStoryWrite();
    if (!token) { setNotice(WRITE_BUSY_NOTE); return; }
    wrapBusyRef.current = true;
    setWrapBusy(true);
    setError('');
    try {
      // The last reply's memory passes finish first, and the recap reads what they filed.
      await waitForPostTurn();
      const turned = await turnChapterOver(world, season, episode.id);
      if (!turned) return;
      const movedOn = turned.movedOn;
      // Say who moved, never what they did: that is for the story to reveal.
      setNotice((movedOn.length > 0
        ? `Chapter ended. While you were away, ${namesPhrase(movedOn)} went on with their lives.`
        : 'Chapter ended. The next chapter is open.') + (turned.seasonTold ? ` ${SEASON_TOLD_NOTE}` : ''));
    } catch (e) {
      setError(classifyError(e));
    } finally {
      wrapBusyRef.current = false;
      setWrapBusy(false);
      endStoryWrite(token);
    }
  };

  const blockCache = useRef<{ key: string; map: Map<string, { text: string; blocks: ProseBlock[] }> }>({
    key: '',
    map: new Map()
  });
  const manuscript = useMemo(() => {
    const key = castParseKey(characters, []);
    if (blockCache.current.key !== key) {
      blockCache.current = { key, map: new Map() };
    }
    const cache = blockCache.current.map;
    const seen = new Set<string>();
    const out: { episode: Episode; turn: Turn; blocks: ProseBlock[] }[] = [];
    // The latest reply is everything after the player's last line. Only it reads their current mood.
    let lastUser = -1;
    bookEntries.forEach((entry, i) => { if (entry.turn.role === 'user') lastUser = i; });
    const moodKey = characters.filter((c) => c.expressions).map((c) => `${c.id}:${c.state?.emotion ?? ''}`).join('|');
    for (const [index, entry] of bookEntries.entries()) {
      const t = entry.turn;
      const guestList = entry.episode.guests ?? [];
      seen.add(t.id);
      const hit = cache.get(t.id);
      const guestKey = guestList.map((g) => `${g.id}\t${g.name}`).join('\n');
      const latest = index > lastUser;
      const sent = t.texted ? `\t${t.texted.to ?? ''}\t${t.texted.text}` : t.beats?.some((b) => b.via) ? '\tsent' : '';
      const textKey = `${t.text}\t${t.asCharacterId ?? ''}\t${guestKey}${latest ? `\t${moodKey}` : ''}${sent}`;
      if (hit && hit.text === textKey) {
        out.push({ episode: entry.episode, turn: t, blocks: hit.blocks });
        continue;
      }
      const parsed = parseTurn(t, characters, guestList, { latest });
      cache.set(t.id, { text: textKey, blocks: parsed });
      out.push({ episode: entry.episode, turn: t, blocks: parsed });
    }
    for (const id of cache.keys()) if (!seen.has(id)) cache.delete(id);
    return out;
  }, [bookEntries, characters]);

  const recoverPad: CSSProperties = {
    padding: narrow ? '40px 20px' : '80px 60px',
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
    maxWidth: 560
  };

  const openNextFromEnded = async () => {
    if (!lastEndedEpisode) return;
    if (recoverBusyRef.current) return;
    recoverBusyRef.current = true;
    setRecoverBusy(true);
    setError('');
    try {
      await nextEpisode(lastEndedEpisode, {
        plotTargets: buildEpisodePlotTargets({
          aimedTexts: [],
          carried: lastEndedEpisode.plotTargets
        })
      });
    } catch (e) {
      setError(classifyError(e));
    } finally {
      recoverBusyRef.current = false;
      setRecoverBusy(false);
    }
  };

  if (currentWorldId && world === undefined) {
    return <div key="story-opening" style={{ padding: 60 }}><Spinner label="opening the world" /></div>;
  }
  if (!world) {
    return (
      <div key="story-empty" className="fade-in" style={{ padding: narrow ? '40px 20px' : '80px 60px', display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 560 }}>
        <Mono>no world open</Mono>
        <div className="serif" style={{ fontWeight: 300, fontSize: 'var(--text-2xl)', color: 'var(--ink-heading)' }}>Open a world to start writing.</div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="btn-primary" onClick={() => go('library')}>Go to Worlds</button>
        </div>
      </div>
    );
  }
  if (season === undefined || (season !== null && seasonEpisodes === undefined)) {
    return <div key="story-season" style={{ padding: 60 }}><Spinner label="opening the world" /></div>;
  }
  if (season === null) {
    return (
      <div className="fade-in" style={recoverPad}>
        <Mono>no chapter</Mono>
        <div className="serif" style={{ fontWeight: 300, fontSize: 'var(--text-2xl)', color: 'var(--ink-heading)' }}>This world has no chapter open.</div>
        {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button className="btn-primary" onClick={() => go('library')}>Worlds</button>
        </div>
      </div>
    );
  }
  if (!episode) {
    return (
      <div className="fade-in" style={recoverPad}>
        <Mono>chapter ended</Mono>
        <div className="serif" style={{ fontWeight: 300, fontSize: 'var(--text-2xl)', color: 'var(--ink-heading)' }}>
          {lastEndedEpisode
            ? `Chapter ${lastEndedEpisode.number} is filed. Open the next chapter.`
            : 'No chapters yet.'}
        </div>
        {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {lastEndedEpisode && (
            <button className="btn-primary" disabled={recoverBusy} onClick={() => void openNextFromEnded()}>
              {recoverBusy ? 'Opening…' : 'Open the next chapter'}
            </button>
          )}
          <button className="btn-quiet" onClick={() => go('library')}>Worlds</button>
        </div>
      </div>
    );
  }
  if (!storyRowsReady) {
    return <div key="story-rows" style={{ padding: 60 }}><Spinner label="opening the world" /></div>;
  }

  const inScene = characters.filter((c) => episode.castIds.includes(c.id));
  const guests = episode.guests ?? [];

  const shellHeight = '100%';
  const locLabel = (activeLocation?.name || episode.location || '')
    .split(',')[0].split('.')[0].toLowerCase();
  // Chapter head: where and when this episode opens, in reading order rather than chrome.
  const openingNote = (episode.number === 1
    ? season.bible?.recap
    : seasonEpisodes?.find((e) => e.number === episode.number - 1)?.wrap?.recap
  )?.trim() || '';
  const sceneCalendar = worldCalendar(world);
  const sceneNow = storyNow(episode, sceneCalendar);
  const sceneTime = sceneNow.clock == null ? '' : `, ${shownTime(sceneNow.clock, world)}`;
  const sceneDate = `${formatStoryDateLong(sceneCalendar, sceneNow.day)}${sceneTime}`;
  const stageCast = inScene;
  const stageGuests = episode.activeGuestIds == null
    ? guests
    : guests.filter((g) => episode.activeGuestIds!.includes(g.id));
  const writing = writingLineText(streaming, tailHasText, progressLabel);
  /** A passage further up is being written again: it says so itself. */
  const inPlace = rewriting?.hides.size === 0 ? rewriting.id : null;
  const speakingAs = direct
    ? 'Direct'
    : asCharacterId
      ? (characters.find((c) => c.id === asCharacterId)?.name.trim() || 'Them')
      : 'You';
  const aimed = lineAddress({
    direct,
    asCharacterId,
    target: speakTo,
    characters,
    castIds: episode.castIds,
    guests: episode.guests ?? [],
    activeGuestIds: episode.activeGuestIds
  });
  const toName = !aimed
    ? ''
    : aimed.toPlayer
      ? 'you'
      : aimed.toCharacterId
        ? (characters.find((c) => c.id === aimed.toCharacterId)?.name.trim() || '')
        : (stageGuests.find((g) => g.id === aimed.toGuestId)?.name.trim() || '');
  const speakingLabel = toName ? `${speakingAs} to ${toName}` : speakingAs;
  const composePrompt = direct
    ? 'What should happen next?'
    : asCharacterId
      ? 'What do they do?'
      : 'What do you do, or what do you say?';
  const composeStatus = `${speakingLabel} · ${
    length === 'beat' ? 'Short' : length === 'episode' ? 'Long' : 'Normal'
  }`;
  const sendTitle = `Send (${/Mac|iPhone|iPad|iPod/.test(navigator.platform) ? 'Cmd' : 'Ctrl'}+Enter)`;
  const chapters = seasonEpisodes ?? [];
  const bookChapters = olderShown ? [...pastEpisodes, ...chapters] : chapters;
  const moreTurns = manuscript.length > turnWindow;
  const earlierTurns = (bookTurnsLive ?? []).length - (rewriting?.hides.size ?? 0) - Math.min(manuscript.length, turnWindow);
  const earlierLabel = moreTurns ? 'Show earlier turns' : 'Show earlier seasons';
  const showEarlier = () => {
    if (!moreTurns) setOlderFor(season.id);
    setTurnWindow((n) => (moreTurns ? n : manuscript.length) + 60);
  };
  const activeChapterIds = new Set(chapters.map((chapter) => chapter.id));
  const picturePlacement = placeChapterPictures({
    turns: manuscript.map((entry) => ({
      id: entry.turn.id,
      episodeId: entry.episode.id,
      createdAt: entry.turn.createdAt
    })),
    episodeOrder: bookChapters.map((chapter) => chapter.id),
    pictures: bookChapters.flatMap((chapter) =>
      (chapter.illustrations ?? []).map((picture) => ({ episodeId: chapter.id, picture }))
    ),
    windowSize: turnWindow
  });
  const figure = (picture: ChapterIllustration) => (
    <ChapterFigure key={picture.id} picture={picture} chapterId={bookChapters.find((c) => c.illustrations?.some((p) => p.id === picture.id))?.id ?? episode.id} />
  );
  /** The per-passage menu's actions for one turn, the same in every layout. */
  const toolHandlers = (turn: Turn) => {
    const rewritable = turn.role === 'narrator' || turn.role === 'character';
    return {
      onEdit: () => beginEdit(turn),
      onRewrite: rewritable ? () => { void rewritePassage(turn); } : undefined,
      onRewriteFromHere: canRewriteFromHere(turn) && isLive(turn) ? () => { void rewriteFromLine(turn); } : undefined,
      onDeleteLine: () => { void removePassage(turn, false); },
      onDeleteFromHere: () => { void removePassage(turn, true); },
      onAlt: rewritable ? (index: number) => { void flipAlt(turn, index); } : undefined,
      onRewindHere: canRewindHere(turn) ? () => { void rewindHere(turn); } : undefined,
      onPicture: turn.role !== 'user' ? () => { void pictureThis(turn); } : undefined
    };
  };

  // The Stage and Play: built only when one of them is the layout, from what the page already holds.
  let stageView: ReactNode = null;
  if (figureMode) {
    // A page that has just turned by itself is still being read, until something is written on the new one.
    const lastChapter = newPage ? chapters.find((c) => c.id === lastChapterId && c.locationId === episode.locationId) : undefined;
    const chapterEntries = manuscript.filter((entry) => entry.episode.id === (lastChapter ?? episode).id);
    const lineOf = (b: ProseBlock, key: string): StageLine => ({
      key,
      ...(b.speakerId ? { speakerId: b.speakerId } : {}),
      ...(b.speaker ? { speaker: b.speaker } : {}),
      portrait: b.portrait ?? null,
      kind: b.kind,
      text: b.text,
      ...(b.via ? { via: b.via } : {}),
      ...(b.chatId ? { chatId: b.chatId } : {}),
      ...(b.sent ? { sent: b.sent } : {})
    });
    const toLines = (entries: typeof chapterEntries): StageLine[] => entries.flatMap(({ turn, blocks }) =>
      blocks.map((b, bi) => ({
        ...lineOf(b, `${turn.id}:${bi}`), turnId: turn.id, ...(turn.role === 'user' ? { yours: true } : {})
      })));
    // The page starts with the latest reply, or where the player last walked in.
    const start = Math.max(
      latestReplyStart(chapterEntries.map((entry) => entry.turn.role)),
      chapterEntries.findIndex((entry) => entry.turn.id === episode.walkedFrom?.afterTurnId) + 1
    );
    // A close-up or a photo belongs to its moment, not behind everything that comes after.
    const latestPicture = (episode.illustrations ?? []).filter((p) => !p.closeUp && !p.photo).reduce<ChapterIllustration | undefined>(
      (best, p) => (!best || p.createdAt > best.createdAt ? p : best), undefined);
    const backdrop = resolveScrollBackdrop({
      mode: display.scrollBackdrop,
      episodeImage: latestPicture?.dataUrl ?? episode.image ?? null,
      locationPortrait: activeLocation?.portrait ?? null
    });
    const people: StagePerson[] = [
      ...stageCast.filter((c) => !c.isPlayer).map((c) => {
        const mood = expressionPicture(c, expressionFromMood(c.state.emotion));
        const still = characterPortraits(c)[0];
        return {
        id: c.id,
        name: c.name.trim() || 'Someone',
        hue: c.hue,
        face: mood ?? still ?? null,
        ...(still ? { photo: still } : {}),
        ...(still && c.avatarClipId ? { clipId: c.avatarClipId } : {}),
        ...(c.figures?.[0] ? { figure: c.figures[0] } : {}),
        ...(c.state.emotion.trim() ? { mood: c.state.emotion.trim() } : {}),
        character: c
        };
      }),
      ...stageGuests.map((g) => ({ id: g.id, name: g.name.trim() || 'Someone', hue: guestHue(g.id), walkOn: g }))
    ];
    const stageTurns = new Map(chapterEntries.map((entry) => [entry.turn.id, entry]));
    const stageTools = (line: StageLine, { onPicked, above }: { onPicked: () => void; above?: boolean }) => {
      const entry = line.turnId ? stageTurns.get(line.turnId) : undefined;
      if (!entry) return null;
      const { turn, blocks } = entry;
      // Close the History sheet first, so the edit box and the Undo note can be seen.
      const then = (fn?: () => void) => (fn ? () => { onPicked(); fn(); } : undefined);
      const tools = toolHandlers(turn);
      const many = blocks.length > 1;
      // Offered only when the line can come out alone; a one-line passage just goes.
      const alone = many && !!withoutLine(turn, line.text);
      return (
        <TurnTools
          streaming={streaming}
          canEdit
          editing={editing?.id === turn.id}
          onEdit={() => { onPicked(); tools.onEdit(); }}
          onRewrite={then(tools.onRewrite)}
          onRewriteFromHere={then(tools.onRewriteFromHere)}
          onDeleteBlock={!many
            ? () => { onPicked(); void removePassage(turn, false); }
            : alone ? () => { onPicked(); void deleteLineOf(turn, line.text); } : undefined}
          onDeleteLine={many ? then(tools.onDeleteLine) : undefined}
          onDeleteFromHere={then(tools.onDeleteFromHere)}
          onRewindHere={then(tools.onRewindHere)}
          onPicture={then(tools.onPicture)}
          alt={altPosition(turn)}
          onAlt={tools.onAlt}
          compact
          menuSide={above ? 'above' : 'below'}
        />
      );
    };
    // Somewhere new, with nothing written there yet: what the place is like. A new season: its premise.
    const outlook = freshWalk(episode, turns) && activeLocation
      ? firstSentence(activeLocation.summary || activeLocation.atmosphere, 220) ?? `You are at ${activeLocation.name.trim()}.`
      : newPage && episode.number === 1 ? season.premise.trim() : '';
    const stage: StageProps = {
      toolsFor: stageTools,
      backdrop: backdrop.kind === 'image' ? backdrop.src : undefined,
      dim: display.imageDim,
      blur: display.imageBlur,
      stain: <PageStain mood={mood} />,
      people,
      lines: outlook ? [{ key: `at:${activeLocation?.id}`, kind: 'narration', text: outlook }] : toLines(chapterEntries.slice(start)),
      history: toLines(chapterEntries),
      streaming,
      narrow,
      cast: characters,
      onEditPerson: (id) => openCast(id),
      onSeeOff: (id, forGood) => void sendAway(id, forGood),
      tail: (
        <StreamTail
          sinkRef={streamSink}
          active={streaming}
          scrollRef={scrollRef}
          followRef={followScroll}
          pinRef={scrollPin}
          onHasText={onTailText}
          characters={characters}
          guests={guests}
          episodeId={episode.id}
          worldId={world.id}
          accent={M.accent}
          prose={M.prose}
          fontPx={fontPx}
          avatarPx={avatarPx}
          dialogueStyle="prose"
          opening={turns.length === 0}
        />
      )
    };
    stageView = <StageView {...stage} />;
    // The Stage stands in for Play if it can't load, and if it ever breaks.
    if (playMode) {
      const story: PlayStory = {
        episode,
        turns,
        stream: {
          sinkRef: streamSink,
          linesOf: (partial, meta) => sceneStreamBlocks(partial, meta, characters, guests, episode.id, world.id)
            .map((b, i) => lineOf(b, `writing:${i}`)),
          onHasText: onTailText
        },
        status: writing,
        onScene,
        talking: aimed?.toCharacterId ?? aimed?.toGuestId ?? null,
        onTalk: talkTo,
        onRead: setPlayRead,
        met,
        onGo: walkOver,
        onSettle: (placeId) => void safeWrite(() => setScenePlace(episode.id, placeId), setError),
        onPlaces: goLocations,
        onCloseUp: () => void pictureCloseUp()
      };
      stageView = (
        <ErrorBoundary
          resetKey={`${episode.id} ${playTry}`} onHome={() => setLayout('stage')}
          fallback={<PlayBroken stage={stage} onRetry={() => setPlayTry((n) => n + 1)} />}
        >
          <Suspense fallback={<LoadingView label="Opening the scene" />}>
            <PlayView stage={stage} story={story} world={world} place={activeLocation} places={locations} here={stageCast} />
          </Suspense>
        </ErrorBoundary>
      );
    }
  }
  const bookPieces: BookPiece[] = [];
  const bookEnd: BookPiece[] = [];
  if (book) {
    const visible = manuscript.slice(-turnWindow);
    const chapterTitle = episode.title.trim() || activeLocation?.name || episode.location || 'Untitled chapter';
    // Under a new season's opening, which starts on the first page. Above the words of one that has some.
    if (earlierTurns > 0) {
      (blankPage ? bookEnd : bookPieces).push({
        key: 'earlier',
        node: (
          <div style={{ textAlign: 'center', marginBottom: 16 }}>
            <button
              type="button"
              className="serif"
              onClick={showEarlier}
              style={{
                border: 0, background: 'transparent', cursor: 'pointer',
                fontSize: 'var(--text-sm)', fontStyle: 'italic', color: 'var(--ink-muted)', padding: '6px 8px'
              }}
            >
              {earlierLabel}
            </button>
          </div>
        )
      });
    }
    bookPieces.push({
      key: 'head',
      node: (
        <header style={{ marginBottom: newPage ? 22 : 16 }}>
          <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
            {activeLocation && (
              <div style={{ ...locationThumb(activeLocation, newPage ? 52 : 32), marginTop: newPage ? 12 : 2 }} />
            )}
            <div style={{ minWidth: 0, flex: 1 }}>
              {newPage ? (
                <>
                  <div className="serif" style={{ fontSize: 'var(--text-xs)', letterSpacing: '0.01em', color: 'var(--ink-muted)', fontWeight: 500 }}>
                    {seasonPrefix(episode)}Chapter {numberWord(episode.number)}
                  </div>
                  <div className="serif" style={{ fontSize: 'var(--text-2xl)', fontWeight: 400, lineHeight: 1.2, margin: '12px 0 0', color: 'var(--ink-heading)' }}>
                    {chapterTitle}
                  </div>
                  <StoryDateButton date={sceneDate} opening onEdit={() => setDateOpen(true)} />
                </>
              ) : (
                <div className="serif" style={{ fontSize: 'var(--text-sm)', letterSpacing: '0.01em', lineHeight: 1.45, color: 'var(--ink-muted)' }}>
                  {chapterTitle}{sceneDate ? ' · ' : ''}
                  <StoryDateButton date={sceneDate} onEdit={() => setDateOpen(true)} />
                </div>
              )}
            </div>
          </div>
          {(stageCast.length > 0 || stageGuests.length > 0) && (
            <SceneCastStrip cast={stageCast} guests={stageGuests} empty={newPage} onOpen={() => setHereOpen(true)} />
          )}
        </header>
      )
    });
    if (openingNote && newPage) {
      const noteStyle: CSSProperties = {
        fontSize: fontPx, lineHeight: 1.82, margin: '0 0 18px', fontStyle: 'italic', color: 'var(--paper)'
      };
      bookPieces.push({
        key: 'opening',
        text: openingNote,
        node: <p className="serif" style={noteStyle}>{openingNote}</p>,
        renderSlice: (slice) => <p className="serif" style={noteStyle}>{slice}</p>
      });
    }
    if (newPage) {
      bookPieces.push({
        key: 'empty',
        node: (
          <div style={{ fontSize: 'var(--text-sm)', lineHeight: 1.7, display: 'flex', flexDirection: 'column', gap: 16 }}>
            {episode.number === 1 && season.premise ? (
              <p className="serif" style={{ fontSize: fontPx, lineHeight: 1.82, margin: 0, fontStyle: 'italic', color: 'var(--ink-muted)' }}>
                {season.premise}
              </p>
            ) : !openingNote ? (
              <p className="serif" style={{ fontSize: fontPx, lineHeight: 1.82, margin: 0, fontWeight: 300, color: 'var(--ink-muted)' }}>
                Nothing here yet. Write the first turn.
              </p>
            ) : null}
            {hasAI && (
              <button
                className="btn-ghost"
                style={{ fontSize: 'var(--text-xs)', padding: '8px 14px', alignSelf: 'flex-start' }}
                disabled={!!streaming}
                onClick={() => {
                  void (async () => {
                    setError('');
                    setProgressLabel('Writing opening…');
                    setStreaming(true);
                    let opened = false;
                    try {
                      await draftColdOpenNarration(world, season, episode);
                      opened = true;
                    } catch (e) {
                      setError(classifyError(e));
                    } finally {
                      setStreaming(false);
                      setProgressLabel('');
                      if (opened) setPageReveal((last) => ({ count: last.count + 1 }));
                    }
                  })();
                }}
              >
                Draft opening
              </button>
            )}
          </div>
        )
      });
    }
    bookPieces.push(...bookEnd);
    for (const picture of picturePlacement.leading) {
      bookPieces.push({
        key: `picture-${picture.id}`,
        node: figure(picture)
      });
    }
    let prevEpisodeId = '';
    visible.forEach(({ episode: chapter, turn, blocks }, ti) => {
      const showBreak = chapter.id !== prevEpisodeId && !(prevEpisodeId === '' && chapter.id === episode.id);
      prevEpisodeId = chapter.id;
      if (showBreak) {
        const breakTitle = chapter.title.trim() || chapter.location || `Chapter ${chapter.number}`;
        bookPieces.push({
          key: `break-${chapter.id}`,
          node: (
            <div style={{ margin: '1.6em 0 1.2em', textAlign: 'center' }}>
              <div className="serif" style={{ fontSize: 'var(--text-xs)', letterSpacing: '0.01em', color: 'var(--ink-muted)' }}>
                {seasonPrefix(chapter)}Chapter {chapter.number}
              </div>
              <div className="serif" style={{ fontSize: 'var(--text-2xl)', fontWeight: 400, marginTop: 10, color: 'var(--ink-heading)' }}>{breakTitle}</div>
            </div>
          )
        });
      }
      for (const picture of picturePlacement.before.get(turn.id) ?? []) {
        bookPieces.push({
          key: `picture-${picture.id}`,
          node: figure(picture)
        });
      }
      const continued = attributionRun(blocks, ti > 0 ? lastSpokenBy(visible[ti - 1].blocks) : null);
      blocks.forEach((block, bi) => {
        const opening = manuscript.length <= turnWindow && ti === 0 && bi === 0;
        const fromPlayer = turn.role === 'user';
        const renderBlock = (b: ProseBlock, isOpening: boolean) => (
          <ProseBlockView
            b={b}
            accent={M.accent}
            prose={M.prose}
            fontPx={fontPx}
            avatarPx={avatarPx}
            dialogueStyle="prose"
            continues={continued[bi]}
            opening={isOpening}
            fromPlayer={fromPlayer}
          />
        );
        bookPieces.push({
          key: `${turn.id}:${bi}`,
          text: block.text,
          node: renderBlock(block, opening),
          renderSlice: (slice) => renderBlock(
            { ...block, text: slice, segments: block.segments ? parseSpeakSegments(slice) : undefined, sent: undefined },
            opening && block.text.startsWith(slice)
          )
        });
      });
      if (inPlace === turn.id) {
        bookPieces.push({ key: 'rewriting', node: <WritingLine text="Rewriting…" fontPx={fontPx} /> });
      } else if (activeChapterIds.has(turn.episodeId)) {
        const tools = toolHandlers(turn);
        bookPieces.push({
          key: `tools-${turn.id}`,
          node: (
            <TurnTools
              streaming={streaming}
              canEdit
              editing={editing?.id === turn.id}
              {...tools}
              alt={tools.onAlt ? altPosition(turn) : null}
            />
          )
        });
      }
      for (const picture of picturePlacement.after.get(turn.id) ?? []) {
        bookPieces.push({
          key: `picture-${picture.id}`,
          node: figure(picture)
        });
      }
    });
    if (writing && !inPlace) {
      bookPieces.push({
        key: 'writing',
        node: <WritingLine text={writing} fontPx={fontPx} />
      });
    }
  }
  const bookSignature = book
    ? `${episode.id}\n${fontPx}\n${turnWindow}\n${writing ?? ''}\n${inPlace ?? ''}\n${editing?.id ?? ''}\n${bookChapters.flatMap((chapter) => (chapter.illustrations ?? []).map((picture) => picture.id)).join(',')}\n${manuscript.map((entry) => `${entry.turn.id}:${entry.turn.text.length}`).join('|')}`
    : '';

  const look = lookOf(world);
  const layouts: Array<[StoryLayout, string]> = [
    ['write', 'Write'], ['read', 'Read'], ['stage', 'Stage'], ...(playOn ? [['play', 'Play'] as [StoryLayout, string]] : [])
  ];
  const openChat = (id: string) => {
    setMessagesOpenTo(id);
    setMessagesOpen(true);
    setHudTucked(false);
  };
  return (
    <WorldLookContext.Provider value={look}>
    <SentContext.Provider value={{ style: mediumOf(world).style, ...(messagesBeta ? { onOpen: openChat } : {}) }}>
    <ThemeScope
      key="story-shell"
      look={look}
      placeHue={activeLocation?.hue}
      className={cx('story-world', readMode && 'read-mode', side && 'story-side')}
      style={{
      '--read-size': `${fontPx}px`,
      '--read-face': `${avatarPx}px`,
      position: 'relative',
      flex: 1,
      minHeight: 0,
      height: shellHeight,
      overflow: 'hidden',
      display: side ? 'grid' : 'flex',
      flexDirection: 'column',
      color: M.text,
      paddingTop: 0,
      paddingRight: 0,
      paddingBottom: keyboardOffset > 0 ? keyboardOffset : 0,
      paddingLeft: 0
    } as CSSProperties}>
      {/* The frame is paper. Mood is a stain on the page, not a room. */}

      {/* Header: the world's title, where and when, and the few things you do from here. */}
      <header
        className={cx(
          'story-head relative z-10 shrink-0 flex items-center justify-between gap-3 border-b border-line',
          readMode ? 'scene-hud bg-transparent' : 'bg-canvas',
          readMode && hudTucked && !composerOpen && 'tucked',
          narrow ? 'px-4 pb-2 story-header-safe' : 'px-6 py-3'
        )}
        onMouseEnter={readMode ? () => setHudTucked(false) : undefined}
      >
        <div className="flex flex-col min-w-0 gap-0.5">
          <div className={cx('world-display truncate text-fg', readMode ? 'text-base' : 'text-lg')}>{world.title}</div>
          {!readMode && (
            <div className="story-head-sub text-xs text-fg-muted truncate">
              Chapter {episode.number} ·{' '}
              <StoryDateButton date={`${formatStoryDateBrief(sceneCalendar, sceneNow.day)}${sceneTime}`} onEdit={() => setDateOpen(true)} />
              {locLabel ? ` · ${locLabel}` : ''}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {readMode ? (
            <Button variant="quiet" size="sm" onClick={() => { setComposerOpen((o) => !o); setHudTucked(false); }}>
              {composerOpen ? 'Hide' : 'Write'}
            </Button>
          ) : !narrow && (
            <div role="group" aria-label="Layout" className="flex rounded-md border border-line p-0.5 mr-1">
              {layouts.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={shown === id}
                  onClick={() => setLayout(id)}
                  className={cx(
                    'ui-control h-7 px-3 rounded-sm border-0 text-xs cursor-pointer transition-colors duration-150',
                    shown === id ? 'bg-surface-2 text-fg font-medium' : 'bg-transparent text-fg-muted hover:text-fg'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {messagesBeta && (
            <MessagesButton worldId={world.id} name={messagingName} narrow={narrow} onOpen={() => { setMessagesOpen(true); setHudTucked(false); }} />
          )}
          <Button variant="quiet" size="sm" icon={<JournalIcon size={16} />} onClick={() => { setJournalOpen(true); setHudTucked(false); }}>
            {narrow ? null : 'Journal'}
            {narrow && <span className="sr-only">Journal</span>}
          </Button>
          <Menu
            label="More"
            items={[
              ...(narrow && !readMode ? [{ label: 'Read mode', onSelect: () => setLayout('read') }] : []),
              ...(readMode ? [{ label: 'Leave read mode', onSelect: () => setLayout('write') }] : []),
              ...(!stageMode && (narrow || readMode) ? [{ label: 'Stage', onSelect: () => setLayout('stage') }] : []),
              ...(stageMode ? [{ label: 'Leave stage', onSelect: () => setLayout('write') }] : []),
              ...(playOn && !playMode && (narrow || readMode) ? [{ label: 'Play', onSelect: () => setLayout('play') }] : []),
              ...(playMode ? [{ label: 'Leave Play', onSelect: () => setLayout('write') }] : []),
              { label: 'Edit world', onSelect: () => { setWorldEditOpen(true); setHudTucked(false); } },
              { label: 'Text and layout', onSelect: () => setDisplayOpen(true) },
              { label: 'Who is here', separated: true, onSelect: () => { setHereOpen(true); setHudTucked(false); } },
              { label: 'Characters', onSelect: () => go('cast') },
              { label: 'Places', onSelect: () => goLocations() },
              { label: 'End chapter', separated: true, disabled: wrapBusy || streaming, onSelect: () => void skipWrapAndEnd() },
              { label: 'Start a sequel…', disabled: wrapBusy || streaming, onSelect: () => { setSequelOpen(true); setHudTucked(false); } }
            ]}
          />
        </div>
      </header>

      {/* body — the manuscript column, or a book on the open Fold */}
      <div
        className="story-body"
        aria-busy={streaming}
        style={{
          position: 'relative', zIndex: 2, flex: 1, display: 'grid', minHeight: 0, overflow: 'hidden',
          gridTemplateColumns: 'minmax(0, 1fr)',
          gridTemplateRows: 'minmax(0, 1fr)'
        }}
      >
        {figureMode ? stageView : book ? (
          <BookStage
            episodeId={episode.id}
            blank={blankPage}
            reveal={pageReveal.count}
            revealAt={pageReveal.at}
            streaming={streaming}
            fontPx={fontPx}
            signature={bookSignature}
            pieces={bookPieces}
            stain={<PageStain mood={mood} />}
            tail={(
              <StreamTail
                sinkRef={streamSink}
                active={streaming}
                scrollRef={scrollRef}
                followRef={followScroll}
                pinRef={scrollPin}
                onHasText={onTailText}
                characters={characters}
                guests={guests}
                episodeId={episode.id}
                worldId={world.id}
                accent={M.accent}
                prose={M.prose}
                fontPx={fontPx}
                avatarPx={avatarPx}
                dialogueStyle="prose"
                opening={turns.length === 0}
              />
            )}
          />
        ) : null}
        {!book && !figureMode && (
        <section ref={scrollRef} style={{ overflow: 'auto', minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>

          <div
            className="page-plane world-sheet"
            style={{
              position: 'relative',
              maxWidth: '40rem',
              margin: readMode ? '24px auto 40px' : '24px auto 24px',
              width: 'calc(100% - 32px)',
              padding: narrow
                ? (readMode ? '28px 22px 48px' : '22px 18px 40px')
                : (readMode ? '44px 48px 80px' : '36px 44px 68px')
            }}
          >
            <PageStain mood={mood} />
            <header style={{ marginBottom: newPage ? 28 : 22 }}>
              <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
                {activeLocation && (
                  <div style={{
                    ...locationThumb(activeLocation, newPage ? 52 : 32),
                    marginTop: newPage ? 18 : 2
                  }} />
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
              <ChapterOpener
                season={seasonPrefix(episode)}
                number={episode.number}
                title={episode.title.trim() || activeLocation?.name || episode.location || 'Untitled chapter'}
                ornament={look.ornament}
                date={<StoryDateButton date={sceneDate} opening onEdit={() => setDateOpen(true)} />}
                large={newPage}
              />
                </div>
              </div>
              <div style={{ position: 'relative', marginTop: 10, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-quiet"
                  aria-haspopup="menu"
                  aria-expanded={placeMenuOpen}
                  onClick={() => setPlaceMenuOpen((open) => !open)}
                  style={{ fontSize: 'var(--text-xs)', padding: '4px 8px', display: 'inline-flex', gap: 6, alignItems: 'center' }}
                >
                  <PlaceIcon size={15} />
                  {activeLocation
                    ? `${activeLocation.name.trim() || 'Unnamed place'}${placeWhereLine(activeLocation, locations) ? ` · ${placeWhereLine(activeLocation, locations)}` : ''}`
                    : 'Choose where this happens'}
                  <ChevronDownIcon size={14} />
                </button>
                {sceneMove && sceneMove.toId === episode.locationId && (
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                    {sceneMove.made.length > 0 ? `New place: ${sceneMove.toName}` : `Moved to ${sceneMove.toName}`}
                    <button type="button" className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={() => {
                      const move = sceneMove;
                      setSceneMove(null);
                      void safeWrite(() => undoSceneMove(move), setError);
                    }}>undo</button>
                    <button type="button" className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={() => setSceneMove(null)}>ok</button>
                  </span>
                )}
                {placeMenuOpen && (
                  <div role="menu" className="glass-clear" style={{
                    position: 'absolute', top: '100%', left: 0, zIndex: 30, marginTop: 6,
                    minWidth: 240, maxWidth: 'min(360px, calc(100vw - 48px))', maxHeight: 320, overflowY: 'auto',
                    padding: 8, borderRadius: 12, border: '1px solid var(--glass-rim)', background: 'var(--page)',
                    display: 'flex', flexDirection: 'column', gap: 2
                  }}>
                    {locations.length === 0 && (
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', padding: '6px 8px' }}>No places yet.</div>
                    )}
                    {placeTree(locations).map(({ place, depth }) => {
                      const here = place.id === activeLocation?.id;
                      return (
                        <button
                          key={place.id}
                          type="button"
                          role="menuitem"
                          disabled={here}
                          onClick={() => {
                            setPlaceMenuOpen(false);
                            setSceneMove(null);
                            void safeWrite(() => setScenePlace(episode.id, place.id), setError);
                          }}
                          style={{
                            textAlign: 'left', border: 0, background: here ? 'var(--rule)' : 'transparent',
                            padding: '7px 8px', paddingLeft: 8 + depth * 14, borderRadius: 8, cursor: here ? 'default' : 'pointer',
                            fontSize: 'var(--text-sm)', color: 'var(--ink-heading)'
                          }}
                        >
                          {place.name.trim() || 'Unnamed place'}{here ? ' · here' : ''}
                        </button>
                      );
                    })}
                    <div style={{ borderTop: '1px solid var(--rule)', marginTop: 4, paddingTop: 4 }}>
                      <button type="button" role="menuitem" className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }}
                        onClick={() => { setPlaceMenuOpen(false); goLocations(); }}>
                        Add or edit places…
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {(stageCast.length > 0 || stageGuests.length > 0) && (
                <SceneCastStrip
                  cast={stageCast}
                  guests={stageGuests}
                  empty={newPage}
                  onOpen={() => setHereOpen(true)}
                />
              )}
              {newPage && (
                <div style={{
                  width: 72, height: 1, marginTop: 22,
                  background: 'var(--rule)'
                }} />
              )}
            </header>

            {openingNote && newPage && (
              <div style={{ marginBottom: 32 }}>
                <div className="text-sm font-medium text-fg-muted mb-2">Previously</div>
                <p className="serif" style={{
                  fontSize: fontPx, lineHeight: 1.82, margin: 0, fontStyle: 'italic',
                  color: 'var(--paper)', textWrap: 'pretty'
                }}>
                  {openingNote}
                </p>
              </div>
            )}

            {newPage && !streaming && (
              <div style={{ fontSize: 'var(--text-sm)', lineHeight: 1.7, display: 'flex', flexDirection: 'column', gap: 16, marginBottom: 8 }}>
                {episode.number === 1 && season.premise ? (
                  <p className="serif" style={{
                    fontSize: fontPx, lineHeight: 1.82, margin: 0, fontStyle: 'italic',
                    color: 'var(--ink-muted)', textWrap: 'pretty'
                  }}>
                    {season.premise}
                  </p>
                ) : !openingNote ? (
                  <p className="serif" style={{
                    fontSize: fontPx, lineHeight: 1.82, margin: 0, fontWeight: 300,
                    color: 'var(--ink-muted)'
                  }}>
                    Nothing here yet. Write the first turn.
                  </p>
                ) : null}
                {writeReady && writeReady.missing.length > 0 && !writeAnyway && (
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--paper)' }}>
                    <span>Still missing: {writeReady.missing.join(' ')}</span>
                    <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }}
                      onClick={() => setWriteAnyway(true)}>Write anyway</button>
                  </div>
                )}
                {writeReady && writeReady.warnings.length > 0 && (writeAnyway || writeReady.missing.length === 0) && (
                  <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, color: 'var(--ink-muted)' }}>
                    {writeReady.warnings[0]}
                  </div>
                )}
                {(!hasAI || (writeReady && writeReady.missing.length > 0 && !writeAnyway)) && (
                <p style={{ fontSize: 'var(--text-sm)', margin: 0, color: 'var(--paper)' }}>
                  {!hasAI
                    ? 'Add a writing model in Settings to write.'
                    : 'Add the missing items above, or press Write anyway.'}
                </p>
                )}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  {hasAI && (
                    <button
                      className="btn-ghost"
                      style={{ fontSize: 'var(--text-xs)', padding: '8px 14px' }}
                      disabled={!!streaming}
                      onClick={() => {
                        void (async () => {
                          setError('');
                          setProgressLabel('Writing opening…');
                          setStreaming(true);
                          let opened = false;
                          try {
                            await draftColdOpenNarration(world, season, episode);
                            opened = true;
                          } catch (e) {
                            setError(classifyError(e));
                          } finally {
                            setStreaming(false);
                            setProgressLabel('');
                            if (opened) setPageReveal((last) => ({ count: last.count + 1 }));
                          }
                        })();
                      }}
                    >
                      Draft opening
                    </button>
                  )}
                  {!hasAI && (
                    <button className="btn-ghost" style={{ fontSize: 'var(--text-xs)', padding: '7px 12px' }}
                      onClick={() => go('settings')}>
                      Add a writing model in Settings
                    </button>
                  )}
                  {(continuity.length > 0 || threads.length > 0) && (
                    <button type="button" className="btn-quiet label" style={{ opacity: 0.7, fontSize: 'var(--text-xs)' }}
                      onClick={() => setJournalOpen(true)} title="Open the journal">
                      {continuity.length} fact{continuity.length === 1 ? '' : 's'} · {threads.length} thread{threads.length === 1 ? '' : 's'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {earlierTurns > 0 && (
              <div style={{ margin: '0 0 28px', textAlign: 'center' }}>
                <button
                  type="button"
                  onClick={showEarlier}
                  className="serif"
                  title={`${earlierTurns} earlier turns`}
                  style={{
                    border: 0, background: 'transparent', cursor: 'pointer',
                    fontSize: 'var(--text-sm)', fontStyle: 'italic', color: 'var(--ink-muted)',
                    padding: '6px 8px'
                  }}
                >
                  {earlierLabel}
                </button>
              </div>
            )}

            {picturePlacement.leading.map(figure)}

            {(() => {
              const visible = manuscript.slice(-turnWindow);
              let prevEpisodeId = '';
              return visible.map(({ episode: chapter, turn, blocks: bs }, ti) => {
                const showBreak = chapter.id !== prevEpisodeId
                  && !(prevEpisodeId === '' && chapter.id === episode.id);
                prevEpisodeId = chapter.id;
                const chapterTitle = chapter.title.trim() || chapter.location || `Chapter ${chapter.number}`;
                return (
                  <div key={turn.id} data-turn-id={turn.id}>
                    {showBreak && (
                      <ChapterHeading season={seasonPrefix(chapter)} number={chapter.number} title={chapterTitle} ornament={look.ornament} />
                    )}
                    {(picturePlacement.before.get(turn.id) ?? []).map(figure)}
                    <TurnRow
                      turn={turn}
                      blocks={bs}
                      accent={M.accent}
                      prose={M.prose}
                      fontPx={fontPx}
                      avatarPx={avatarPx}
                      dialogueStyle="prose"
                      prevSpeaker={ti > 0 ? lastSpokenBy(visible[ti - 1].blocks) : null}
                      streaming={streaming}
                      opening={manuscript.length <= turnWindow && ti === 0}
                      {...(activeChapterIds.has(turn.episodeId) ? toolHandlers(turn) : {})}
                      editing={editing?.id === turn.id}
                      rewriting={inPlace === turn.id}
                    />
                    {(picturePlacement.after.get(turn.id) ?? []).map(figure)}
                  </div>
                );
              });
            })()}

            <StreamTail
              sinkRef={streamSink}
              active={streaming}
              scrollRef={scrollRef}
              followRef={followScroll}
              pinRef={scrollPin}
              onHasText={onTailText}
              characters={characters}
              guests={guests}
              episodeId={episode.id}
              worldId={world.id}
              accent={M.accent}
              prose={M.prose}
              fontPx={fontPx}
              avatarPx={avatarPx}
              dialogueStyle="prose"
              opening={turns.length === 0}
            />
            {writing && !inPlace && <WritingLine text={writing} fontPx={fontPx} />}

          </div>
        </section>
        )}
        {placeCard && (
          <PlaceCard
            key={placeCard.key}
            card={placeCard}
            tint={M.tint}
            onDone={() => setPlaceCard((cur) => (cur?.key === placeCard.key ? null : cur))}
          />
        )}
      </div>

      {messagesBeta && !streaming && (
        <PlanBar
          world={world}
          today={sceneNow.day}
          characters={characters}
          busy={wrapBusy}
          onGo={(id) => void goToPlan(id)}
        />
      )}
      {(error || notice || undos.length > 0 || sequelUndo) && (
        <div className="story-note" style={{
          position: 'relative', zIndex: 3, flexShrink: 0,
          padding: narrow ? '10px 12px 0' : '12px 24px 0',
          display: 'flex', flexDirection: 'column', gap: 10
        }}>
          {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
          {sequelUndo && !streaming && (
            <div className="glass-nudge flex flex-wrap items-center gap-3 border border-solid border-accent/35 bg-accent/10" role="status">
              <div className="min-w-0 flex-1 text-xs leading-relaxed text-fg">
                Season {numberWord(season.number)} has begun.
              </div>
              <Button variant="quiet" size="sm" onClick={() => void undoSequel()}>Undo the sequel</Button>
              <IconButton label="Dismiss" size="sm" onClick={() => setSequelUndo(null)}>×</IconButton>
            </div>
          )}
          {undos.length > 0 && !streaming && (
            <div className="glass-nudge" role="status" style={{
              border: `1px solid ${ACCENT_RGBA.a35}`,
              background: ACCENT_RGBA.a08, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap'
            }}>
              <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--paper)', flex: 1, minWidth: 0 }}>
                {undos.at(-1)?.said}
              </div>
              <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', minHeight: 28 }} onClick={() => void undoLast()}>Undo</button>
              <button className="btn-quiet" style={{ padding: '0 2px', fontSize: 'var(--text-sm)' }} aria-label="Dismiss" onClick={() => setUndos([])}>×</button>
            </div>
          )}
          {notice && (
            <div className="glass-nudge" style={{
              border: `1px solid ${ACCENT_RGBA.a35}`,
              background: ACCENT_RGBA.a08, display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap'
            }}>
              <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--paper)', flex: 1, minWidth: 0 }}>{notice}</div>
              {noticeNavAction(notice) && (
                <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', minHeight: 28 }}
                  onClick={() => {
                    const nav = noticeNavAction(notice);
                    setNotice('');
                    if (nav) go(nav.screen);
                  }}>
                  {noticeNavAction(notice)?.label}
                </button>
              )}
              <button className="btn-quiet" style={{ padding: '0 2px', fontSize: 'var(--text-sm)' }} onClick={() => setNotice('')}>×</button>
            </div>
          )}
        </div>
      )}

      {/* composer — collapses to a handle in Read mode */}
      {readMode && !composerOpen ? (
        <div
          className="compose-air"
          style={{
            position: 'relative', zIndex: 4, flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
            padding: '8px 16px 12px'
          }}
        >
          <button
            onClick={() => { setComposerOpen(true); setHudTucked(false); }}
            className="serif"
            style={{
              border: 0, background: 'transparent',
              color: 'inherit', padding: '10px 18px', cursor: 'pointer',
              fontSize: 'var(--text-base)', fontStyle: 'italic', opacity: 0.7
            }}
          >
            Write
          </button>
        </div>
      ) : playFolds && !composerOpen ? (
        <PlayMoves
          narrow={compactComposer}
          prompt={direct || asCharacterId ? composePrompt
            : toName ? (compactComposer ? `Talk to ${toName}` : `What do you say to ${toName}?`)
              : compactComposer ? 'What do you do?' : composePrompt}
          draft={input}
          ideas={playRead || !playDrawn ? nextIdeas : []}
          streaming={streaming}
          canPass={turns.length > 0}
          onOpen={openComposer}
          onIdea={(idea) => { setInput(idea); openComposer(); }}
          onContinue={() => void continueStory()}
          onPass={() => void passTime()}
          onStop={() => abortRef.current?.abort()}
        />
      ) : (
        <div className={cx('compose-air', oneRow && 'play-short')} style={{
          position: 'relative', zIndex: 4,
          flexShrink: 0,
          // Options and the picture box need room of their own; on a short screen 45% left them none.
          // The book lays out whole pages, so it keeps half the screen; the options scroll in the rest.
          maxHeight: side ? 'none' : editing ? '70%' : optionsOpen || pictureOpen ? (book ? '50%' : '65%') : '45%',
          minHeight: 0,
          overflow: 'hidden',
          padding: narrow
            ? (readMode ? '10px 16px 12px' : '11px 12px 12px')
            : '12px 24px 16px',
          display: 'flex', flexDirection: 'column', gap: 10
        }}>
          <div className="compose-scroll" style={{
            overflow: 'auto', minHeight: 0, flex: '1 1 auto',
            display: 'flex', flexDirection: 'column', gap: 10
          }}>
          {!hasAI && turns.length > 0 && (
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', maxWidth: '40rem', margin: '0 auto', width: '100%' }}>
              <p style={{ fontSize: 'var(--text-sm)', margin: 0, color: 'var(--paper)', flex: 1, minWidth: 180 }}>
                Add a writing model in Settings to write.
              </p>
              <button className="btn-ghost" style={{ fontSize: 'var(--text-xs)', padding: '7px 12px' }}
                onClick={() => go('settings')}>
                Add a writing model in Settings
              </button>
            </div>
          )}
          <div className="compose-tools" style={{ maxWidth: '40rem', margin: '0 auto', width: '100%', display: 'flex', gap: 8 }}>
            <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', minHeight: 32, padding: '4px 6px' }}
              onClick={() => setOptionsOpen((o) => !o)}>
              {optionsOpen ? 'Hide options' : 'Options'}
            </button>
            <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', minHeight: 32, padding: '4px 6px' }}
              onClick={() => {
                if (pictureOpen) setPictureAnchor(null);
                setPictureOpen((o) => !o);
              }}>
              {pictureOpen ? 'Hide picture' : 'Picture'}
            </button>
            {playFolds && <Button variant="quiet" size="sm" className="ml-auto" onClick={() => setComposerOpen(false)}>Hide</Button>}
          </div>
          {pictureOpen && (
            <div style={{ maxWidth: '40rem', margin: '0 auto', width: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <textarea
                value={picturePrompt}
                onChange={(e) => setPicturePrompt(e.target.value)}
                placeholder={pictureDrafting ? 'Drafting from the passage…' : 'Who is in the picture, and what are they doing?'}
                rows={pictureAnchor ? 3 : 2}
                aria-label="Picture prompt"
                disabled={pictureBusy || pictureDrafting}
                style={{
                  width: '100%', resize: 'vertical',
                  fontFamily: 'var(--serif)', fontSize: 'var(--text-base)', lineHeight: 1.5,
                  padding: '8px 10px', border: '1px solid var(--rule)', borderRadius: 8,
                  background: 'var(--page)', color: 'var(--page-ink)'
                }}
              />
              {pictureAnchor && (
                <div className="label" style={{ fontSize: 'var(--text-xs)', display: 'flex', gap: 6, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <span>Of the passage “{pictureAnchor.excerpt}”. It will sit beside it.</span>
                  <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', padding: '0 4px', minHeight: 0 }}
                    disabled={pictureBusy || pictureDrafting}
                    onClick={() => setPictureAnchor(null)}>Unlink</button>
                </div>
              )}
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <span className="label" style={{ fontSize: 'var(--text-xs)' }}>Style</span>
                {(['realistic', 'comic'] as const).map((id) => (
                  <Chip key={id} active={pictureStyle === id} onClick={() => {
                    setPictureStyle(id);
                    rememberPortraitStyle(id);
                  }}>
                    {id === 'realistic' ? 'Realistic' : 'Comic'}
                  </Chip>
                ))}
              </div>
              <div className="label" style={{ fontSize: 'var(--text-xs)' }}>
                Name characters to keep their face and written look. Add “full body” for head to toe.
              </div>
              {pictureBusy ? (
                <button className="btn-quiet" style={{ alignSelf: 'flex-start', minHeight: 36 }}
                  onClick={() => pictureAbortRef.current?.abort()}>Stop</button>
              ) : (
                <button className="btn-ghost" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)', padding: '7px 12px' }}
                  disabled={!picturePrompt.trim() || pictureDrafting}
                  onClick={() => { void makePicture(); }}>
                  Generate
                </button>
              )}
            </div>
          )}
          {optionsOpen && (
          <div style={{ maxWidth: '40rem', margin: '0 auto', width: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="label" style={{ fontSize: 'var(--text-xs)' }}>
              Write as
            </span>
            <Chip active={!direct && asCharacterId === null} onClick={() => { setDirect(false); setAsCharacterId(null); }}>You</Chip>
            {inScene.filter((c) => !c.isPlayer).map((c) => (
              <Chip
                key={c.id}
                active={!direct && asCharacterId === c.id}
                onClick={() => { setDirect(false); setAsCharacterId(asCharacterId === c.id ? null : c.id); }}
              >
                {c.name}
              </Chip>
            ))}
            <Chip active={direct} onClick={() => setDirect(true)}>Direct</Chip>
          </div>
          {!direct && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="label" style={{ fontSize: 'var(--text-xs)' }}>
                How it's said
              </span>
              <Chip active={speechTone === null} onClick={() => setSpeechTone(null)}>Plain</Chip>
              {DELIVERY_TONE_GROUPS.map((group) => (
                <Chip
                  key={group.id}
                  active={toneGroup === group.id || (!!speechTone && group.tones.includes(speechTone))}
                  onClick={() => setToneGroup((current) => current === group.id ? null : group.id)}
                >
                  {group.label}
                </Chip>
              ))}
            </div>
            {toneGroup && (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                {DELIVERY_TONE_GROUPS.find((group) => group.id === toneGroup)?.tones.map((tone) => (
                  <Chip
                    key={tone}
                    active={speechTone === tone}
                    onClick={() => setSpeechTone((current) => current === tone ? null : tone)}
                  >
                    {tone}
                  </Chip>
                ))}
              </div>
            )}
          </div>
          )}
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="label" style={{ fontSize: 'var(--text-xs)' }}>
              Reply length
            </span>
            <Chip active={length === 'beat'} onClick={() => setLength('beat')}>Short</Chip>
            <Chip active={length === 'scene'} onClick={() => setLength('scene')}>Normal</Chip>
            <Chip active={length === 'episode'} onClick={() => setLength('episode')}>Long</Chip>
          </div>
          </div>
          )}
          {/* Who it is said to, and the ideas, scroll with the options so a short screen keeps room for them all. */}
          {!direct && (
            <div className="compose-to" style={{
              flexShrink: 0,
              maxWidth: '40rem', margin: '0 auto', width: '100%',
              display: 'flex', gap: 6, alignItems: 'center',
              flexWrap: oneLineRows ? 'nowrap' : 'wrap', overflowX: oneLineRows ? 'auto' : undefined
            }}>
              <span className="label" style={{ fontSize: 'var(--text-xs)' }}>To</span>
              {asCharacterId ? (
                <>
                  <Chip active={speakTo?.kind !== 'player'} onClick={() => setSpeakTo(null)}>The room</Chip>
                  <Chip active={speakTo?.kind === 'player'} onClick={() => setSpeakTo({ kind: 'player' })}>You</Chip>
                </>
              ) : (
                <>
                  <Chip active={speakTo === null} onClick={() => setSpeakTo(null)}>Anyone</Chip>
                  {inScene.filter((c) => !c.isPlayer).map((c) => (
                    <Chip
                      key={c.id}
                      active={speakTo?.kind === 'cast' && speakTo.id === c.id}
                      onClick={() => setSpeakTo((current) =>
                        current?.kind === 'cast' && current.id === c.id ? null : { kind: 'cast', id: c.id }
                      )}
                    >
                      {c.name}
                    </Chip>
                  ))}
                  {stageGuests.map((g) => (
                    <Chip
                      key={g.id}
                      active={speakTo?.kind === 'guest' && speakTo.id === g.id}
                      onClick={() => setSpeakTo((current) =>
                        current?.kind === 'guest' && current.id === g.id ? null : { kind: 'guest', id: g.id }
                      )}
                    >
                      {g.name}
                    </Chip>
                  ))}
                </>
              )}
            </div>
          )}
          {!oneRow && <div className="label" style={{
            flexShrink: 0,
            maxWidth: '40rem', margin: '0 auto', width: '100%',
            fontSize: 'var(--text-xs)'
          }}>
            {composeStatus}
          </div>}
          {!streaming && !oneRow && nextIdeas.length > 0 && (
            <div role="group" aria-label="Ideas for your next move" className="idea-row" style={{
              flexShrink: 0, display: 'flex', gap: 6,
              // On a phone the ideas scroll sideways in one line instead of stacking three rows.
              flexWrap: oneLineRows ? 'nowrap' : 'wrap',
              overflowX: oneLineRows ? 'auto' : undefined,
              maxWidth: '40rem', margin: '0 auto', width: '100%'
            }}>
              {nextIdeas.map((idea) => (
                <span key={idea} style={{ flexShrink: 0, whiteSpace: oneLineRows ? 'nowrap' : undefined }}>
                  <Chip active={input.trim() === idea} onClick={() => setInput(idea)}>{idea}</Chip>
                </span>
              ))}
            </div>
          )}
          </div>
          {editing && (
            <div style={{
              flexShrink: 0,
              maxWidth: '40rem', margin: '0 auto', width: '100%',
              display: 'flex', flexDirection: 'column', gap: 8
            }}>
              <textarea
                className="line-edit"
                value={editing.text}
                rows={4}
                aria-label="Edit this line"
                onChange={(e) => {
                  const text = e.target.value;
                  setEditing((current) => current ? { ...current, text } : current);
                }}
                style={{
                  width: '100%', resize: 'vertical', touchAction: 'manipulation',
                  fontFamily: 'var(--serif)', fontSize: 'var(--text-base)', lineHeight: 1.6,
                  padding: '10px 12px', border: '1px solid var(--rule)', borderRadius: 8,
                  background: 'var(--page)', color: 'var(--page-ink)'
                }}
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn-primary" style={{ minHeight: 40, padding: '8px 14px' }}
                  disabled={editBusy || !editing.text.trim()}
                  onClick={() => { void saveEdit(); }}>Save</button>
                <button className="btn-quiet" style={{ minHeight: 40 }} disabled={editBusy}
                  onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </div>
          )}
          <div style={{
            flexShrink: 0,
            display: 'flex', gap: stackInput ? 8 : 13, alignItems: 'flex-end',
            // On a phone the text gets its own full line and the buttons sit beneath it.
            flexWrap: stackInput ? 'wrap' : 'nowrap',
            maxWidth: '40rem', margin: '0 auto', width: '100%',
            padding: '4px 0'
          }}>
            <textarea
              ref={composeRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void write(); }
              }}
              aria-label={composePrompt}
              placeholder={composePrompt}
              rows={side && height >= 560 ? 3 : 2}
              disabled={streaming}
              style={{
                flex: stackInput ? '1 1 100%' : 1, border: 0, background: 'transparent', padding: '4px 0',
                fontSize: narrow ? 'var(--text-base)' : 'var(--text-lg)', lineHeight: 1.7,
                minHeight: 44
              }}
            />
            {streaming ? (
              <button className="btn-quiet" style={{ alignSelf: 'flex-end', minHeight: 44 }} onClick={() => abortRef.current?.abort()}>Stop</button>
            ) : (
              <>
                {/* Direct sits with Send, never behind Options: on a folded phone that panel is out of reach. */}
                <button
                  className={`${direct ? 'btn-ghost' : 'btn-quiet'} self-end min-h-11`}
                  aria-pressed={direct}
                  title={direct ? 'Directing: what you write happens. Press to speak and act again.' : 'Direct: write what happens next'}
                  onClick={() => setDirect((d) => !d)}
                >
                  Direct
                </button>
                <button
                  className="btn-quiet"
                  style={{ alignSelf: 'flex-end', minHeight: 44, ...(stackInput ? { marginLeft: 'auto' } : {}) }}
                  title="Continue the story from here"
                  onClick={() => void continueStory()}
                >
                  Continue
                </button>
                {turns.length > 0 && (
                  <button
                    className="btn-quiet"
                    style={{ alignSelf: 'flex-end', minHeight: 44 }}
                    title="Let time pass: someone here acts on what they want"
                    onClick={() => void passTime()}
                  >
                    Let time pass
                  </button>
                )}
                <button
                  className="btn-primary"
                  style={{ alignSelf: 'flex-end', padding: '10px 19px', minHeight: 44 }}
                  title={sendTitle}
                  disabled={!input.trim()}
                  onClick={() => void write()}
                >
                  Send
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* narrow overflow: the rest of the binding */}
      <Sheet open={dateOpen} onClose={() => setDateOpen(false)} narrow={sheetBottom} width={420}>
        <div className="serif text-xl text-fg">Date and time</div>
        <StoryDateFields world={world} episode={episode} onDone={() => setDateOpen(false)} />
      </Sheet>

      <WhoIsHere
        open={hereOpen}
        onClose={() => setHereOpen(false)}
        narrow={sheetBottom}
        cast={stageCast.filter((c) => !c.isPlayer)}
        guests={stageGuests}
        hueOf={guestHue}
        onPerson={openCast}
        onGo={(id, forGood) => void sendAway(id, forGood)}
        onAll={() => openCast(null)}
      />

      {/* live world editor */}
      <WorldEditorSheet
        open={worldEditOpen}
        onClose={() => setWorldEditOpen(false)}
        narrow={sheetBottom}
        world={world}
        season={season}
        episode={episode}
        characters={characters}
        locations={locations}
      />

      {messagesBeta && (
        <MessagesPhone
          open={messagesOpen}
          onClose={() => { setMessagesOpen(false); setMessagesOpenTo(null); }}
          world={world}
          characters={characters}
          narrow={sheetBottom}
          openTo={messagesOpenTo}
        />
      )}
      {world && messagesBeta && (
        <PhoneBanner
          worldId={world.id}
          characters={characters}
          groups={world.chatGroups}
          hidden={messagesOpen}
          appName={messagingName}
          onOpen={openChat}
        />
      )}

      <SequelSheet
        open={sequelOpen}
        onClose={() => setSequelOpen(false)}
        narrow={sheetBottom}
        world={world}
        season={season}
        onApplied={(undo) => { setUndos([]); setSequelUndo(undo); }}
      />

      <JournalSheet
        open={journalOpen}
        onClose={() => setJournalOpen(false)}
        narrow={sheetBottom}
        world={world}
        season={season}
        episode={episode}
        characters={characters}
        onUse={(move) => { setJournalOpen(false); setInput((written) => [written.trimEnd(), move].filter(Boolean).join(' ')); openComposer(); }}
      />

      {/* display settings */}
      <DisplaySheet
        open={displayOpen} onClose={() => setDisplayOpen(false)} narrow={sheetBottom}
      />
    </ThemeScope>
    </SentContext.Provider>
    </WorldLookContext.Provider>
  );
}

// ---------- display settings ----------

function SliderRow({ label, value, min, max, step, unit, onChange }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string;
  onChange: (v: number) => void;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <Mono style={{ fontSize: 'var(--text-xs)' }}>{label}</Mono>
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--accent-strong)' }}>
          {value}{unit ?? ''}
        </span>
      </div>
      <input
        type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ padding: 0, height: 4 }}
      />
    </div>
  );
}

function DisplaySheet({ open, onClose, narrow }: {
  open: boolean; onClose: () => void; narrow: boolean;
}) {
  const { display, setDisplay } = useApp(useShallow((s) => ({ display: s.display, setDisplay: s.setDisplay })));
  return (
    <Sheet open={open} onClose={onClose} narrow={narrow}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div className="serif" style={{ fontWeight: 500, fontSize: 'var(--text-xl)', color: 'var(--ink-heading)' }}>Display</div>
        <button className="btn-ghost" style={{ width: 30, height: 30, padding: 0, flexShrink: 0 }} onClick={onClose}>x</button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Mono style={{ fontSize: 'var(--text-xs)' }}>text</Mono>
          <SliderRow label="Text size" value={display.textSize} min={15} max={24} unit="px"
            onChange={(v) => setDisplay({ textSize: v })} />
          <SliderRow
            label="Portrait size" value={display.avatarSize}
            min={AVATAR_MIN} max={AVATAR_MAX} step={AVATAR_STEP} unit="px"
            onChange={(v) => setDisplay({ avatarSize: v })}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid var(--rule)', paddingTop: 16 }}>
          <Mono style={{ fontSize: 'var(--text-xs)' }}>dialogue</Mono>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Chip
              active={display.dialogueStyle === 'prose'}
              onClick={() => setDisplay({ dialogueStyle: 'prose' })}
            >
              Prose
            </Chip>
            <Chip
              active={display.dialogueStyle === 'staged'}
              onClick={() => setDisplay({ dialogueStyle: 'staged' })}
            >
              Staged
            </Chip>
          </div>
          <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, color: 'var(--ink-muted)' }}>
            {display.dialogueStyle === 'prose'
              ? 'Speech runs in the text with the speaker named once.'
              : 'Every line gets a name and portrait.'}
          </div>
        </div>

        <button className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }}
          onClick={() => setDisplay(DEFAULT_DISPLAY)}>Reset display to defaults</button>
      </div>
    </Sheet>
  );
}

// ---------- turn row ----------

function TurnTools({
  streaming, canEdit, editing, onEdit, onRewrite, onRewriteFromHere, onDeleteBlock, onDeleteLine, onDeleteFromHere,
  alt, onAlt, onRewindHere, onPicture, compact, menuSide
}: {
  streaming: boolean;
  canEdit: boolean;
  editing: boolean;
  onEdit: () => void;
  onRewrite?: () => void;
  onRewriteFromHere?: () => void;
  /** Take out just the one line shown (the Stage shows a passage a line at a time). */
  onDeleteBlock?: () => void;
  onDeleteLine?: () => void;
  onDeleteFromHere?: () => void;
  /** Just the menu button, with no row around it. */
  compact?: boolean;
  menuSide?: 'below' | 'above';
  /** Kept versions of this reply, when there is more than one. */
  alt?: { index: number; count: number } | null;
  onAlt?: (index: number) => void;
  onRewindHere?: () => void;
  /** Draft a picture of this passage. */
  onPicture?: () => void;
}) {
  if (!canEdit && !onRewrite && !onRewriteFromHere && !onDeleteBlock && !onDeleteLine && !onDeleteFromHere && !alt && !onRewindHere && !onPicture) return null;
  // One quiet menu per passage instead of a row of six buttons; the version switcher stays out.
  const items: MenuItem[] = [
    ...(canEdit ? [{ label: editing ? 'Editing…' : 'Edit', disabled: streaming || editing, onSelect: onEdit }] : []),
    ...(onRewrite ? [{ label: 'Rewrite this passage', disabled: streaming, onSelect: onRewrite }] : []),
    ...(onRewriteFromHere ? [{ label: 'Rewrite from here', disabled: streaming, onSelect: onRewriteFromHere }] : []),
    // With no row around the button, the versions are in the menu.
    ...(compact && alt && onAlt ? [alt.index - 1, alt.index + 1].filter((i) => i >= 0 && i < alt.count)
      .map((i) => ({ label: `Show version ${i + 1} of ${alt.count}`, disabled: streaming, onSelect: () => onAlt(i) })) : []),
    ...(onPicture ? [{ label: 'Picture this', onSelect: onPicture }] : []),
    ...(onRewindHere ? [{ label: 'Rewind to here', separated: true, disabled: streaming, onSelect: onRewindHere }] : []),
    ...(onDeleteBlock ? [{ label: 'Delete this line', danger: true, separated: !onRewindHere, disabled: streaming, onSelect: onDeleteBlock }] : []),
    ...(onDeleteLine ? [{ label: 'Delete this passage', danger: true, separated: !onRewindHere && !onDeleteBlock, disabled: streaming, onSelect: onDeleteLine }] : []),
    ...(onDeleteFromHere ? [{ label: 'Delete from here', danger: true, disabled: streaming, onSelect: onDeleteFromHere }] : [])
  ];
  if (compact) return items.length > 0 ? <Menu label="Options for this line" items={items} side={menuSide} /> : null;
  return (
    <div className="turn-tools flex items-center justify-end gap-1 mt-1 mb-3">
      {alt && onAlt && (
        <div role="group" aria-label="Versions of this passage" className="flex items-center gap-1 mr-auto">
          <IconButton size="sm" label="Previous version" disabled={streaming || alt.index === 0} onClick={() => onAlt(alt.index - 1)}>
            <ChevronLeftIcon size={16} />
          </IconButton>
          <span className="text-xs text-fg-muted min-w-9 text-center tabular-nums">{alt.index + 1} / {alt.count}</span>
          <IconButton size="sm" label="Next version" disabled={streaming || alt.index >= alt.count - 1} onClick={() => onAlt(alt.index + 1)}>
            <ChevronRightIcon size={16} />
          </IconButton>
        </div>
      )}
      {items.length > 0 && <Menu label="Options for this passage" items={items} />}
    </div>
  );
}

function TurnRow({
  turn, blocks, accent, prose, fontPx, avatarPx, dialogueStyle, prevSpeaker, streaming, opening,
  onRewrite, onRewriteFromHere, onEdit, onDeleteLine, onDeleteFromHere, editing, rewriting, onAlt, onRewindHere, onPicture
}: {
  turn: Turn;
  blocks: ProseBlock[];
  accent: string;
  prose: string;
  fontPx: number;
  avatarPx: number;
  dialogueStyle: DialogueStyle;
  prevSpeaker: string | null;
  streaming: boolean;
  opening?: boolean;
  onRewrite?: () => void;
  onRewriteFromHere?: () => void;
  onEdit?: () => void;
  onDeleteLine?: () => void;
  onDeleteFromHere?: () => void;
  editing?: boolean;
  /** Its new version is on the way, and the story after it stays. */
  rewriting?: boolean;
  onAlt?: (index: number) => void;
  onRewindHere?: () => void;
  onPicture?: () => void;
}) {
  const continued = attributionRun(blocks, prevSpeaker);
  return (
    <div className="turn-row" style={{ position: 'relative' }}>
      {blocks.map((b, i) => (
        <ProseBlockView
          key={i}
          b={b}
          accent={accent}
          prose={prose}
          fontPx={fontPx}
          avatarPx={avatarPx}
          dialogueStyle={dialogueStyle}
          continues={continued[i]}
          opening={opening && i === 0}
          fromPlayer={turn.role === 'user'}
        />
      ))}
      {rewriting ? <WritingLine text="Rewriting…" fontPx={fontPx} /> : <TurnTools
        streaming={streaming}
        canEdit={!!onEdit}
        editing={!!editing}
        onEdit={onEdit ?? (() => undefined)}
        onRewrite={onRewrite}
        onRewriteFromHere={onRewriteFromHere}
        onDeleteLine={onDeleteLine}
        onDeleteFromHere={onDeleteFromHere}
        alt={onAlt ? altPosition(turn) : null}
        onAlt={onAlt}
        onRewindHere={onRewindHere}
        onPicture={onPicture}
      />}
    </div>
  );
}

/** The top of a chapter: the world's ornament, the chapter, its title in the world's face. */
function ChapterOpener({
  season, number, title, ornament, date, large
}: { season: string; number: number; title: string; ornament: WorldOrnament; date: ReactNode; large: boolean }) {
  return (
    <div className={cx('flex flex-col items-center text-center', large ? 'gap-3 pt-2 pb-2' : 'gap-2')}>
      <div className="world-ornament"><Ornament kind={ornament} width={large ? 128 : 96} /></div>
      <div className="text-xs font-medium text-fg-muted">{season}Chapter {numberWord(number)}</div>
      <h2 className={cx('world-display m-0 font-normal text-fg', large ? 'text-2xl' : 'text-xl')}>{title}</h2>
      <div className="text-sm text-fg-muted">{date}</div>
    </div>
  );
}

/** Where one chapter ends and the next begins, inside the manuscript. */
function ChapterHeading({ season, number, title, ornament }: { season: string; number: number; title: string; ornament: WorldOrnament }) {
  return (
    <div className="flex flex-col items-center text-center gap-2 mt-12 mb-8">
      <div className="world-ornament"><Ornament kind={ornament} width={96} /></div>
      <div className="text-xs font-medium text-fg-muted">{season}Chapter {numberWord(number)}</div>
      <h2 className="world-display m-0 text-xl font-normal text-fg">{title}</h2>
    </div>
  );
}

/** The place's mood laid over the sheet: a flat wash plus that climate's edge stain. */
function PageStain({ mood }: { mood: MoodId }) {
  return (
    <div
      key={mood}
      className={`page-stain climate-${mood}`}
      style={{ backgroundColor: MOODS[mood].tint }}
      aria-hidden
    />
  );
}

interface PlaceCardInfo {
  key: string;
  name: string;
  /** The place this one sits inside. */
  within?: string;
  /** One line of feel. */
  line?: string;
}

function firstSentence(text: string | undefined, max: number): string | undefined {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return undefined;
  const cut = flat.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? flat;
  return cut.length > max ? `${cut.slice(0, max - 1).trimEnd()}…` : cut;
}

/** A brief title card when the scene moves to a new place. Never blocks input. */
function PlaceCard({ card, tint, onDone }: { card: PlaceCardInfo; tint: string; onDone: () => void }) {
  return (
    <div className="place-card-wrap" aria-hidden>
      <div
        className="place-card"
        style={{ backgroundImage: `linear-gradient(${tint}, ${tint})` }}
        onAnimationEnd={onDone}
      >
        {card.within && (
          <div className="serif" style={{ fontSize: 'var(--text-xs)', letterSpacing: '0.01em', color: 'var(--ink-muted)' }}>
            {card.within}
          </div>
        )}
        <div className="serif" style={{ fontSize: 'var(--text-2xl)', fontWeight: 400, marginTop: card.within ? 8 : 0, color: 'var(--ink-heading)' }}>
          {card.name}
        </div>
        {card.line && (
          <div className="serif" style={{ fontSize: 'var(--text-sm)', fontStyle: 'italic', marginTop: 10, color: 'var(--ink-muted)', lineHeight: 1.5 }}>
            {card.line}
          </div>
        )}
      </div>
    </div>
  );
}

function locationThumb(l: Location, size = 30): CSSProperties {
  if (l.portrait) {
    return {
      width: size, height: size, borderRadius: '50%', flexShrink: 0,
      backgroundImage: `url(${JSON.stringify(l.portrait)})`, backgroundSize: 'cover', backgroundPosition: 'center',
      border: '1px solid var(--color-line-strong)',
      boxShadow: 'none'
    };
  }
  return { ...avatarStyle(l.hue, size), borderRadius: '50%' };
}

function numberWord(n: number): string {
  const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  return words[n] ?? String(n);
}
