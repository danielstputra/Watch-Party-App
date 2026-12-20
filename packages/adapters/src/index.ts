export * from "./types.js";
export * from "./subtitle.js";
export * from "./youtube.js";
export * from "./local-file.js";
export * from "./direct-url.js";
export * from "./vimeo.js";

import type { MediaAdapter } from "./types.js";
import { YouTubeAdapter } from "./youtube.js";
import { LocalFileAdapter } from "./local-file.js";
import { DirectUrlAdapter } from "./direct-url.js";
import { VimeoAdapter } from "./vimeo.js";

export type RegisteredAdapterId = "youtube" | "local-file" | "direct-url" | "vimeo";

export function createAdapterForInput(input: string | File): MediaAdapter | null {
  const yt = new YouTubeAdapter();
  if (yt.canHandle(input)) {
    return new YouTubeAdapter(input as string);
  }
  const vimeo = new VimeoAdapter();
  if (vimeo.canHandle(input)) {
    return new VimeoAdapter(input as string);
  }
  const direct = new DirectUrlAdapter();
  if (direct.canHandle(input)) {
    return new DirectUrlAdapter(input as string);
  }
  const local = new LocalFileAdapter();
  if (local.canHandle(input)) {
    return new LocalFileAdapter(input as File);
  }
  return null;
}

export function createAdapterById(id: RegisteredAdapterId, mediaId?: string): MediaAdapter {
  switch (id) {
    case "youtube":
      return new YouTubeAdapter(mediaId ?? "");
    case "vimeo":
      return new VimeoAdapter(mediaId ?? "");
    case "direct-url":
      return new DirectUrlAdapter(mediaId ?? "");
    case "local-file":
      return new LocalFileAdapter();
  }
}
