export type PlayerEventType =
  | "ready"
  | "play"
  | "pause"
  | "seeked"
  | "buffering"
  | "playing"
  | "ended"
  | "ratechange"
  | "durationchange"
  | "error";

export interface PlayerEvent {
  type: PlayerEventType;
  currentTime: number;
  duration: number;
  playbackRate: number;
  errorMessage?: string;
}

export interface MediaAdapter {
  readonly id: string;
  canHandle(input: string | File): boolean;
  mount(container: HTMLElement): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(seconds: number): Promise<void>;
  setPlaybackRate(rate: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  setMuted(muted: boolean): void;
  setVolume(volume: number): void;
  setSubtitleTrack(vttContent: string | null, label?: string): void;
  onStateChange(cb: (event: PlayerEvent) => void): () => void;
  destroy(): void;
}
