"use client";

import { useEffect, useMemo, useState } from "react";
import type { SpeechPosition } from "@/lib/multimodal/speechTimeline";

export type SpeechClock = () => SpeechPosition | null;

const segmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "word" })
  : null;

function phrasesFor(text: string) {
  const words = segmenter
    ? Array.from(segmenter.segment(text)).filter(word => word.isWordLike)
    : Array.from(text.matchAll(/\S+/gu), match => ({ index: match.index, segment: match[0] }));

  const phrases: { start: number; end: number; weight: number }[] = [];
  let count = 0;
  let weight = 0;
  let start = 0;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!count) start = word.index;
    count++;
    weight += Math.sqrt(word.segment.length);
    const end = words[i + 1]?.index ?? text.length;
    const separator = text.slice(word.index + word.segment.length, end);
    if (count === 4 || /[.!?,;:\n。！？，、।]/u.test(separator) || i === words.length - 1) {
      phrases.push({ start, end: text.slice(0, end).trimEnd().length, weight });
      count = 0;
    }
  }
  return phrases;
}

export function SpokenReplyText({ text, media, clock }: {
  text: string;
  media?: HTMLAudioElement | null;
  clock?: SpeechClock;
}) {
  const phrases = useMemo(() => phrasesFor(text), [text]);
  const [active, setActive] = useState(-1);

  useEffect(() => {
    const total = phrases.at(-1)?.weight ?? 0;
    function update() {
      const position = media
        ? (!media.paused && !media.ended && Number.isFinite(media.duration)
          ? { elapsed: media.currentTime, duration: media.duration, complete: true } : null)
        : clock?.();
      if (!position || !total) {
        setActive(-1);
        return;
      }
      // Until the full audio arrives, estimate speaking time from transcript length.
      const duration = position.complete ? position.duration : Math.max(position.duration, total / 5.5);
      const weight = total * position.elapsed / duration;
      const index = phrases.findIndex(phrase => phrase.weight > weight);
      setActive(current => Math.max(current, index < 0 ? phrases.length - 1 : index));
    }
    update();
    const timer = window.setInterval(update, 80);
    return () => window.clearInterval(timer);
  }, [phrases, media, clock]);

  const phrase = phrases[active];
  return (
    <div className="whitespace-pre-wrap">
      {phrase ? <>{text.slice(0, phrase.start)}<mark className="rounded-sm bg-amber-200 text-amber-950 dark:bg-amber-800 dark:text-amber-50">{text.slice(phrase.start, phrase.end)}</mark>{text.slice(phrase.end)}</> : text}
    </div>
  );
}
