export interface SpeechPosition {
  elapsed: number;
  duration: number;
  complete: boolean;
}

/** Scheduled audio time excludes buffering gaps between chunks. */
export class SpeechTimeline {
  private spans: { start: number; end: number; offset: number }[] = [];
  private duration = 0;
  complete = false;

  append(start: number, duration: number) {
    const previous = this.spans.at(-1);
    if (previous && previous.end === start) previous.end += duration;
    else this.spans.push({ start, end: start + duration, offset: this.duration });
    this.duration += duration;
  }

  position(time: number): SpeechPosition | null {
    const span = this.spans.find(({ start, end }) => start <= time && time < end);
    if (!span) return null;
    return { elapsed: span.offset + time - span.start, duration: this.duration, complete: this.complete };
  }
}
